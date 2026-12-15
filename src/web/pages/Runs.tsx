import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "wouter";
import { api, usd, usePoll } from "../api";
import { btn, btnGhost } from "../video/shared";
import { dur, taskLabel } from "../video/AgentCard";

// Agent run history (/video/runs) and one run's readable transcript (/video/runs/:id). Server: video/runsRoutes.ts.

type RunRow = { id: number; startedAt: number; task: string | null; subject: string | null; model: string; durationMs: number | null; ok: boolean; costUsd: number | null; numTurns: number | null; error: string | null; hasTranscript: boolean };
type History = { running: number | null; runs: RunRow[]; week: { usd: number; unpriced?: number; days: { day: string; usd: number; runs: number }[]; tasks: { task: string; usd: number; runs: number }[] } };

type Entry = { i: number; line: number; t: number | null; kind: "text" | "tool" | "result" | "error" | "note" | "system"; tool?: string; summary: string; input?: string; output?: string; pending?: boolean; desc?: string; cmd?: string; path?: string; range?: string; edit?: { old: string; new: string; all?: boolean } };
type Meta = { startAt: number | null; reason: string | null; tools: string | null; killed: string[]; end: { ok: boolean; error: string | null; killed: string | null; durationMs: number | null; costUsd: number | null } | null; result: { isError: boolean; costUsd: number | null; numTurns: number | null } | null; lines: number; bytes: number };
type Detail = { run: (RunRow & { error: string | null; toolsUsed: string[] | null; inputTokens: number | null; outputTokens: number | null; cacheReadTokens: number | null; cacheWriteTokens: number | null }) | null; live: boolean; transcript: { offset: number; total: number; entries: Entry[]; meta: Meta; parseMs: number } | null };

const card = "rounded-xl border border-line bg-panel shadow-[var(--shadow-card)]";
const when = (ms: number) => new Date(ms).toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
const dayLabel = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });

function Outcome({ r, running }: { r: Pick<RunRow, "ok" | "error" | "durationMs">; running?: boolean }) {
  if (running) return <span className="inline-flex items-center gap-1.5 text-info"><span className="size-1.5 animate-pulse rounded-full bg-info" aria-hidden />running</span>;
  if (r.ok) return <span className="inline-flex items-center gap-1.5 text-go"><span className="size-1.5 rounded-full bg-go" aria-hidden />ok</span>;
  return (
    <span className="inline-flex min-w-0 items-center gap-1.5 text-warn" title={r.error ?? undefined}>
      <span className="size-1.5 shrink-0 rounded-full bg-warn" aria-hidden />
      <span className="truncate">{r.error ? r.error.replace(/^claude error /, "") : r.durationMs == null ? "no result" : "failed"}</span>
    </span>
  );
}

// Runs through a model provider ("<provider>/<model>") have no cost when the provider has no prices
const runCost = (costUsd: number | null | undefined, model: string | null | undefined) => (costUsd == null && model?.includes("/") ? "cost unknown" : usd(costUsd));

export function RunsList() {
  const { data, error } = usePoll<History>("/runs", 15000);
  if (error) return <p className="py-10 text-warn">{error}</p>;
  if (!data) return <p className="py-10 text-faint">Loading runs</p>;
  const max = Math.max(0.01, ...data.week.days.map((d) => d.usd));
  return (
    <div className="grid gap-6">
      <header>
        <h1 className="text-[26px] font-semibold leading-tight text-fg">Agent runs</h1>
        <p className="mt-1 text-dim">Every run of the video agent, with what it did. Transcripts are kept 14 days.</p>
      </header>

      <section className="grid gap-3 sm:grid-cols-2" aria-label="Spend over the last 7 days">
        <div className={`${card} p-4`}>
          <div className="flex items-baseline justify-between">
            <h2 className="text-[13px] font-medium text-dim">Last 7 days by day</h2>
            <span className="text-[18px] font-semibold text-fg tnum">{usd(data.week.usd)}</span>
          </div>
          {!!data.week.unpriced && <p className="text-[12px] text-faint">+ {data.week.unpriced} provider run{data.week.unpriced === 1 ? "" : "s"}, cost unknown</p>}
          <ul className="mt-2 grid gap-1">
            {data.week.days.map((d) => (
              <li key={d.day} className="grid grid-cols-[6.5rem_1fr_4rem] items-center gap-2 text-[13px]">
                <span className="text-dim">{dayLabel(d.day)}</span>
                <span className="h-1.5 overflow-hidden rounded-full bg-raise" aria-hidden><span className="block h-full rounded-full bg-fg/60" style={{ width: `${(d.usd / max) * 100}%` }} /></span>
                <span className="text-right text-fg tnum">{usd(d.usd)}</span>
              </li>
            ))}
            {!data.week.days.length && <li className="text-[13px] text-faint">No runs this week</li>}
          </ul>
        </div>
        <div className={`${card} p-4`}>
          <h2 className="text-[13px] font-medium text-dim">Last 7 days by task</h2>
          <ul className="mt-2 grid gap-1">
            {data.week.tasks.map((t) => (
              <li key={t.task} className="flex items-baseline gap-2 text-[13px]">
                <span className="text-fg">{t.task === "unknown" ? "Not tagged" : taskLabel(t.task)}</span>
                <span className="text-faint tnum">{t.runs} run{t.runs === 1 ? "" : "s"}</span>
                <span className="ml-auto text-fg tnum">{usd(t.usd)}</span>
              </li>
            ))}
          </ul>
        </div>
      </section>

      <section aria-label="Runs">
        {/* desktop table */}
        <div className={`${card} hidden overflow-hidden md:block`}>
          <table className="w-full table-fixed text-left text-[13px]">
            <thead className="border-b border-line text-[12px] text-faint">
              <tr>
                <th className="w-32 px-3 py-2 font-medium">When</th>
                <th className="w-44 px-3 py-2 font-medium">Task</th>
                <th className="w-16 px-3 py-2 font-medium">Model</th>
                <th className="w-20 px-3 py-2 text-right font-medium">Time</th>
                <th className="w-16 px-3 py-2 text-right font-medium">Cost</th>
                <th className="w-14 px-3 py-2 text-right font-medium">Turns</th>
                <th className="px-3 py-2 font-medium">Outcome</th>
              </tr>
            </thead>
            <tbody>
              {data.runs.map((r) => (
                <tr key={r.id} className="border-b border-line last:border-0 hover:bg-ink">
                  <td className="px-3 py-2 text-dim tnum">
                    <Link href={`/video/runs/${r.id}`} className="hover:text-fg hover:underline" aria-label={`Run ${r.id}, ${when(r.startedAt)}`}>{when(r.startedAt)}</Link>
                  </td>
                  <td className="truncate px-3 py-2">
                    <Link href={`/video/runs/${r.id}`} className="text-fg hover:underline">{taskLabel(r.task)}</Link>
                    {r.subject && <span className="ml-1.5 text-faint">{r.subject}</span>}
                  </td>
                  <td className="max-w-[14rem] truncate px-3 py-2 text-dim" title={r.model}>{r.model}</td>
                  <td className="px-3 py-2 text-right text-dim tnum">{data.running === r.id ? "-" : dur(r.durationMs)}</td>
                  <td className="px-3 py-2 text-right text-fg tnum">{data.running === r.id ? usd(r.costUsd) : runCost(r.costUsd, r.model)}</td>
                  <td className="px-3 py-2 text-right text-dim tnum">{r.numTurns ?? "-"}</td>
                  <td className="px-3 py-2"><div className="flex min-w-0 items-center gap-2"><Outcome r={r} running={data.running === r.id} />{!r.hasTranscript && <span className="ml-auto shrink-0 text-[11.5px] text-faint">no transcript</span>}</div></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {/* phone: stacked rows */}
        <ul className={`${card} divide-y divide-line md:hidden`}>
          {data.runs.map((r) => (
            <li key={r.id}>
              <Link href={`/video/runs/${r.id}`} className="block px-3 py-2.5 active:bg-ink">
                <div className="flex items-baseline gap-2">
                  <span className="truncate font-medium text-fg">{taskLabel(r.task)}</span>
                  {r.subject && <span className="truncate text-[12.5px] text-faint">{r.subject}</span>}
                  <span className="ml-auto shrink-0 text-fg tnum">{data.running === r.id ? usd(r.costUsd) : runCost(r.costUsd, r.model)}</span>
                </div>
                <div className="mt-0.5 flex items-center gap-2 text-[12.5px] text-dim tnum">
                  <span>{when(r.startedAt)}</span>
                  <span className="truncate" title={r.model}>{r.model}</span>
                  <span>{data.running === r.id ? "" : dur(r.durationMs)}</span>
                  <span className="ml-auto min-w-0 max-w-[50%]"><Outcome r={r} running={data.running === r.id} /></span>
                </div>
              </Link>
            </li>
          ))}
        </ul>
        {!data.runs.length && <p className="py-6 text-faint">No runs yet.</p>}
      </section>
    </div>
  );
}

// ---- detail ----

const wrap = "[overflow-wrap:anywhere]";

function Hl({ text, q }: { text: string; q: string }) {
  if (!q) return <>{text}</>;
  const lower = text.toLowerCase();
  const out: React.ReactNode[] = [];
  let at = 0;
  for (let i = lower.indexOf(q); i >= 0 && out.length < 400; i = lower.indexOf(q, at)) {
    if (i > at) out.push(text.slice(at, i));
    out.push(<mark key={i} className="rounded-[2px] bg-[#ffe58a] text-[#26251f]">{text.slice(i, i + q.length)}</mark>);
    at = i + q.length;
  }
  out.push(text.slice(at));
  return <>{out.map((x, k) => <Fragment key={k}>{x}</Fragment>)}</>;
}

// Agent prose: `code` spans as code, the rest as text (plain highlight while searching)
function Prose({ text, q }: { text: string; q: string }) {
  if (q) return <Hl text={text} q={q} />;
  return (
    <>
      {text.split(/(`[^`\n]+`)/).map((part, k) =>
        part.length > 2 && part.startsWith("`") && part.endsWith("`") ? (
          <code key={k} className={`rounded bg-raise px-1 py-px font-mono text-[12.5px] ${wrap}`}>{part.slice(1, -1)}</code>
        ) : (
          <Fragment key={k}>{part}</Fragment>
        ),
      )}
    </>
  );
}

async function copyText(s: string) {
  try {
    await navigator.clipboard.writeText(s);
    return true;
  } catch {
    // plain http over Tailscale has no clipboard API
    const ta = document.createElement("textarea");
    ta.value = s;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    ta.remove();
    return ok;
  }
}

function CopyBtn({ text }: { text: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      className="rounded px-1.5 py-0.5 text-[11.5px] text-faint hover:bg-raise hover:text-fg"
      onClick={async () => {
        if (await copyText(text)) {
          setDone(true);
          setTimeout(() => setDone(false), 1200);
        }
      }}
    >
      {done ? "Copied" : "Copy"}
    </button>
  );
}

const lineCount = (s: string) => (s ? s.replace(/\n$/, "").split("\n").length : 0);
const pre = `max-h-[26rem] overflow-auto whitespace-pre-wrap ${wrap} rounded-lg bg-ink px-3 py-2 font-mono text-[12px] leading-relaxed text-fg`;

function Block({ label, text, q, tone, prompt }: { label: string; text: string; q: string; tone?: string; prompt?: boolean }) {
  return (
    <div className="min-w-0">
      <div className="mb-1 flex items-center gap-2 text-[11.5px] font-medium text-faint">
        <span className="min-w-0 truncate" title={label}>{label}</span>
        <span className="shrink-0 tnum">{lineCount(text) > 1 ? `${lineCount(text).toLocaleString("en")} lines` : ""}</span>
        <span className="ml-auto"><CopyBtn text={text} /></span>
      </div>
      <pre className={`${pre} ${tone ?? ""}`}>{prompt && <span className="select-none text-faint">$ </span>}<Hl text={text} q={q} /></pre>
    </div>
  );
}

function Diff({ edit, q }: { edit: NonNullable<Entry["edit"]>; q: string }) {
  const rows = (s: string, sign: "-" | "+") =>
    (s ? s.replace(/\n$/, "").split("\n") : []).map((l, k) => (
      <div key={`${sign}${k}`} className={sign === "-" ? "bg-warn/[0.09]" : "bg-go/[0.10]"}>
        <span className={`inline-block w-4 select-none ${sign === "-" ? "text-warn" : "text-go"}`}>{sign}</span>
        <Hl text={l} q={q} />
      </div>
    ));
  return (
    <div className="min-w-0">
      <div className="mb-1 flex items-center gap-2 text-[11.5px] font-medium text-faint">
        <span>Change{edit.all ? " (every match)" : ""}</span>
        <span className="ml-auto"><CopyBtn text={edit.new} /></span>
      </div>
      <pre className={`${pre} px-0 [&>div]:px-3`}>
        {rows(edit.old, "-")}
        {rows(edit.new, "+")}
      </pre>
    </div>
  );
}

type Force = { v: number; open: boolean };

function ToolHead({ e, q }: { e: Entry; q: string }) {
  // first line: what the call is for; second: the exact command / path
  let title = e.summary.replace(/^\$ /, "");
  let sub: string | null = null;
  if (e.tool === "Bash") {
    title = e.desc ?? e.cmd?.split("\n")[0] ?? title;
    sub = e.desc && e.cmd ? e.cmd.replace(/\s+/g, " ") : null;
  } else if (e.path && (e.tool === "Read" || e.tool === "Write" || e.tool === "Edit")) {
    title = e.path;
    sub = e.range ?? (e.edit ? `-${lineCount(e.edit.old)} +${lineCount(e.edit.new)} lines` : null);
  } else if (e.tool === "Glob" || e.tool === "Grep") {
    title = e.cmd ?? title;
    sub = [e.path, e.range].filter(Boolean).join(" · ") || null;
  }
  const mono = e.tool && !(e.tool === "Bash" && e.desc);
  return (
    <span className="grid min-w-0 flex-1">
      <span className={`truncate ${mono ? "font-mono text-[12.5px]" : ""} ${e.kind === "error" ? "text-warn" : "text-fg"}`} title={title}>
        <Hl text={title} q={q} />
      </span>
      {sub && (
        <span className="truncate font-mono text-[11.5px] text-faint" title={sub.length > 400 ? `${sub.slice(0, 400)}…` : sub}>
          <Hl text={sub} q={q} />
        </span>
      )}
    </span>
  );
}

function EntryRow({ e, q, force }: { e: Entry; q: string; force: Force }) {
  const [open, setOpen] = useState<boolean | null>(null);
  useEffect(() => {
    if (force.v) setOpen(force.open);
  }, [force]);
  const inBody = !!q && [e.input, e.output].some((s) => s?.toLowerCase().includes(q));
  const isOpen = open ?? inBody;
  const tLabel = e.t != null ? `+${dur(e.t)}` : null;

  if (e.kind === "text") {
    return (
      <li className="relative min-w-0 py-2.5 pl-7">
        <span className="absolute left-[7px] top-[15px] size-[9px] rounded-full bg-accent ring-4 ring-ink" aria-hidden />
        <div className={`whitespace-pre-wrap ${wrap} text-[14px] leading-relaxed text-fg`}><Prose text={e.input ?? e.summary} q={q} /></div>
      </li>
    );
  }

  const hasBody = !!(e.input || e.output || e.edit);
  const isErr = e.kind === "error";
  const quiet = e.kind === "system" || e.kind === "note";
  const tone = isErr ? "border-warn/35 bg-warn/[0.05]" : e.kind === "result" ? "border-go/35 bg-go/[0.05]" : quiet ? "border-transparent" : "border-line bg-panel";
  const id = `entry-${e.i}`;
  const outLines = e.output ? lineCount(e.output) : 0;
  const dot = e.pending ? "bg-info animate-pulse" : isErr ? "bg-warn" : e.kind === "result" ? "bg-go" : quiet ? "bg-line" : "bg-faint/60";

  return (
    <li className="relative min-w-0 py-1 pl-7">
      <span className={`absolute left-[8px] top-[17px] size-[7px] rounded-full ring-4 ring-ink ${dot}`} aria-hidden />
      <div className={`min-w-0 rounded-lg border ${tone}`}>
        <button
          type="button"
          className={`flex w-full min-w-0 items-center gap-2 px-2.5 text-left text-[13px] disabled:cursor-default ${quiet ? "py-1" : "py-1.5"}`}
          onClick={() => setOpen(!isOpen)}
          disabled={!hasBody}
          aria-expanded={hasBody ? isOpen : undefined}
          aria-controls={hasBody ? id : undefined}
        >
          {e.tool && <span className="shrink-0 rounded bg-raise px-1.5 py-px font-mono text-[11px] text-dim">{e.tool}</span>}
          {e.tool ? (
            <ToolHead e={e} q={q} />
          ) : (
            <span className={`min-w-0 flex-1 truncate ${isErr ? "text-warn" : e.kind === "result" ? "text-go" : "text-dim"}`} title={e.summary}>
              <Hl text={e.summary} q={q} />
            </span>
          )}
          {e.pending && <span className="shrink-0 text-[11.5px] text-info">running</span>}
          {isErr && e.tool && <span className="shrink-0 text-[11.5px] text-warn">error</span>}
          {outLines > 0 && !e.pending && <span className="hidden shrink-0 text-[11.5px] text-faint tnum sm:inline">{outLines.toLocaleString("en")} line{outLines === 1 ? "" : "s"}</span>}
          {tLabel && <span className="shrink-0 text-[11.5px] text-faint tnum">{tLabel}</span>}
          {hasBody && <span className={`shrink-0 text-faint transition-transform ${isOpen ? "rotate-90" : ""}`} aria-hidden>▸</span>}
        </button>
        {hasBody && isOpen && (
          <div id={id} className="grid min-w-0 gap-2 border-t border-line px-2.5 py-2">
            {e.tool === "Bash" && e.cmd ? (
              <Block label={e.desc ? `Command: ${e.desc}` : "Command"} text={e.cmd} q={q} prompt />
            ) : e.edit ? (
              <Diff edit={e.edit} q={q} />
            ) : e.tool === "Read" || e.tool === "Glob" || e.tool === "Grep" ? null : (
              e.input && <Block label={e.tool === "Write" ? "Content" : e.tool ? "Input" : e.kind === "result" ? "Final message" : "Details"} text={e.tool === "Write" ? e.input.replace(/^[^\n]*\n\n/, "") : e.input} q={q} />
            )}
            {e.output != null && e.output !== "" ? (
              <Block label="Output" text={e.output} q={q} tone={isErr ? "bg-warn/[0.07]" : ""} />
            ) : (
              e.tool && !e.pending && <p className="text-[12px] text-faint">No output</p>
            )}
          </div>
        )}
      </div>
    </li>
  );
}

type Filter = "all" | "text" | "tools" | "errors";
const FILTERS: { k: Filter; label: string }[] = [
  { k: "all", label: "All" },
  { k: "text", label: "Messages" },
  { k: "tools", label: "Tools" },
  { k: "errors", label: "Errors" },
];
const inFilter = (e: Entry, f: Filter, tool: string | null) =>
  (tool ? e.tool === tool : true) &&
  (f === "all" || (f === "text" ? e.kind === "text" || e.kind === "result" : f === "tools" ? !!e.tool : e.kind === "error"));

const kTok = (n: number | null | undefined) => (n == null ? "-" : n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}k` : String(n));

export function RunDetail({ id }: { id: string }) {
  const [d, setD] = useState<Detail | null>(null);
  const [entries, setEntries] = useState<Entry[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [tool, setTool] = useState<string | null>(null);
  const [force, setForce] = useState<Force>({ v: 0, open: false });
  const [finalOpen, setFinalOpen] = useState(false);
  const endRef = useRef<HTMLDivElement>(null);
  const have = useRef(0);

  useEffect(() => {
    let stop = false;
    let t: ReturnType<typeof setTimeout>;
    have.current = 0;
    setEntries([]);
    setD(null);
    const load = async () => {
      let live = false;
      try {
        const r = await api<Detail>(`/runs/${id}?from=${have.current}`);
        if (stop) return;
        live = r.live;
        setD(r);
        setErr(null);
        if (r.transcript) {
          const tr = r.transcript;
          setEntries((old) => {
            const next = [...old.slice(0, tr.offset), ...tr.entries];
            // next poll resends from the first call still waiting for its result, so its output gets filled in
            const p = next.findIndex((e) => e.pending);
            have.current = p >= 0 ? p : next.length;
            return next;
          });
        }
      } catch (e) {
        setErr((e as Error).message);
      }
      if (!stop && live) t = setTimeout(load, document.visibilityState === "visible" ? 4000 : 15000);
    };
    void load();
    return () => {
      stop = true;
      clearTimeout(t);
    };
  }, [id]);

  const q = query.trim().toLowerCase();
  const counts = useMemo(() => {
    const tools = new Map<string, number>();
    let text = 0;
    let errors = 0;
    let calls = 0;
    for (const e of entries) {
      if (e.tool) {
        calls++;
        tools.set(e.tool, (tools.get(e.tool) ?? 0) + 1);
      }
      if (e.kind === "text" || e.kind === "result") text++;
      if (e.kind === "error") errors++;
    }
    return { all: entries.length, text, tools: calls, errors, byTool: [...tools].sort((a, b) => b[1] - a[1]) };
  }, [entries]);
  const shown = useMemo(
    () => entries.filter((e) => inFilter(e, filter, tool) && (!q || [e.summary, e.tool, e.input, e.output].some((s) => s?.toLowerCase().includes(q)))),
    [entries, q, filter, tool],
  );
  const finalMsg = useMemo(() => [...entries].reverse().find((e) => e.kind === "result" && e.input?.trim() && e.summary.startsWith("Finished"))?.input ?? null, [entries]);

  if (err && !d) return <p className="py-10 text-warn">{err}</p>;
  if (!d) return <p className="py-10 text-faint">Loading run {id}</p>;
  const r = d.run;
  const m = d.transcript?.meta;
  const cost = r?.costUsd ?? m?.end?.costUsd ?? m?.result?.costUsd ?? null;
  const killed = m?.killed.length ? m.killed : null;
  const errorText = r?.error ?? m?.end?.error ?? null;
  const tokens = r && (r.inputTokens != null || r.outputTokens != null);

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
      <div>
        <Link href="/video/runs" className="text-[13px] text-dim hover:text-fg">← All runs</Link>
      </div>
      <header className={`${card} min-w-0 p-4`}>
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
          <h1 className="text-[22px] font-semibold leading-tight text-fg">{taskLabel(r?.task)}</h1>
          {r?.subject && <span className={`min-w-0 text-dim ${wrap}`}>{r.subject}</span>}
          <span className="text-[13px] text-faint tnum">run {id}</span>
          <span className="ml-auto text-[13px]">{d.live ? <Outcome r={{ ok: false, error: null, durationMs: null }} running /> : r?.ok ? <Outcome r={r} /> : r ? <span className="inline-flex items-center gap-1.5 text-warn"><span className="size-1.5 rounded-full bg-warn" aria-hidden />failed</span> : null}</span>
        </div>
        <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2 text-[13px] sm:grid-cols-5">
          <div className="min-w-0"><dt className="text-faint">Started</dt><dd className="text-fg tnum">{r ? when(r.startedAt) : m?.startAt ? when(m.startAt) : "-"}</dd></div>
          <div className="min-w-0"><dt className="text-faint">Model</dt><dd className={`text-fg ${wrap}`}>{r?.model ?? "-"}</dd></div>
          <div className="min-w-0"><dt className="text-faint">Duration</dt><dd className="text-fg tnum">{d.live ? `${dur(Date.now() - (r?.startedAt ?? Date.now()))} so far` : dur(r?.durationMs ?? m?.end?.durationMs)}</dd></div>
          <div className="min-w-0"><dt className="text-faint">Cost</dt><dd className="text-fg tnum">{d.live ? usd(cost) : runCost(cost, r?.model)}{r?.numTurns != null ? <span className="text-faint"> · {r.numTurns} turns</span> : null}</dd></div>
          {tokens && (
            <div className="min-w-0">
              <dt className="text-faint">Tokens</dt>
              <dd className="text-fg tnum" title={`input ${r!.inputTokens ?? "-"}, output ${r!.outputTokens ?? "-"}, cache read ${r!.cacheReadTokens ?? "-"}, cache write ${r!.cacheWriteTokens ?? "-"}`}>
                {kTok(r!.outputTokens)} out<span className="text-faint"> · {kTok(r!.cacheReadTokens)} cached</span>
              </dd>
            </div>
          )}
        </dl>
        {!d.live && errorText && <pre className={`mt-3 max-h-48 overflow-auto whitespace-pre-wrap ${wrap} rounded-lg bg-warn/[0.06] px-3 py-2 font-mono text-[12px] text-warn`}>{errorText}</pre>}
        {killed && <p className={`mt-2 text-[13px] text-warn ${wrap}`}>Stopped by the studio: {killed.join("; ")}</p>}
        {m?.reason && <p className={`mt-2 text-[13px] text-dim ${wrap}`}>Why it ran: {m.reason}</p>}
        {counts.byTool.length > 0 && (
          <div className="mt-3 flex flex-wrap items-center gap-1.5 text-[12px]">
            <span className="mr-1 text-faint">Tool calls</span>
            {counts.byTool.map(([name, n]) => (
              <button
                key={name}
                type="button"
                onClick={() => setTool(tool === name ? null : name)}
                aria-pressed={tool === name}
                className={`rounded-md border px-1.5 py-px font-mono tnum transition-colors ${tool === name ? "border-fg/40 bg-raise text-fg" : "border-line text-dim hover:bg-raise hover:text-fg"}`}
              >
                {name} <span className="text-faint">{n}</span>
              </button>
            ))}
          </div>
        )}
        {finalMsg && (
          <div className="mt-3 rounded-lg border border-go/30 bg-go/[0.04]">
            <button type="button" className="flex w-full items-center gap-2 px-3 py-2 text-left text-[13px] font-medium text-fg" onClick={() => setFinalOpen(!finalOpen)} aria-expanded={finalOpen}>
              <span className="text-go" aria-hidden>✓</span>
              Agent's final report
              <span className="font-normal text-faint tnum">{lineCount(finalMsg)} lines</span>
              <span className={`ml-auto text-faint transition-transform ${finalOpen ? "rotate-90" : ""}`} aria-hidden>▸</span>
            </button>
            <div className={`border-t border-go/20 px-3 py-2 text-[13.5px] leading-relaxed text-fg whitespace-pre-wrap ${wrap} ${finalOpen ? "" : "line-clamp-3"}`}>
              <Prose text={finalMsg} q="" />
            </div>
          </div>
        )}
      </header>

      {!d.transcript ? (
        <p className={`${card} p-4 text-dim`}>No transcript for this run. Runs before transcripts existed, or older than 14 days, have none.</p>
      ) : (
        <>
          <div className="sticky top-12 z-10 -mx-1 grid min-w-0 gap-2 bg-ink/95 px-1 py-2 backdrop-blur lg:top-0">
            <div className="flex min-w-0 items-center gap-2">
              <label className="relative min-w-0 flex-1">
                <span className="sr-only">Search the transcript</span>
                <input
                  type="search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search commands, output, messages"
                  className="w-full rounded-lg border border-line bg-panel px-3 py-1.5 text-fg placeholder:text-faint focus:border-dim focus:outline-none"
                />
              </label>
              <a className={btn} href={`/api/runs/${id}/raw`} download={`run-${id}.jsonl`}>Raw log</a>
            </div>
            <div className="flex min-w-0 flex-wrap items-center gap-1.5">
              <div className="flex rounded-lg border border-line bg-panel p-0.5 text-[12.5px]" role="group" aria-label="Show">
                {FILTERS.map((f) => (
                  <button
                    key={f.k}
                    type="button"
                    onClick={() => setFilter(f.k)}
                    aria-pressed={filter === f.k}
                    className={`rounded-md px-2 py-0.5 transition-colors ${filter === f.k ? "bg-raise text-fg" : "text-dim hover:text-fg"} ${f.k === "errors" && counts.errors ? "text-warn" : ""}`}
                  >
                    {f.label} <span className="text-faint tnum">{counts[f.k === "all" ? "all" : f.k]}</span>
                  </button>
                ))}
              </div>
              {tool && (
                <button type="button" className="rounded-md border border-line bg-panel px-2 py-0.5 font-mono text-[12px] text-fg hover:bg-raise" onClick={() => setTool(null)} aria-label={`Clear the ${tool} filter`}>
                  {tool} ✕
                </button>
              )}
              <span className="text-[12px] text-faint tnum" aria-live="polite">{shown.length !== entries.length ? `${shown.length} shown` : ""}</span>
              <span className="ml-auto flex items-center">
                <button type="button" className={btnGhost} onClick={() => setForce((f) => ({ v: f.v + 1, open: true }))}>Expand all</button>
                <button type="button" className={btnGhost} onClick={() => setForce((f) => ({ v: f.v + 1, open: false }))}>Collapse</button>
                <button type="button" className={btnGhost} onClick={() => endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" })}>End ↓</button>
              </span>
            </div>
          </div>
          <ol className="relative grid min-w-0 grid-cols-[minmax(0,1fr)] before:absolute before:inset-y-2 before:left-[11px] before:w-px before:bg-line" aria-label="Transcript">
            {shown.map((e) => <EntryRow key={e.i} e={e} q={q} force={force} />)}
          </ol>
          {!shown.length && <p className="py-4 text-center text-[13px] text-faint">Nothing matches.</p>}
          {d.live && <p className="flex items-center gap-2 text-[13px] text-info"><span className="size-1.5 animate-pulse rounded-full bg-info" aria-hidden />Live: new steps appear here</p>}
          <div ref={endRef} className="text-[12px] text-faint">{m ? `${m.lines.toLocaleString("en")} lines, ${(m.bytes / 1024).toFixed(0)} KB` : ""}</div>
        </>
      )}
    </div>
  );
}
