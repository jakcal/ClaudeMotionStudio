// The video agent's stream-json, live: transcript file per run, a readable "what is it doing" state,
// and process-tree cleanup (a run that spawned background shells can outlive its own result).
import { appendFileSync, existsSync, mkdirSync, readdirSync, rmSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { videoConfig } from "./config";

export const runsDir = () => resolve(videoConfig().home, "runs");
export const transcriptPath = (runId: number) => resolve(runsDir(), `${runId}.jsonl`);
export const TRANSCRIPT_KEEP_DAYS = 14;

export type Step = { at: number; kind: "tool" | "text" | "result" | "note"; text: string };
export type Live = {
  runId: number;
  task: string | null;
  subject: string | null;
  model: string;
  startedAt: number;
  lastEventAt: number;
  // the latest tool call or text, one line
  step: string;
  steps: Step[];
  turns: number;
  tools: number;
  // video and language the agent last touched (from paths and ids in its tool calls)
  video: string | null;
  lang: string | null;
  tokens: { input: number; output: number; cacheRead: number; cacheWrite: number };
  resultAt: number | null;
};

const VIDEO_ID = /\b([a-z0-9]{2,6}-\d{8}-\d{2})\b/;
const FILM_PATH = /films\/([a-z0-9]{2,6}-\d{8}-\d{2})\/([a-z]{2,3}(?:-[a-z0-9]{2,8})?)\b/;
const one = (s: string, n = 160) => s.replace(/\s+/g, " ").trim().slice(0, n);

export function newLive(runId: number, model: string, task: string | null, subject: string | null, startedAt: number): Live {
  return { runId, task, subject, model, startedAt, lastEventAt: startedAt, step: "starting", steps: [], turns: 0, tools: 0, video: null, lang: null, tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, resultAt: null };
}

// One-line summary of a tool call.
export function describeTool(name: string, input: any): string {
  const i = input ?? {};
  const short = (p: unknown) => String(p ?? "").replace(/^.*?\/(data\/video\/|pipeline\/|prompts\/|scripts\/)/, "$1");
  if (name === "Bash") return `$ ${one(String(i.description || i.command || ""), 140)}`;
  if (name === "Read") return `read ${short(i.file_path)}`;
  if (name === "Write") return `write ${short(i.file_path)}`;
  if (name === "Edit") return `edit ${short(i.file_path)}`;
  if (name === "Glob") return `find ${one(String(i.pattern ?? ""), 100)}`;
  if (name === "Grep") return `search "${one(String(i.pattern ?? ""), 80)}"`;
  return `${name} ${one(JSON.stringify(i), 100)}`;
}

function touch(live: Live, s: string) {
  const f = s.match(FILM_PATH);
  if (f) {
    live.video = f[1]!;
    live.lang = f[2]!;
    return;
  }
  const v = s.match(VIDEO_ID);
  if (v && v[1] !== live.video) {
    live.video = v[1]!;
    live.lang = null;
  }
}

function push(live: Live, step: Step) {
  live.step = step.text;
  live.steps.push(step);
  if (live.steps.length > 12) live.steps.shift();
}

const seenIds = new WeakMap<Live, Set<string>>();

// Feed one parsed stream-json event. Returns it unchanged.
export function feed(live: Live, ev: any, now = Date.now()) {
  live.lastEventAt = now;
  if (ev.type === "assistant") {
    // claude sends one assistant event per content block, all with the same message id and usage: count once
    const seen = seenIds.get(live) ?? new Set<string>();
    seenIds.set(live, seen);
    const id = ev.message?.id as string | undefined;
    const first = !id || !seen.has(id);
    if (id) seen.add(id);
    if (first) live.turns++;
    const u = first ? ev.message?.usage : null;
    if (u) {
      live.tokens.input += u.input_tokens ?? 0;
      live.tokens.output += u.output_tokens ?? 0;
      live.tokens.cacheRead += u.cache_read_input_tokens ?? 0;
      live.tokens.cacheWrite += u.cache_creation_input_tokens ?? 0;
    }
    for (const c of ev.message?.content ?? []) {
      if (c.type === "tool_use") {
        live.tools++;
        const text = describeTool(c.name, c.input);
        touch(live, JSON.stringify(c.input ?? {}));
        push(live, { at: now, kind: "tool", text });
      } else if (c.type === "text" && c.text?.trim()) {
        push(live, { at: now, kind: "text", text: one(c.text, 200) });
      }
    }
  } else if (ev.type === "result") {
    live.resultAt = now;
    push(live, { at: now, kind: "result", text: ev.is_error ? `finished with an error: ${one(String(ev.result ?? ev.subtype ?? ""), 160)}` : "finished" });
  }
  return ev;
}

export function note(live: Live, text: string) {
  push(live, { at: Date.now(), kind: "note", text });
}

// Transcript: one stream-json event per line, plus studio_* lines of our own.
export function appendTranscript(runId: number, line: string) {
  try {
    mkdirSync(runsDir(), { recursive: true });
    appendFileSync(transcriptPath(runId), line.endsWith("\n") ? line : `${line}\n`);
  } catch (e) {
    console.error(`[video] transcript write failed: ${(e as Error).message}`);
  }
}

export function pruneTranscripts(days = TRANSCRIPT_KEEP_DAYS) {
  const dir = runsDir();
  if (!existsSync(dir)) return 0;
  let n = 0;
  for (const f of readdirSync(dir)) {
    if (!/^\d+\.jsonl$/.test(f)) continue;
    const p = resolve(dir, f);
    try {
      if (Date.now() - statSync(p).mtimeMs > days * 86_400_000) {
        rmSync(p, { force: true });
        n++;
      }
    } catch {}
  }
  return n;
}

// ---- process tree ----
type Proc = { pid: number; ppid: number; pgid: number };

function psTable(): Proc[] {
  try {
    const r = Bun.spawnSync(["ps", "-A", "-o", "pid=,ppid=,pgid="]);
    return r.stdout
      .toString()
      .split("\n")
      .map((l) => l.trim().split(/\s+/).map(Number))
      .filter((a) => a.length === 3 && a.every(Number.isFinite))
      .map(([pid, ppid, pgid]) => ({ pid: pid!, ppid: ppid!, pgid: pgid! }));
  } catch {
    return [];
  }
}

// Every process under root, plus the process groups those started (background shells), never our own group.
export function treeOf(root: number): Set<number> {
  const table = psTable();
  const own = table.find((p) => p.pid === process.pid)?.pgid ?? -1;
  const kids = new Map<number, number[]>();
  for (const p of table) kids.set(p.ppid, [...(kids.get(p.ppid) ?? []), p.pid]);
  const out = new Set<number>();
  const stack = [root];
  while (stack.length) {
    const pid = stack.pop()!;
    if (out.has(pid)) continue;
    out.add(pid);
    stack.push(...(kids.get(pid) ?? []));
  }
  const groups = new Set(table.filter((p) => out.has(p.pid) && p.pid !== root).map((p) => p.pgid));
  // Bun starts the run as its own group leader: its group outlives it (orphaned background shells keep it)
  groups.add(root);
  groups.delete(own);
  for (const p of table) if (groups.has(p.pgid) && p.pid !== process.pid) out.add(p.pid);
  out.delete(process.pid);
  return out;
}

const signal = (pid: number, sig: NodeJS.Signals) => {
  try {
    process.kill(pid, sig);
    return true;
  } catch {
    return false;
  }
};

// TERM the whole tree (plus pids seen earlier that are still around), KILL whatever is left 5 s later.
// Record the tree with each pid's process group (to tell a reused pid from ours later).
export function snapshot(root: number, into: Map<number, number>) {
  const table = new Map(psTable().map((p) => [p.pid, p.pgid]));
  for (const pid of treeOf(root)) if (table.has(pid)) into.set(pid, table.get(pid)!);
}

export function killTree(root: number, known: Map<number, number> = new Map()) {
  // a pid seen earlier only counts if it is now an orphan (its parent is gone) still in the same process group: pids get reused
  const orphans = new Map(psTable().filter((p) => p.ppid === 1).map((p) => [p.pid, p.pgid]));
  const pids = new Set([...treeOf(root), ...[...known].filter(([pid, pgid]) => orphans.get(pid) === pgid).map(([pid]) => pid)]);
  pids.delete(process.pid);
  for (const pid of pids) signal(pid, "SIGTERM");
  setTimeout(() => {
    for (const pid of pids) signal(pid, "SIGKILL");
  }, 5000);
  return pids.size;
}
