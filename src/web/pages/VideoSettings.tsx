import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "wouter";
import { ago, api } from "../api";
import { ProviderBlock } from "../video/Providers";
import { btn, btnGhost, btnPrimary, CopyButton, ProjectDot, StatusChip, useEleven, useLanguages } from "../video/shared";

// ---- types (mirror of /api/settings and /api/storage) ----

type Settings = {
  paused: boolean;
  video_enabled: boolean;
  video_every_min: number;
  render_workers: number;
  video_langs: string[];
  video_model: "auto" | "sonnet" | "opus";
  video_models: Record<JobKind, "sonnet" | "opus">;
  // 0 = Claude login, else an llm_providers id (docs/LLM_PROXY.md)
  agent_provider?: number;
  notify_enabled: boolean;
  ntfy_server: string;
  ntfy_topic: string;
  app_url: string;
  app_url_effective: string;
  storage_cap_gb: number;
  storage_auto_clean: boolean;
  storage_keep_stale_days: number;
  storage_posted_days: number;
  storage_clean_ready: boolean;
};

type JobKind = "setup" | "brainstorm" | "copy" | "film" | "render";
// One row per job kind (src/server/settings.ts video_models). Order = how often each costs real money.
const JOB_KINDS: { id: JobKind; label: string; hint: string }[] = [
  { id: "film", label: "Films", hint: "New videos, film edits, new shapes, added sections, the daily quota" },
  { id: "copy", label: "Copy edits", hint: "Edit requests on the words only, splicing a recorded part" },
  { id: "setup", label: "Project setup", hint: "Reads the repos and writes the brief" },
  { id: "brainstorm", label: "Brainstorms", hint: "Proposes ideas to pick from" },
  { id: "render", label: "Renders", hint: "Only the renders the studio could not time to the voice itself" },
];

type Cat = { id: string; label: string; group: Group; hint: string; bytes: number; files: number };
type Group = "finals" | "work" | "voices" | "sources" | "library" | "other";
type VideoUse = { id: string; projectId: string | null; status: string | null; day: string | null; posted: boolean; hook: string; bytes: number; work: number; byCat: Record<string, number> };
type Report = {
  at: number;
  ms: number;
  total: number;
  files: number;
  capBytes: number | null;
  over: boolean;
  busy: string | null;
  categories: Cat[];
  projects: { id: string; name: string; accent: string | null; bytes: number; videos: number }[];
  videos: VideoUse[];
  lastCheck: { at: number; result: string } | null;
  history: { at: string; trigger: string; scope: string; videoId: string | null; tiers: number[]; bytes: number; files: number; items: number; errors: string[] }[];
};
type PlanItem = { rel: string; dir: boolean; bytes: number; files: number; videoId: string | null; cat: string };
type Plan = { id: string; scope: string; videoId: string | null; blocked: string | null; tiers: { tier: number; label: string; bytes: number; files: number; items: PlanItem[] }[]; bytes: number; files: number };
type CleanResult = { ok: boolean; bytes: number; files: number; items: number; errors: string[]; skipped: number };

const GB = 1024 ** 3;
export function fmtBytes(n: number) {
  if (n >= GB) return `${(n / GB).toFixed(n >= 10 * GB ? 0 : 1)} GB`;
  if (n >= 1024 ** 2) return `${Math.round(n / 1024 ** 2)} MB`;
  return n > 0 ? `${Math.max(1, Math.round(n / 1024))} KB` : "0 KB";
}

// Storage groups for the stacked bar: categorical slots 1-5 in fixed order + a neutral grey for the rest.
const GROUPS: { id: Group; label: string; color: string }[] = [
  { id: "finals", label: "Finals", color: "#257de0" },
  { id: "work", label: "Work files", color: "#f47230" },
  { id: "voices", label: "Voices", color: "#00b894" },
  { id: "sources", label: "Film sources", color: "#f2a600" },
  { id: "library", label: "Library", color: "#ee7fac" },
  { id: "other", label: "DB, logs, other", color: "#b4b2ab" },
];
const groupColor = (g: string) => GROUPS.find((x) => x.id === g)?.color ?? "#b4b2ab";

const card = "rounded-xl border border-line bg-panel shadow-[var(--shadow-card)]";
export const field = "rounded-lg border border-line bg-panel px-3 py-1.5 text-[14px] text-fg placeholder:text-faint focus:border-dim focus:outline-none";
export const seg = (on: boolean) => `rounded-md px-3 py-1.5 text-[13px] font-medium tnum transition-colors ${on ? "bg-panel text-fg shadow-[0_1px_2px_rgb(0_0_0/0.08)]" : "text-dim hover:text-fg"}`;
export const segWrap = "inline-flex flex-wrap rounded-lg bg-ink p-0.5 ring-1 ring-line";

// ---- per-field save with a quiet "Saved" ----

export type SaveState = Record<string, "saving" | "saved" | { error: string }>;

function useSettings() {
  const [s, setS] = useState<Settings | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [st, setSt] = useState<SaveState>({});
  const timers = useRef<Record<string, ReturnType<typeof setTimeout>>>({});
  const load = () =>
    api<Settings>("/settings")
      .then((x) => {
        setS(x);
        setErr(null);
      })
      .catch((e) => setErr((e as Error).message));
  useEffect(() => {
    load();
  }, []);
  // key = the field the indicator belongs to; path = which endpoint writes it
  const save = async (key: string, patch: Partial<Settings>, via?: () => Promise<unknown>) => {
    const prev = s;
    setS((x) => (x ? { ...x, ...patch } : x));
    setSt((m) => ({ ...m, [key]: "saving" }));
    clearTimeout(timers.current[key]);
    try {
      if (via) await via();
      else await api("/settings", { method: "PUT", json: patch });
      setSt((m) => ({ ...m, [key]: "saved" }));
      timers.current[key] = setTimeout(() => setSt((m) => {
        const { [key]: _, ...rest } = m;
        return rest;
      }), 1800);
      if (via) load();
    } catch (e) {
      setS(prev);
      setSt((m) => ({ ...m, [key]: { error: (e as Error).message } }));
    }
  };
  return { s, err, st, save, reload: load };
}

function Saved({ state }: { state: SaveState[string] | undefined }) {
  return (
    <span aria-live="polite" className="inline-block min-w-[3.5rem] text-[12px]">
      {state === "saving" && <span className="text-faint">Saving…</span>}
      {state === "saved" && <span className="text-go">Saved ✓</span>}
      {state && typeof state === "object" && <span className="text-warn">{state.error}</span>}
    </span>
  );
}

function Toggle({ on, onChange, label, disabled }: { on: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!on)}
      className={`flex h-6 w-10 shrink-0 items-center rounded-full p-0.5 transition-colors disabled:opacity-40 ${on ? "justify-end bg-go" : "justify-start bg-line"}`}
    >
      <span className="block size-5 rounded-full bg-white shadow" />
    </button>
  );
}

function Section({ id, title, desc, children, aside }: { id: string; title: string; desc?: React.ReactNode; children: React.ReactNode; aside?: React.ReactNode }) {
  return (
    <section id={id} aria-labelledby={`${id}-h`} className={`${card} scroll-mt-20`}>
      <header className="flex flex-wrap items-start gap-x-4 gap-y-1 border-b border-line px-4 py-3.5 sm:px-5">
        <div className="min-w-0 flex-1">
          <h2 id={`${id}-h`} className="text-[15px] font-semibold text-fg">{title}</h2>
          {desc && <p className="mt-0.5 text-[12.5px] text-dim">{desc}</p>}
        </div>
        {aside}
      </header>
      <div className="grid gap-5 px-4 py-4 sm:px-5">{children}</div>
    </section>
  );
}

// One labelled setting row: label + hint on the left, control on the right (stacks on phones).
export function Row({ label, hint, state, children }: { label: string; hint?: React.ReactNode; state?: SaveState[string]; children: React.ReactNode }) {
  return (
    <div className="grid gap-2 sm:grid-cols-[minmax(0,15rem)_1fr] sm:gap-6">
      <div>
        <div className="flex items-baseline gap-2 text-[13.5px] font-medium text-fg">{label}<Saved state={state} /></div>
        {hint && <div className="mt-0.5 text-[12px] text-faint">{hint}</div>}
      </div>
      <div className="flex flex-wrap items-center gap-2">{children}</div>
    </div>
  );
}

// Number input that saves on blur / Enter, only when the value is valid and changed.
function NumberField({ value, min, max, suffix, onSave, label, step = 1 }: { value: number; min: number; max: number; suffix?: string; onSave: (n: number) => void; label: string; step?: number }) {
  const [v, setV] = useState(String(value));
  useEffect(() => setV(String(value)), [value]);
  const n = Number(v);
  const ok = v.trim() !== "" && Number.isFinite(n) && n >= min && n <= max;
  const commit = () => (ok && n !== value ? onSave(n) : !ok && setV(String(value)));
  return (
    <span className="inline-flex items-center gap-1.5">
      <input
        aria-label={label}
        inputMode="decimal"
        className={`${field} w-20 tnum ${ok ? "" : "border-warn"}`}
        value={v}
        step={step}
        onChange={(e) => setV(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
      />
      {suffix && <span className="text-[13px] text-dim">{suffix}</span>}
    </span>
  );
}

// ---- storage ----

function UsageBar({ r }: { r: Report }) {
  const groups = GROUPS.map((g) => ({ ...g, bytes: r.categories.filter((c) => c.group === g.id).reduce((a, c) => a + c.bytes, 0) })).filter((g) => g.bytes > 0);
  const scale = Math.max(r.total, r.capBytes ?? 0) || 1;
  const capAt = r.capBytes ? (r.capBytes / scale) * 100 : null;
  return (
    <div className="grid gap-3">
      <div className="relative">
        <div className="flex h-4 w-full gap-[2px] overflow-hidden rounded-[4px] bg-raise" role="img" aria-label={`${fmtBytes(r.total)} used: ${groups.map((g) => `${g.label} ${fmtBytes(g.bytes)}`).join(", ")}`}>
          {groups.map((g) => (
            <div key={g.id} className="h-full first:rounded-l-[4px] last:rounded-r-[4px]" style={{ width: `${(g.bytes / scale) * 100}%`, minWidth: 3, background: g.color }} title={`${g.label}: ${fmtBytes(g.bytes)}`} />
          ))}
        </div>
        {capAt != null && (
          <div className="pointer-events-none absolute -top-1 bottom-[-4px] w-0 border-l-2 border-dashed border-fg/70" style={{ left: `calc(${Math.min(capAt, 100)}% - 1px)` }} aria-hidden>
            <span className="absolute -top-5 -translate-x-1/2 whitespace-nowrap text-[11px] font-medium text-dim">cap</span>
          </div>
        )}
      </div>
      <ul className="flex flex-wrap gap-x-5 gap-y-1.5 text-[12.5px]">
        {groups.map((g) => (
          <li key={g.id} className="flex items-center gap-1.5">
            <span className="size-2.5 rounded-[3px]" style={{ background: g.color }} aria-hidden />
            <span className="text-fg">{g.label}</span>
            <span className="text-dim tnum">{fmtBytes(g.bytes)}</span>
            <span className="text-faint tnum">{Math.round((g.bytes / (r.total || 1)) * 100)}%</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function CategoryTable({ r }: { r: Report }) {
  const [open, setOpen] = useState(false);
  const rows = [...r.categories].sort((a, b) => b.bytes - a.bytes);
  return (
    <div>
      <button className={`${btnGhost} -ml-2.5`} aria-expanded={open} onClick={() => setOpen(!open)}>
        {open ? "Hide" : "Show"} every category <span aria-hidden>{open ? "▴" : "▾"}</span>
      </button>
      {open && (
        <div className="mt-2 overflow-x-auto">
          <table className="w-full min-w-[30rem] text-[13px]">
            <thead>
              <tr className="text-left text-[11.5px] text-faint">
                <th className="py-1.5 pr-3 font-medium">Category</th>
                <th className="py-1.5 pr-3 text-right font-medium">Size</th>
                <th className="py-1.5 text-right font-medium">Files</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {rows.map((c) => (
                <tr key={c.id}>
                  <td className="py-2 pr-3">
                    <div className="flex items-center gap-2">
                      <span className="size-2.5 shrink-0 rounded-[3px]" style={{ background: groupColor(c.group) }} aria-hidden />
                      <span className="font-medium text-fg">{c.label}</span>
                      {c.id === "work" && <span className="rounded bg-go/10 px-1.5 text-[11px] font-medium text-go">safe to delete</span>}
                      {c.id === "voices" && <span className="rounded bg-hot/10 px-1.5 text-[11px] font-medium text-hot">precious</span>}
                    </div>
                    <div className="pl-[18px] text-[12px] text-faint">{c.hint}</div>
                  </td>
                  <td className="py-2 pr-3 text-right align-top text-fg tnum">{fmtBytes(c.bytes)}</td>
                  <td className="py-2 text-right align-top text-dim tnum">{c.files.toLocaleString()}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function ProjectBars({ r }: { r: Report }) {
  const max = Math.max(1, ...r.projects.map((p) => p.bytes));
  if (!r.projects.length) return null;
  return (
    <div className="grid gap-2">
      <h3 className="text-[13px] font-semibold text-fg">By project</h3>
      <ul className="grid gap-2">
        {r.projects.map((p) => (
          <li key={p.id} className="grid grid-cols-[minmax(0,9rem)_1fr_auto] items-center gap-3 text-[13px]">
            <span className="flex min-w-0 items-center gap-2">
              <ProjectDot accent={p.accent} className="size-2.5" />
              <span className="truncate text-fg">{p.name}</span>
            </span>
            <span className="h-2 overflow-hidden rounded-full bg-raise" aria-hidden>
              <span className="block h-full rounded-full bg-fg/70" style={{ width: `${(p.bytes / max) * 100}%` }} />
            </span>
            <span className="text-right tnum text-dim">
              <span className="text-fg">{fmtBytes(p.bytes)}</span> · {p.videos} video{p.videos === 1 ? "" : "s"}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

type Sort = "size" | "work" | "day";

function VideoTable({ r, projects, onAction }: { r: Report; projects: Record<string, { name: string; accent: string | null }>; onAction: (videoId: string, action: "work" | "renders" | "all") => void }) {
  const [sort, setSort] = useState<Sort>("size");
  const [all, setAll] = useState(false);
  const rows = useMemo(() => {
    const v = [...r.videos];
    if (sort === "work") v.sort((a, b) => b.work - a.work);
    if (sort === "day") v.sort((a, b) => (b.day ?? "").localeCompare(a.day ?? "") || b.id.localeCompare(a.id));
    return v;
  }, [r.videos, sort]);
  const shown = all ? rows : rows.slice(0, 12);
  return (
    <div className="grid gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="mr-auto text-[13px] font-semibold text-fg">Biggest videos</h3>
        <span className="text-[12px] text-faint" id="vsort">Sort by</span>
        <span className={segWrap} role="group" aria-labelledby="vsort">
          {([["size", "Size"], ["work", "Work files"], ["day", "Newest"]] as const).map(([k, l]) => (
            <button key={k} className={seg(sort === k)} aria-pressed={sort === k} onClick={() => setSort(k)}>{l}</button>
          ))}
        </span>
      </div>
      {!rows.length ? (
        <p className="rounded-lg bg-ink px-3 py-4 text-[13px] text-faint">No video files on disk yet.</p>
      ) : (
        <ul className="divide-y divide-line rounded-lg border border-line">
          {shown.map((v) => {
            const p = v.projectId ? projects[v.projectId] : undefined;
            return (
              <li key={v.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2.5">
                <div className="flex min-w-0 flex-1 basis-60 items-center gap-2.5">
                  <ProjectDot accent={p?.accent ?? null} className="size-2.5" />
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-x-2">
                      {v.status ? <Link href={`/video/${v.id}`} className="font-mono text-[12.5px] text-fg hover:underline">{v.id}</Link> : <span className="font-mono text-[12.5px] text-fg">{v.id}</span>}
                      {v.status ? <StatusChip status={v.status} /> : <span className="text-[11.5px] text-faint">not in the ledger</span>}
                    </div>
                    {v.hook && <div className="truncate text-[12.5px] text-dim">{v.hook}</div>}
                  </div>
                </div>
                <div className="w-28 text-right tnum">
                  <div className="text-[13.5px] font-medium text-fg">{fmtBytes(v.bytes)}</div>
                  <div className="text-[11.5px] text-faint">{v.work ? `${fmtBytes(v.work)} work` : "no work files"}</div>
                </div>
                <div className="flex w-full flex-wrap justify-end gap-1 sm:w-auto">
                  <button className={btn} disabled={!v.work || v.status === "rendering"} onClick={() => onAction(v.id, "work")} title="Remove drafts, frame dumps, probe stills: the agent regenerates them">
                    Free work files
                  </button>
                  {v.posted && (
                    <button className={btn} onClick={() => onAction(v.id, "renders")} title="Remove the film renders; the ready package stays">
                      Remove renders
                    </button>
                  )}
                  <button className={`${btnGhost} text-warn hover:text-warn`} disabled={v.status === "rendering"} onClick={() => onAction(v.id, "all")} aria-label={`Delete files of ${v.id}`}>
                    Delete files…
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {rows.length > 12 && (
        <button className={`${btnGhost} w-fit`} onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show all ${rows.length}`}</button>
      )}
    </div>
  );
}

// Modal preview of a cleanup plan: grouped by tier, then a confirm. Typed confirmation for "delete a video's files".
function PlanDialog({ plan, onClose, onDone }: { plan: Plan | "loading" | { error: string } | null; onClose: () => void; onDone: (r: CleanResult) => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [openTier, setOpenTier] = useState<number | null>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (plan && !d.open) d.showModal();
    if (!plan && d.open) d.close();
    setTyped("");
    setErr(null);
    setOpenTier(null);
  }, [plan]);
  const p = plan && plan !== "loading" && !("error" in plan) ? plan : null;
  const destructive = !!p?.tiers.some((t) => t.tier === 4);
  const canApply = !!p && !p.blocked && p.bytes > 0 && (!destructive || typed === p.videoId) && !busy;
  const apply = async () => {
    if (!p) return;
    setBusy(true);
    setErr(null);
    try {
      onDone(await api<CleanResult>("/storage/apply", { method: "POST", json: { planId: p.id, confirm: destructive ? typed : undefined } }));
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const title = !p ? "Cleanup preview" : destructive ? `Delete the files of ${p.videoId}` : p.videoId ? `Free space: ${p.videoId}` : "Cleanup preview";
  return (
    <dialog
      ref={ref}
      onClose={onClose}
      onClick={(e) => e.target === ref.current && onClose()}
      aria-labelledby="plan-h"
      className="m-auto w-[min(40rem,calc(100vw-1.5rem))] rounded-2xl border border-line bg-panel p-0 text-fg shadow-2xl backdrop:bg-black/30"
    >
      <div className="grid max-h-[85vh] grid-rows-[auto_1fr_auto]">
        <header className="flex items-start gap-3 border-b border-line px-5 py-4">
          <div className="min-w-0 flex-1">
            <h2 id="plan-h" className="text-[16px] font-semibold">{title}</h2>
            <p className="mt-0.5 text-[12.5px] text-dim">
              {plan === "loading" ? "Working out what can go…" : p ? (p.bytes ? `${fmtBytes(p.bytes)} in ${p.files.toLocaleString()} files. Nothing is removed until you confirm.` : "Nothing to clean up right now.") : ""}
            </p>
          </div>
          <button className={btnGhost} onClick={onClose} aria-label="Close">✕</button>
        </header>
        <div className="overflow-y-auto px-5 py-4">
          {plan === "loading" && <div className="h-28 animate-pulse rounded-lg bg-raise" />}
          {plan && plan !== "loading" && "error" in plan && <p className="text-[13px] text-warn">{plan.error}</p>}
          {p?.blocked && <p className="mb-3 rounded-lg border border-hot/30 bg-hot/10 px-3 py-2 text-[13px] text-hot">{p.blocked}</p>}
          {p && !p.tiers.length && <p className="text-[13px] text-dim">Every file is either precious or still in use by a video that isn't finished.</p>}
          <ul className="grid gap-2">
            {p?.tiers.map((t) => (
              <li key={t.tier} className="rounded-lg border border-line">
                <button className="flex w-full items-center gap-3 px-3 py-2.5 text-left" aria-expanded={openTier === t.tier} onClick={() => setOpenTier(openTier === t.tier ? null : t.tier)}>
                  <span className={`grid size-6 shrink-0 place-items-center rounded-md text-[12px] font-semibold ${t.tier === 4 ? "bg-warn/15 text-warn" : "bg-raise text-dim"}`}>{t.tier === 4 ? "!" : t.tier}</span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-[13.5px] font-medium">{t.label}</span>
                    <span className="block text-[12px] text-faint tnum">{t.items.length} item{t.items.length === 1 ? "" : "s"} · {t.files.toLocaleString()} files</span>
                  </span>
                  <span className="text-[14px] font-semibold tnum">{fmtBytes(t.bytes)}</span>
                  <span className="text-dim" aria-hidden>{openTier === t.tier ? "▴" : "▾"}</span>
                </button>
                {openTier === t.tier && (
                  <ul className="max-h-60 overflow-y-auto border-t border-line px-3 py-2 font-mono text-[11.5px]">
                    {t.items.map((i) => (
                      <li key={i.rel} className="flex gap-3 py-0.5">
                        <span className="min-w-0 flex-1 truncate text-dim" title={i.rel}>{i.rel}{i.dir ? "/" : ""}</span>
                        <span className="shrink-0 text-faint tnum">{fmtBytes(i.bytes)}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            ))}
          </ul>
          {destructive && p && (
            <label className="mt-4 grid gap-1.5 text-[12.5px] text-dim">
              <span>This removes the film, its renders, the ready package, the voices and the script file. The video stays in the list. Type <b className="font-mono text-fg">{p.videoId}</b> to confirm.</span>
              <input className={`${field} font-mono`} value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" spellCheck={false} aria-label="Type the video id to confirm" />
            </label>
          )}
          {err && <p className="mt-3 text-[13px] text-warn" role="alert">{err}</p>}
        </div>
        <footer className="flex flex-wrap justify-end gap-2 border-t border-line px-5 py-3">
          <button className={btn} onClick={onClose}>Cancel</button>
          {p && p.bytes > 0 && (
            <button className={destructive ? btnDanger : btnPrimary} disabled={!canApply} onClick={apply}>
              {busy ? "Cleaning…" : destructive ? `Delete ${fmtBytes(p.bytes)}` : `Clean up ${fmtBytes(p.bytes)}`}
            </button>
          )}
        </footer>
      </div>
    </dialog>
  );
}

const CAPS = [0, 5, 10, 25, 50];
const btnDanger = "inline-flex items-center justify-center gap-1.5 rounded-lg bg-warn px-3 py-1.5 text-[13px] font-semibold text-white transition hover:brightness-95 disabled:pointer-events-none disabled:opacity-40";

function StorageSection({ s, st, save }: { s: Settings; st: SaveState; save: ReturnType<typeof useSettings>["save"] }) {
  const [r, setR] = useState<Report | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [plan, setPlan] = useState<Plan | "loading" | { error: string } | null>(null);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [custom, setCustom] = useState(!CAPS.includes(s.storage_cap_gb));
  const load = async (refresh = false) => {
    setRefreshing(true);
    try {
      setR(await api<Report>(`/storage${refresh ? "?refresh=1" : ""}`));
      setErr(null);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setRefreshing(false);
    }
  };
  useEffect(() => {
    load();
  }, [s.storage_cap_gb]);
  const preview = async (body: Record<string, unknown>) => {
    setPlan("loading");
    try {
      setPlan(await api<Plan>("/storage/plan", { method: "POST", json: body }));
    } catch (e) {
      setPlan({ error: (e as Error).message });
    }
  };
  const projects = useMemo(() => Object.fromEntries((r?.projects ?? []).map((p) => [p.id, p])), [r]);
  const pct = r?.capBytes ? Math.round((r.total / r.capBytes) * 100) : null;
  const work = r?.categories.find((c) => c.id === "work")?.bytes ?? 0;

  return (
    <Section
      id="storage"
      title="Storage"
      desc="What the studio keeps on disk: films, voices, renders and the files the agent makes along the way."
      aside={
        <button className={btnGhost} onClick={() => load(true)} disabled={refreshing} aria-label="Scan again">
          {refreshing ? "Scanning…" : r ? `Scanned ${ago(r.at)} ago · Rescan` : "Scanning…"}
        </button>
      }
    >
      {err && !r && <p className="text-[13px] text-warn">Couldn't read the disk: {err} <button className="underline" onClick={() => load(true)}>Try again</button></p>}
      {r?.over && (
        <div role="alert" className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-warn/30 bg-warn/10 px-3 py-2.5 text-[13px] text-warn">
          <span className="font-semibold">Over the cap.</span>
          <span className="text-fg">
            {fmtBytes(r.total)} used, cap {fmtBytes(r.capBytes!)}. {s.storage_auto_clean ? "Auto-clean runs every hour; what's left is files it never removes on its own." : "Auto-clean is off."}
          </span>
          <button className={`${btn} ml-auto`} onClick={() => preview({})}>Preview cleanup</button>
        </div>
      )}

      {/* headline + bar; fixed height while loading so nothing jumps */}
      <div className="grid min-h-[7.5rem] gap-4">
        {r ? (
          <>
            <div className="flex flex-wrap items-end gap-x-6 gap-y-2">
              <div>
                <div className="text-[34px] font-semibold leading-none tracking-tight text-fg tnum">{fmtBytes(r.total)}</div>
                <div className="mt-1.5 text-[12.5px] text-dim tnum">
                  {r.capBytes ? <>of {fmtBytes(r.capBytes)} cap · <span className={r.over ? "font-medium text-warn" : ""}>{pct}%</span></> : "No cap set"} · {r.files.toLocaleString()} files
                </div>
              </div>
              {work > 0 && (
                <div className="text-[12.5px] text-dim">
                  <span className="font-medium text-fg tnum">{fmtBytes(work)}</span> are work files you can free any time.
                </div>
              )}
              <button className={`${btnPrimary} ml-auto`} onClick={() => preview({})}>Preview cleanup</button>
            </div>
            <UsageBar r={r} />
          </>
        ) : (
          !err && <div className="h-28 animate-pulse rounded-lg bg-raise" />
        )}
      </div>

      {r && <CategoryTable r={r} />}
      {note && <p role="status" className={`rounded-lg px-3 py-2 text-[13px] ${note.ok ? "bg-go/10 text-go" : "bg-warn/10 text-warn"}`}>{note.text}</p>}
      {r && <ProjectBars r={r} />}
      {r && <VideoTable r={r} projects={projects} onAction={(videoId, action) => preview({ videoId, action })} />}

      <div className="grid gap-5 border-t border-line pt-5">
        <Row label="Space cap" hint="The hourly check compares the total with this." state={st.storage_cap_gb}>
          <span className={segWrap} role="group" aria-label="Space cap">
            {CAPS.map((g) => (
              <button
                key={g}
                className={seg(!custom && s.storage_cap_gb === g)}
                aria-pressed={!custom && s.storage_cap_gb === g}
                onClick={() => {
                  setCustom(false);
                  save("storage_cap_gb", { storage_cap_gb: g });
                }}
              >
                {g ? `${g} GB` : "Off"}
              </button>
            ))}
            <button className={seg(custom)} aria-pressed={custom} onClick={() => setCustom(true)}>Custom</button>
          </span>
          {custom && <NumberField label="Cap in GB" value={s.storage_cap_gb} min={0} max={100000} step={0.5} suffix="GB" onSave={(n) => save("storage_cap_gb", { storage_cap_gb: n })} />}
        </Row>
        <Row
          label="Auto-clean"
          hint={s.storage_cap_gb > 0 ? "When over the cap: work files first, then old voices, then renders of posted videos, until under it." : "Set a cap first. Without one, nothing is removed on its own."}
          state={st.storage_auto_clean}
        >
          <Toggle label="Auto-clean" on={s.storage_auto_clean} onChange={(v) => save("storage_auto_clean", { storage_auto_clean: v })} />
          <span className="text-[13px] text-dim">{s.storage_auto_clean ? "On" : "Off: you get one notification a day when over the cap"}</span>
        </Row>
        <Row label="Keep old voices" hint="Replaced recordings (inbox/voice/stale) older than this can go." state={st.storage_keep_stale_days}>
          <NumberField label="Days to keep old voices" value={s.storage_keep_stale_days} min={0} max={3650} suffix="days" onSave={(n) => save("storage_keep_stale_days", { storage_keep_stale_days: n })} />
        </Row>
        <Row label="Posted videos" hint="After this, their film renders go. The ready package stays." state={st.storage_posted_days}>
          <NumberField label="Days after posting" value={s.storage_posted_days} min={0} max={3650} suffix="days after posting" onSave={(n) => save("storage_posted_days", { storage_posted_days: n })} />
        </Row>
        <Row label="Ready packages too" hint="Also remove the ready folder of those posted videos. Off by default: it's your only copy of the final." state={st.storage_clean_ready}>
          <Toggle label="Also remove ready packages" on={s.storage_clean_ready} onChange={(v) => save("storage_clean_ready", { storage_clean_ready: v })} />
        </Row>
        <p className="rounded-lg bg-ink px-3 py-2.5 text-[12px] text-dim ring-1 ring-line">
          Never removed automatically: voices of unposted videos, film.html and assets, scripts, music, templates, the database, and anything of a video that isn't finished. Nothing runs while the agent or a render is working.
        </p>
      </div>

      <div className="grid gap-2 border-t border-line pt-5">
        <h3 className="text-[13px] font-semibold text-fg">Cleanup history</h3>
        {r?.lastCheck && <p className="text-[12px] text-faint">Last hourly check {ago(r.lastCheck.at)} ago: {r.lastCheck.result}</p>}
        {r && !r.history.length && <p className="text-[13px] text-faint">Nothing cleaned yet.</p>}
        <ul className="grid gap-1">
          {r?.history.map((h, i) => (
            <li key={i} className="flex flex-wrap items-baseline gap-x-3 text-[12.5px]">
              <span className="w-36 shrink-0 text-faint tnum">{new Date(h.at).toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}</span>
              <span className="font-medium text-fg tnum">{fmtBytes(h.bytes)}</span>
              <span className="text-dim">
                {h.trigger === "auto" ? "auto-clean" : "by hand"} · {h.videoId ? `${h.videoId} (${h.scope.replace("video:", "")})` : `tiers ${h.tiers.join(", ")}`} · {h.files.toLocaleString()} files
              </span>
              {h.errors.length > 0 && <span className="text-warn" title={h.errors.join("\n")}>{h.errors.length} error{h.errors.length > 1 ? "s" : ""}</span>}
            </li>
          ))}
        </ul>
      </div>

      <PlanDialog
        plan={plan}
        onClose={() => setPlan(null)}
        onDone={(res) => {
          setPlan(null);
          setNote({ ok: res.ok, text: `Freed ${fmtBytes(res.bytes)} (${res.files.toLocaleString()} files).${res.errors.length ? ` ${res.errors.length} problem${res.errors.length > 1 ? "s" : ""}: ${res.errors[0]}` : ""}` });
          load(true);
        }}
      />
    </Section>
  );
}

// ---- other sections ----

function AgentSection({ s, st, save, reload }: { s: Settings; st: SaveState; save: ReturnType<typeof useSettings>["save"]; reload: () => void }) {
  const provider = s.agent_provider ?? 0;
  const via = (json: Record<string, unknown>) => () => api("/video/settings", { method: "POST", json });
  return (
    <Section id="agent" title="Agent" desc="The Claude run that writes scripts, builds films and renders.">
      <ProviderBlock active={provider} state={st.agent_provider} onPick={(id) => save("agent_provider", { agent_provider: id })} onChanged={reload} />
      <Row
        label="Model"
        hint={
          <>
            Each run does one job. Auto picks the model per job below. Opus makes far better films and costs about 5× more; Sonnet is fine for the rest.
            {provider !== 0 && <span className="mt-1 block text-dim">With a provider, opus and sonnet pick its mapped models.</span>}
          </>
        }
        state={st.video_model}
      >
        <span className={segWrap} role="group" aria-label="Agent model">
          {(["auto", "opus", "sonnet"] as const).map((m) => (
            <button key={m} className={`${seg(s.video_model === m)} capitalize`} aria-pressed={s.video_model === m} onClick={() => save("video_model", { video_model: m })}>{m === "auto" ? "Auto (per job)" : `${m} for all`}</button>
          ))}
        </span>
      </Row>
      {s.video_model === "auto" && (
        <div className="grid gap-3 sm:pl-[16.5rem]">
          {JOB_KINDS.map((k) => (
            <div key={k.id} className="flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="flex items-baseline gap-2 text-[13px] text-fg">{k.label}<Saved state={st[`model_${k.id}`]} /></div>
                <div className="text-[12px] text-faint">{k.hint}</div>
              </div>
              <span className={segWrap} role="group" aria-label={`Model for ${k.label}`}>
                {(["opus", "sonnet"] as const).map((m) => (
                  <button key={m} className={`${seg(s.video_models[k.id] === m)} capitalize`} aria-pressed={s.video_models[k.id] === m} onClick={() => save(`model_${k.id}`, { video_models: { ...s.video_models, [k.id]: m } })}>{m}</button>
                ))}
              </span>
            </div>
          ))}
        </div>
      )}
      <Row label="Check for work every" hint="A check is free. Claude only runs when there is work." state={st.video_every_min}>
        <span className={segWrap} role="group" aria-label="Check interval">
          {[5, 15, 30, 60].map((m) => (
            <button key={m} className={seg(s.video_every_min === m)} aria-pressed={s.video_every_min === m} onClick={() => save("video_every_min", { video_every_min: m }, via({ everyMin: m }))}>{m}m</button>
          ))}
        </span>
      </Row>
      <RenderWorkers value={s.render_workers ?? 0} state={st.render_workers} onSave={(n) => save("render_workers", { render_workers: n })} />
      <Row label="Daily quota" hint="On: each project also makes its per-day quota. Off: the agent still makes what you ask for." state={st.video_enabled}>
        <Toggle label="Daily quota" on={s.video_enabled} onChange={(v) => save("video_enabled", { video_enabled: v }, via({ enabled: v }))} />
        <span className="text-[13px] text-dim">{s.video_enabled ? "On" : "Off"}{s.paused ? " · scheduler paused" : ""}</span>
      </Row>
    </Section>
  );
}

// Chromium capture workers per render. Auto = physical cores / 2 (each Chromium screenshot keeps ~2 cores busy).
function RenderWorkers({ value, state, onSave }: { value: number; state: SaveState[string]; onSave: (n: number) => void }) {
  const [info, setInfo] = useState<{ physicalCores: number; logicalCores: number; auto: number } | null>(null);
  useEffect(() => {
    api<{ physicalCores: number; logicalCores: number; auto: number }>("/video/render-info").then(setInfo).catch(() => {});
  }, []);
  const opts = [0, 2, 4, 6, 8, 12, 16];
  return (
    <Row
      label="Render workers"
      hint={info ? `Parallel Chromiums per render. This machine: ${info.physicalCores} cores (${info.logicalCores} threads), Auto uses ${info.auto}. More than cores ÷ 2 rarely helps.` : "Parallel Chromiums per render. Auto = CPU cores ÷ 2."}
      state={state}
    >
      <span className={segWrap} role="group" aria-label="Render workers">
        {opts.map((n) => (
          <button key={n} className={seg(value === n)} aria-pressed={value === n} onClick={() => onSave(n)}>
            {n === 0 ? `Auto${info ? ` (${info.auto})` : ""}` : n}
          </button>
        ))}
      </span>
    </Row>
  );
}

function TextField({ value, label, placeholder, onSave, type = "text", mono }: { value: string; label: string; placeholder?: string; onSave: (v: string) => void; type?: string; mono?: boolean }) {
  const [v, setV] = useState(value);
  useEffect(() => setV(value), [value]);
  return (
    <input
      aria-label={label}
      type={type}
      className={`${field} w-full max-w-sm ${mono ? "font-mono" : ""}`}
      value={v}
      placeholder={placeholder}
      onChange={(e) => setV(e.target.value)}
      onBlur={() => v.trim() !== value && onSave(v.trim())}
      onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
    />
  );
}

function NotifySection({ s, st, save }: { s: Settings; st: SaveState; save: ReturnType<typeof useSettings>["save"] }) {
  const [test, setTest] = useState<{ ok: boolean; text: string } | "busy" | null>(null);
  const send = async () => {
    setTest("busy");
    try {
      await api("/notify/test", { method: "POST" });
      setTest({ ok: true, text: "Sent. Check your phone." });
    } catch (e) {
      setTest({ ok: false, text: (e as Error).message });
    }
  };
  return (
    <Section id="notifications" title="Notifications" desc="Push messages through ntfy: voices to record, videos ready to post, problems.">
      <Row label="Send notifications" state={st.notify_enabled}>
        <Toggle label="Send notifications" on={s.notify_enabled} onChange={(v) => save("notify_enabled", { notify_enabled: v })} />
        <span className="text-[13px] text-dim">{s.notify_enabled ? "On" : "Off"}</span>
      </Row>
      <Row label="Topic" hint={<>Subscribe to this topic in the ntfy app (iOS / Android) to get the pushes. Anyone with the name can read them: keep it random.</>} state={st.ntfy_topic}>
        <TextField label="ntfy topic" mono value={s.ntfy_topic} onSave={(v) => save("ntfy_topic", { ntfy_topic: v })} />
        {s.ntfy_topic && <CopyButton text={s.ntfy_topic} label="Copy" />}
      </Row>
      <Row label="Server" hint="ntfy.sh, or your own ntfy server." state={st.ntfy_server}>
        <TextField label="ntfy server" type="url" value={s.ntfy_server} placeholder="https://ntfy.sh" onSave={(v) => save("ntfy_server", { ntfy_server: v })} />
      </Row>
      <Row label="App URL for links" hint={<>Where a tapped notification opens. Empty = <span className="font-mono">{s.app_url_effective}</span></>} state={st.app_url}>
        <TextField label="App URL" type="url" value={s.app_url} placeholder={s.app_url_effective} onSave={(v) => save("app_url", { app_url: v })} />
      </Row>
      <div className="flex flex-wrap items-center gap-3">
        <button className={btn} onClick={send} disabled={test === "busy" || !s.notify_enabled || !s.ntfy_topic}>{test === "busy" ? "Sending…" : "Send a test"}</button>
        {test && test !== "busy" && <span role="status" className={`text-[13px] ${test.ok ? "text-go" : "text-warn"}`}>{test.text}</span>}
        {!s.notify_enabled && <span className="text-[12.5px] text-faint">Turn notifications on to test.</span>}
      </div>
    </Section>
  );
}

function DefaultsSection({ s, st, save }: { s: Settings; st: SaveState; save: ReturnType<typeof useSettings>["save"] }) {
  const langs = useLanguages();
  const toggle = (code: string) => {
    const next = s.video_langs.includes(code) ? s.video_langs.filter((l) => l !== code) : [...s.video_langs, code];
    if (!next.length) return;
    save("video_langs", { video_langs: langs.map((l) => l.code).filter((c) => next.includes(c)) }, () => api("/video/settings", { method: "POST", json: { langs: next } }));
  };
  return (
    <Section id="defaults" title="Defaults" desc="Used when a project doesn't set its own. Each video keeps the list it was made with.">
      <Row label="Languages for new videos" hint="At least one." state={st.video_langs}>
        <span className="flex flex-wrap gap-1.5" role="group" aria-label="Languages for new videos">
          {langs.map((l) => {
            const on = s.video_langs.includes(l.code);
            return (
              <button
                key={l.code}
                aria-pressed={on}
                disabled={on && s.video_langs.length === 1}
                onClick={() => toggle(l.code)}
                className={`rounded-lg border px-3 py-1.5 text-[13px] font-medium transition-colors ${on ? "border-fg bg-fg text-white" : "border-line text-dim hover:text-fg"} disabled:cursor-not-allowed`}
              >
                {l.name}
              </button>
            );
          })}
        </span>
      </Row>
    </Section>
  );
}

function VoicesSection() {
  const eleven = useEleven();
  return (
    <Section id="voices" title="Voices" desc="Voices are recorded per language, by hand or with ElevenLabs.">
      <div className="flex flex-wrap items-center gap-3 text-[13px]">
        {!eleven ? (
          <span className="h-5 w-48 animate-pulse rounded bg-raise" />
        ) : eleven.configured ? (
          <span className="flex items-center gap-2"><span className="size-2 rounded-full bg-go" aria-hidden /><span className="font-medium text-fg">ElevenLabs connected</span><span className="text-dim">· model {eleven.model}{eleven.quota ? ` · ${eleven.quota.used.toLocaleString()} / ${eleven.quota.limit.toLocaleString()} characters this period` : ""}</span></span>
        ) : (
          <span className="flex items-center gap-2"><span className="size-2 rounded-full bg-faint" aria-hidden /><span className="font-medium text-fg">ElevenLabs not connected</span><span className="text-dim">· add ELEVENLABS_API_KEY to .env and restart to generate voices from the studio.</span></span>
        )}
        <Link href="/video/languages" className="ml-auto text-info hover:underline">Languages and voices →</Link>
      </div>
    </Section>
  );
}

const NAV = [
  ["storage", "Storage"],
  ["agent", "Agent"],
  ["notifications", "Notifications"],
  ["defaults", "Defaults"],
  ["voices", "Voices"],
] as const;

export default function VideoSettings() {
  const { s, err, st, save, reload } = useSettings();
  return (
    <div className="grid gap-5 pb-24">
      <header className="grid gap-3">
        <div>
          <h1 className="text-[26px] font-semibold leading-tight text-fg">Settings</h1>
          <p className="mt-0.5 text-[13.5px] text-dim">Storage, the agent, notifications and defaults for the whole studio. Changes save as you make them.</p>
        </div>
        <nav aria-label="Settings sections" className="no-scrollbar -mx-1 flex gap-1 overflow-x-auto">
          {NAV.map(([id, l]) => (
            <a key={id} href={`#${id}`} onClick={(e) => { e.preventDefault(); document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" }); }} className="shrink-0 rounded-md px-2.5 py-1 text-[13px] text-dim hover:bg-raise hover:text-fg">{l}</a>
          ))}
        </nav>
      </header>
      {err && !s && (
        <p className="rounded-lg border border-warn/30 bg-warn/10 px-3 py-2 text-[13px] text-warn">Couldn't load the settings: {err} <button className="underline" onClick={reload}>Try again</button></p>
      )}
      {!s && !err && [0, 1, 2].map((i) => <div key={i} className={`${card} h-48 animate-pulse`} />)}
      {s && (
        <>
          <StorageSection s={s} st={st} save={save} />
          <AgentSection s={s} st={st} save={save} reload={reload} />
          <NotifySection s={s} st={st} save={save} />
          <DefaultsSection s={s} st={st} save={save} />
          <VoicesSection />
        </>
      )}
    </div>
  );
}
