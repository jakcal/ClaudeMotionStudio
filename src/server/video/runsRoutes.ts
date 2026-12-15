import { Hono } from "hono";
import { existsSync, statSync } from "node:fs";
import { desc, eq, gte } from "drizzle-orm";
import { db, schema } from "../db/client";
import { describeTool, transcriptPath } from "./agentStream";
import { videoRun, videoRunning } from "./runner";
import { sessionTally } from "../llm/proxy";

// /api/runs: what the agent is doing right now, run history, readable transcripts.
export const runs = new Hono();

// ---- cost estimate while a run is live ----
// $ per million tokens (Anthropic list prices, Dec 2026: opus = Opus 5.5, sonnet = Sonnet 5.5; cache write at 1.25x input).
// An ESTIMATE only: the real cost arrives with the result event. It is scaled by how past runs of the
// same model compared (their real total_cost_usd vs this table), so it tracks what claude actually bills.
const PRICES: Record<string, { input: number; output: number; cacheRead: number; cacheWrite: number }> = {
  opus: { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 },
  sonnet: { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 },
};
type Tokens = { input: number; output: number; cacheRead: number; cacheWrite: number };

// Runs through a model provider store "<provider>/<model>" (docs/LLM_PROXY.md): their cost comes from the proxy's tally,
// never from this Claude table, and they never enter the real/list calibration.
const viaProvider = (model: string) => model.includes("/");

const tableCost = (model: string, t: Tokens) => {
  const p = PRICES[model] ?? PRICES.opus!;
  return (t.input * p.input + t.output * p.output + t.cacheRead * p.cacheRead + t.cacheWrite * p.cacheWrite) / 1e6;
};

const calib = new Map<string, { at: number; factor: number; n: number }>();
function factorFor(model: string) {
  const hit = calib.get(model);
  if (hit && Date.now() - hit.at < 10 * 60_000) return hit;
  if (viaProvider(model)) return { at: Date.now(), factor: 1, n: 0 };
  const rows = db.select().from(schema.runs).where(eq(schema.runs.model, model)).orderBy(desc(schema.runs.id)).limit(50).all();
  let real = 0;
  let est = 0;
  let n = 0;
  for (const r of rows) {
    if (r.costUsd == null || r.outputTokens == null || viaProvider(r.model)) continue;
    const e = tableCost(model, { input: r.inputTokens ?? 0, output: r.outputTokens ?? 0, cacheRead: r.cacheReadTokens ?? 0, cacheWrite: r.cacheWriteTokens ?? 0 });
    if (e <= 0) continue;
    real += r.costUsd;
    est += e;
    n++;
  }
  const out = { at: Date.now(), factor: n >= 3 ? Math.min(3, Math.max(0.5, real / est)) : 1, n };
  calib.set(model, out);
  return out;
}

function median(xs: number[]) {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m]! : Math.round((s[m - 1]! + s[m]!) / 2);
}

// Typical duration: median of past ok runs with the same task, else of the model's ok runs.
function typical(task: string | null, model: string) {
  const rows = db.select({ task: schema.runs.task, model: schema.runs.model, ms: schema.runs.durationMs }).from(schema.runs).where(eq(schema.runs.ok, true)).orderBy(desc(schema.runs.id)).limit(300).all();
  const ms = (f: (r: (typeof rows)[number]) => boolean) => rows.filter((r) => r.ms != null && r.ms > 0 && f(r)).map((r) => r.ms!);
  const byTask = task ? ms((r) => r.task === task) : [];
  if (byTask.length >= 2) return { ms: median(byTask), basis: `median of ${byTask.length} ${task} runs` };
  const byModel = ms((r) => r.model === model);
  return byModel.length ? { ms: median(byModel), basis: `median of ${byModel.length} ${model} runs` } : { ms: null, basis: "no past runs" };
}

runs.get("/live", (c) => {
  const now = Date.now();
  const l = videoRunning() ? videoRun.live : null;
  let live = null;
  if (l) {
    const { steps, ...rest } = l;
    // costEstimate.usd null = unknown (provider without prices, or no proxy tally yet)
    let costEstimate: { usd: number | null; factor: number; basis: string };
    let tokens = l.tokens;
    if (viaProvider(l.model)) {
      let t = null;
      try {
        t = sessionTally(l.runId);
      } catch {}
      if (t) tokens = { input: t.usage.input_tokens, output: t.usage.output_tokens, cacheRead: t.usage.cache_read_input_tokens, cacheWrite: t.usage.cache_creation_input_tokens };
      costEstimate = {
        usd: t?.costUsd == null ? null : Math.round(t.costUsd * 1000) / 1000,
        factor: 1,
        basis: !t ? "no proxy tally" : t.costUsd == null ? "provider has no prices" : `provider prices, ${t.requests} requests${t.errors ? `, ${t.errors} errors` : ""}`,
      };
    } else {
      const f = factorFor(l.model);
      costEstimate = { usd: Math.round(tableCost(l.model, l.tokens) * f.factor * 1000) / 1000, factor: Math.round(f.factor * 100) / 100, basis: f.n >= 3 ? `list price x${f.factor.toFixed(2)} from ${f.n} past runs` : "list price" };
    }
    live = {
      ...rest,
      tokens,
      provider: viaProvider(l.model) && videoRun.runId === l.runId ? videoRun.provider : null,
      steps: c.req.query("steps") === "1" ? steps : steps.slice(-3),
      elapsedMs: now - l.startedAt,
      costEstimate,
      typical: typical(l.task, l.model),
    };
  }
  return c.json({ now, running: videoRunning(), live, last: videoRun.last });
});

// ---- history ----
const dayKey = (ms: number) => {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

runs.get("/", (c) => {
  const rows = db.select().from(schema.runs).orderBy(desc(schema.runs.id)).limit(100).all();
  const since = Date.now() - 7 * 86_400_000;
  const week = db.select({ startedAt: schema.runs.startedAt, task: schema.runs.task, model: schema.runs.model, costUsd: schema.runs.costUsd, durationMs: schema.runs.durationMs }).from(schema.runs).where(gte(schema.runs.startedAt, since)).all();
  const days = new Map<string, { usd: number; runs: number }>();
  const tasks = new Map<string, { usd: number; runs: number }>();
  for (const r of week) {
    for (const [m, k] of [[days, dayKey(r.startedAt)], [tasks, r.task ?? "unknown"]] as const) {
      const e = m.get(k) ?? { usd: 0, runs: 0 };
      e.usd += r.costUsd ?? 0;
      e.runs++;
      m.set(k, e);
    }
  }
  const round = (m: Map<string, { usd: number; runs: number }>, key: string) => [...m].map(([k, v]) => ({ [key]: k, usd: Math.round(v.usd * 100) / 100, runs: v.runs }));
  return c.json({
    running: videoRunning() ? videoRun.runId : null,
    runs: rows.map((r) => ({
      id: r.id,
      startedAt: r.startedAt,
      task: r.task,
      subject: r.subject,
      model: r.model,
      durationMs: r.durationMs,
      ok: r.ok,
      costUsd: r.costUsd,
      numTurns: r.numTurns,
      error: r.error,
      hasTranscript: existsSync(transcriptPath(r.id)),
    })),
    week: {
      usd: Math.round(week.reduce((a, r) => a + (r.costUsd ?? 0), 0) * 100) / 100,
      // finished provider runs without a cost (provider has no prices): not in the totals
      unpriced: week.filter((r) => r.costUsd == null && r.durationMs != null && viaProvider(r.model)).length,
      days: round(days, "day").sort((a, b) => String(b.day).localeCompare(String(a.day))),
      tasks: round(tasks, "task").sort((a, b) => b.usd - a.usd),
    },
  });
});

// ---- transcript ----
export type Entry = {
  i: number;
  line: number;
  // ms since the run started, when the line carries a time (studio_* lines); null otherwise
  t: number | null;
  kind: "text" | "tool" | "result" | "error" | "note" | "system";
  tool?: string;
  summary: string;
  input?: string;
  output?: string;
  // a tool call still waiting for its result
  pending?: boolean;
  // structured view of a tool call (the page renders these; `input` stays for search and the fallback)
  desc?: string; // Bash description
  cmd?: string; // Bash command, Glob/Grep pattern
  path?: string; // Read/Write/Edit/Glob/Grep file or directory
  range?: string; // Read offset/limit, Grep glob/type
  edit?: { old: string; new: string; all?: boolean };
};

const CAP = 20_000;
const cap = (s: string) => (s.length > CAP ? `${s.slice(0, CAP)}\n... (${(s.length - CAP).toLocaleString("en")} more characters, see the raw download)` : s);
const one = (s: string, n = 160) => s.replace(/\s+/g, " ").trim().slice(0, n);
const validId = (s: string) => /^\d{1,12}$/.test(s);

function toolInput(name: string, input: any): string {
  if (input && typeof input === "object") {
    if (name === "Bash" && typeof input.command === "string") return input.description ? `# ${input.description}\n${input.command}` : input.command;
    if (name === "Write" && typeof input.content === "string") return `${input.file_path}\n\n${input.content}`;
    if (name === "Edit" && typeof input.old_string === "string") return `${input.file_path}\n\n--- old\n${input.old_string}\n+++ new\n${input.new_string ?? ""}`;
  }
  return JSON.stringify(input ?? {}, null, 2);
}

const shortPath = (p: unknown) => String(p ?? "").replace(/^.*?\/(data\/video\/|pipeline\/|prompts\/|scripts\/|src\/|vendor\/)/, "$1");

function toolView(name: string, input: any): Partial<Entry> {
  const i = input && typeof input === "object" ? input : {};
  const str = (v: unknown) => (typeof v === "string" && v ? v : undefined);
  switch (name) {
    case "Bash":
      return { desc: str(i.description), cmd: str(i.command) && cap(i.command) };
    case "Read": {
      const from = typeof i.offset === "number" ? i.offset : null;
      const n = typeof i.limit === "number" ? i.limit : null;
      return { path: str(i.file_path) && shortPath(i.file_path), range: from != null ? `lines ${from}${n != null ? `-${from + n - 1}` : "+"}` : n != null ? `first ${n} lines` : undefined };
    }
    case "Write":
      return { path: str(i.file_path) && shortPath(i.file_path) };
    case "Edit":
      return { path: str(i.file_path) && shortPath(i.file_path), edit: typeof i.old_string === "string" ? { old: cap(i.old_string), new: cap(String(i.new_string ?? "")), ...(i.replace_all ? { all: true } : {}) } : undefined };
    case "Glob":
    case "Grep":
      return { cmd: str(i.pattern), path: str(i.path) && shortPath(i.path), range: [str(i.glob), str(i.type) && `type ${i.type}`, str(i.output_mode)].filter(Boolean).join(", ") || undefined };
    default:
      return {};
  }
}

function resultText(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) return content.map((c: any) => (c?.type === "text" ? c.text : c?.type === "image" ? "[image]" : JSON.stringify(c))).join("\n");
  return content == null ? "" : JSON.stringify(content);
}

// Stream-read the jsonl line by line (a run can write several MB) and turn it into readable entries.
export async function parseTranscript(path: string) {
  const entries: Entry[] = [];
  const byToolId = new Map<string, Entry>();
  const meta = { startAt: null as number | null, reason: null as string | null, tools: null as string | null, killed: [] as string[], provider: null as null | { id: number; name: string; kind: string; model: string | null }, end: null as any, result: null as any, lines: 0, bytes: statSync(path).size };
  const push = (e: Omit<Entry, "i">) => {
    const x = { ...e, i: entries.length } as Entry;
    entries.push(x);
    return x;
  };
  const tOf = (at: unknown) => (typeof at === "number" && meta.startAt ? at - meta.startAt : null);

  const handle = (l: string, line: number) => {
    let ev: any;
    try {
      ev = JSON.parse(l);
    } catch {
      push({ line, t: null, kind: "note", summary: `unreadable line: ${one(l, 120)}` });
      return;
    }
    switch (ev.type) {
      case "studio_start":
        meta.startAt = ev.at ?? null;
        meta.reason = ev.reason ?? null;
        meta.tools = ev.tools ?? null;
        meta.provider = ev.provider ?? null;
        push({ line, t: 0, kind: "system", summary: `Started by the studio: ${one(String(ev.reason ?? ""), 140)}`, input: `model ${ev.model}${ev.provider ? `\nprovider ${ev.provider.name} (#${ev.provider.id}, ${ev.provider.kind}), CLI model ${ev.cliModel}` : ""}\ntools ${ev.tools}` });
        return;
      case "system":
        if (ev.subtype === "init") push({ line, t: null, kind: "system", summary: `Session ready: ${ev.model ?? ""}, ${(ev.tools ?? []).length} tools`, input: JSON.stringify({ model: ev.model, tools: ev.tools, cwd: ev.cwd, permissionMode: ev.permissionMode }, null, 2) });
        return;
      case "assistant":
        for (const c of ev.message?.content ?? []) {
          if (c.type === "text" && c.text?.trim()) push({ line, t: null, kind: "text", summary: one(c.text), input: cap(c.text) });
          else if (c.type === "tool_use") {
            const e = push({ line, t: null, kind: "tool", tool: c.name, summary: describeTool(c.name, c.input), input: cap(toolInput(c.name, c.input)), pending: true, ...toolView(c.name, c.input) });
            if (c.id) byToolId.set(c.id, e);
          }
        }
        return;
      case "user": {
        const content = ev.message?.content;
        if (typeof content === "string") {
          push({ line, t: null, kind: "system", summary: one(content), input: cap(content) });
          return;
        }
        for (const c of content ?? []) {
          if (c.type !== "tool_result") continue;
          const text = cap(resultText(c.content));
          const e = c.tool_use_id ? byToolId.get(c.tool_use_id) : undefined;
          if (e) {
            e.output = text;
            delete e.pending;
            if (c.is_error) e.kind = "error";
          } else push({ line, t: null, kind: c.is_error ? "error" : "note", summary: `tool result without its call: ${one(text, 120)}`, output: text });
        }
        return;
      }
      case "result": {
        // through a provider the CLI's total_cost_usd is Claude list prices for tokens it never paid: ignored
        const cliCost = meta.provider ? null : typeof ev.total_cost_usd === "number" ? ev.total_cost_usd : null;
        meta.result = { isError: !!ev.is_error, subtype: ev.subtype ?? null, costUsd: cliCost, numTurns: ev.num_turns ?? null, durationMs: ev.duration_ms ?? null };
        const cost = cliCost != null ? `, $${cliCost.toFixed(2)}` : "";
        push({ line, t: null, kind: ev.is_error ? "error" : "result", summary: `${ev.is_error ? "Finished with an error" : "Finished"}: ${ev.num_turns ?? "?"} turns${cost}`, input: cap(String(ev.result ?? "")) });
        return;
      }
      case "studio_kill":
        meta.killed.push(String(ev.reason ?? ""));
        push({ line, t: tOf(ev.at), kind: "error", summary: `Stopped by the studio: ${one(String(ev.reason ?? ""), 140)}` });
        return;
      case "studio_stderr":
        push({ line, t: null, kind: "note", summary: `stderr: ${one(String(ev.text ?? ""), 120)}`, output: cap(String(ev.text ?? "")) });
        return;
      case "studio_end":
        meta.end = { ok: !!ev.ok, error: ev.error ?? null, killed: ev.killed ?? null, durationMs: ev.durationMs ?? null, costUsd: ev.costUsd ?? null, ...(ev.tally !== undefined ? { tally: ev.tally } : {}) };
        {
          const tally = ev.tally ? `proxy: ${ev.tally.requests} requests, ${ev.tally.errors} errors, tokens ${JSON.stringify(ev.tally.usage)}, cost ${ev.tally.costUsd == null ? "unknown" : `$${Number(ev.tally.costUsd).toFixed(2)}`}` : "";
          const input = [ev.error ? String(ev.error) : "", tally].filter(Boolean).join("\n\n");
          push({ line, t: tOf(ev.at), kind: ev.ok ? "result" : "error", summary: ev.ok ? "Run ended" : `Run failed: ${one(String(ev.error ?? ""), 160)}`, input: input ? cap(input) : undefined });
        }
        return;
      default:
        // stream_event, rate limit notices and the like: not worth a row
        return;
    }
  };

  const reader = Bun.file(path).stream().getReader();
  const dec = new TextDecoder();
  let buf = "";
  let line = 0;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let i: number;
    while ((i = buf.indexOf("\n")) >= 0) {
      const l = buf.slice(0, i);
      buf = buf.slice(i + 1);
      line++;
      if (l.trim()) handle(l, line);
    }
  }
  buf += dec.decode();
  // a half-written last line while the run is live: leave it for the next poll
  if (buf.trim()) {
    try {
      JSON.parse(buf);
      handle(buf, ++line);
    } catch {}
  }
  meta.lines = line;
  return { entries, meta };
}

runs.get("/:id", async (c) => {
  const id = c.req.param("id");
  if (!validId(id)) return c.json({ error: "bad id" }, 400);
  const row = db.select().from(schema.runs).where(eq(schema.runs.id, Number(id))).get() ?? null;
  const path = transcriptPath(Number(id));
  const has = existsSync(path);
  if (!row && !has) return c.json({ error: "no such run" }, 404);
  const live = videoRunning() && videoRun.runId === Number(id);
  if (!has) return c.json({ run: row, live, transcript: null });
  const t0 = performance.now();
  const { entries, meta } = await parseTranscript(path);
  // ?from=N: the client has entries before N final (it sends the index of its first call still waiting for a result)
  const from = Math.max(0, Math.min(entries.length, Number(c.req.query("from") ?? 0) || 0));
  const firstPending = entries.findIndex((e) => e.pending);
  const offset = firstPending >= 0 ? Math.min(from, firstPending) : from;
  const body = JSON.stringify({ run: row, live, transcript: { offset, total: entries.length, entries: entries.slice(offset), meta, parseMs: Math.round(performance.now() - t0) } });
  // big transcripts go to a phone over Tailscale: gzip them (JSON of logs shrinks 5-10x)
  if (body.length > 64_000 && /\bgzip\b/.test(c.req.header("accept-encoding") ?? ""))
    return new Response(Bun.gzipSync(body), { headers: { "content-type": "application/json; charset=utf-8", "content-encoding": "gzip", vary: "accept-encoding" } });
  return new Response(body, { headers: { "content-type": "application/json; charset=utf-8" } });
});

runs.get("/:id/raw", (c) => {
  const id = c.req.param("id");
  if (!validId(id)) return c.json({ error: "bad id" }, 400);
  const path = transcriptPath(Number(id));
  if (!existsSync(path)) return c.json({ error: "no transcript for this run" }, 404);
  return new Response(Bun.file(path), {
    headers: { "content-type": "application/x-ndjson; charset=utf-8", "content-disposition": `attachment; filename="run-${id}.jsonl"`, "cache-control": "no-store" },
  });
});
