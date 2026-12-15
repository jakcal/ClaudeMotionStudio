import { useEffect, useState } from "react";
import { Link } from "wouter";
import { ago, usePoll } from "../api";

// Shapes of /api/runs/live (server: video/runsRoutes.ts).
export type LiveRun = {
  runId: number;
  task: string | null;
  subject: string | null;
  model: string;
  startedAt: number;
  lastEventAt: number;
  step: string;
  steps: { at: number; kind: string; text: string }[];
  turns: number;
  tools: number;
  video: string | null;
  lang: string | null;
  tokens: { input: number; output: number; cacheRead: number; cacheWrite: number };
  resultAt: number | null;
  elapsedMs: number;
  // usd null = unknown (model provider without prices)
  costEstimate: { usd: number | null; factor: number; basis: string };
  // set when the run goes through a model provider (docs/LLM_PROXY.md)
  provider?: { id: number; name: string; model: string } | null;
  typical: { ms: number | null; basis: string };
};
export type LiveState = { now: number; running: boolean; live: LiveRun | null; last: { at: number; ok: boolean; result: string; costUsd: number | null; durationMs: number; runId: number } | null };

export const TASK_LABEL: Record<string, string> = {
  setup: "Setup",
  request: "Edit request",
  make: "Making a video",
  brainstorm: "Brainstorm",
  render: "Render",
  reminder: "Voice reminder",
  quota: "Daily quota",
};
export const taskLabel = (t: string | null | undefined) => (t ? TASK_LABEL[t] ?? t : "Agent run");

export function dur(ms: number | null | undefined) {
  if (ms == null) return "-";
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m${m < 10 && s % 60 ? ` ${s % 60}s` : ""}`;
  return `${Math.floor(m / 60)}h ${m % 60}m`;
}

export const tok = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}k` : String(n));

type Renders = { current: { id: string; lang: string | null } | null; queued: number };

// Optional render queue (GET /api/video/renders). 404 until it ships: back off quietly.
function useRenders(): Renders | null {
  const [r, setR] = useState<Renders | null>(null);
  useEffect(() => {
    let stop = false;
    let t: ReturnType<typeof setTimeout>;
    const load = async () => {
      let next = 10_000;
      try {
        const res = await fetch("/api/video/renders");
        if (res.ok) {
          const d: any = await res.json();
          const cur = d.current ?? d.job ?? null;
          const queue = d.queued ?? d.queue ?? [];
          setR({ current: cur ? { id: cur.videoId ?? cur.id ?? "?", lang: cur.lang ?? null } : null, queued: Array.isArray(queue) ? queue.length : Number(queue) || 0 });
          if (!cur) next = 20_000;
        } else {
          setR(null);
          next = res.status === 404 ? 5 * 60_000 : 30_000;
        }
      } catch {
        next = 30_000;
      }
      if (!stop) t = setTimeout(load, next);
    };
    void load();
    return () => {
      stop = true;
      clearTimeout(t);
    };
  }, []);
  return r;
}

// Sidebar footer: what the agent is doing now, with elapsed vs typical and cost so far.
export function AgentCard({ running, paused, enabled, onGo }: { running: boolean; paused: boolean; enabled: boolean; onGo?: () => void }) {
  const { data } = usePoll<LiveState>("/runs/live", running ? 5000 : 15000);
  const renders = useRenders();
  const live = data?.running ? data.live : null;
  const busy = running || !!live;
  const head = live
    ? taskLabel(live.task)
    : busy
      ? "Agent working"
      : paused
        ? "Scheduler paused"
        : "Agent idle";
  const about = live ? live.subject ?? (live.video ? `${live.video}${live.lang ? ` ${live.lang}` : ""}` : null) : null;
  const typ = live?.typical.ms;
  const over = live && typ ? live.elapsedMs > typ * 1.5 : false;

  const body = (
    <>
      <div className="flex items-center gap-2 font-medium text-fg">
        <span className={`size-2 shrink-0 rounded-full ${busy ? "animate-pulse bg-info" : paused ? "bg-hot" : "bg-go"}`} aria-hidden />
        <span className="truncate">{head}</span>
        {about && <span className="truncate font-normal text-dim">· {about}</span>}
      </div>
      {live ? (
        <>
          <div className="mt-1 line-clamp-2 break-all font-mono text-[11.5px] leading-snug text-dim" title={live.step}>{live.step}</div>
          <div className="mt-1 flex flex-wrap gap-x-2 text-faint tnum">
            <span className={over ? "text-hot" : undefined}>{dur(live.elapsedMs)}{typ ? ` of ~${dur(typ)}` : ""}</span>
            <span title={live.costEstimate.basis}>{live.costEstimate.usd == null ? "cost unknown" : `~$${live.costEstimate.usd.toFixed(2)}`}</span>
            <span>{live.turns} turns</span>
          </div>
        </>
      ) : (
        <div className="mt-0.5 text-faint">
          {busy ? "starting" : enabled ? "Daily quota on" : "Makes what you ask for"}
          {!busy && data?.last && <> · last run {ago(data.last.at + data.last.durationMs)} ago{data.last.ok ? "" : ", failed"}</>}
        </div>
      )}
      {renders?.current && (
        <div className="mt-1.5 flex items-center gap-1.5 border-t border-line pt-1.5 text-dim">
          <span className="size-1.5 rounded-full bg-hot" aria-hidden />
          <span className="truncate">Rendering {renders.current.id}{renders.current.lang ? ` ${renders.current.lang}` : ""}</span>
          {renders.queued > 0 && <span className="ml-auto shrink-0 text-faint tnum">+{renders.queued} queued</span>}
        </div>
      )}
    </>
  );
  const cls = "block rounded-lg border border-line bg-panel px-3 py-2.5 text-[12.5px] shadow-[0_1px_2px_rgb(0_0_0/0.04)]";
  return live ? (
    <Link href={`/video/runs/${live.runId}`} onClick={onGo} className={`${cls} transition-colors hover:border-dim/40`} aria-label={`${head}${about ? ` on ${about}` : ""}: open the live transcript`}>
      {body}
    </Link>
  ) : (
    <div className={cls} role="status">{body}</div>
  );
}
