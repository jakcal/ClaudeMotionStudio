import { useEffect, useMemo, useState } from "react";
import { Link } from "wouter";
import { ago, api, usePoll, usd } from "../api";
import { aspectRatio, btn, btnPrimary, LABEL, ModeDot, PILLAR, ProjectDot, StatusChip, Thumb, uploadVoice, voiceName, type Brief, type Idea, type Lang, type ProjectSummary, type Video } from "../video/shared";
import { Composer, Inbox } from "../video/Prompt";

type VideoData = {
  enabled: boolean;
  everyMin: number;
  model: "auto" | "sonnet" | "opus";
  langs: Lang[];
  paused: boolean;
  bootstrapped: string | null;
  running: boolean;
  runStartedAt: number | null;
  lastCheckAt: number | null;
  nextCheckAt: number | null;
  lastCheck: string | null;
  lastRun: { at: number; ok: boolean; costUsd: number | null; durationMs: number | null; error: string | null; result: string } | null;
  lock: { held: false } | { held: true; info: string; since: number; stale: boolean };
  stats: { today: string; made: number; quota: number; waitingVoice: number; rendering: number; ready: number; failed: number };
  log: string[];
  paths: { inbox: string; scripts: string; ready: string };
  videos: Video[];
  projects: ProjectSummary[];
  briefs: Brief[];
  ideas: Idea[];
};

const TABS = [
  { key: "all", label: "All", match: (v: Video) => v.status !== "archived" },
  { key: "voice", label: "Needs voice", match: (v: Video) => v.status === "waiting_voice" },
  { key: "rendering", label: "Rendering", match: (v: Video) => v.status === "rendering" },
  { key: "ready", label: "Ready to post", match: (v: Video) => v.status === "ready_to_post" },
  { key: "posted", label: "Posted", match: (v: Video) => v.status === "posted" },
  { key: "failed", label: "Failed", match: (v: Video) => v.status === "failed" },
  { key: "archived", label: "Archived", match: (v: Video) => v.status === "archived" },
] as const;
type Tab = (typeof TABS)[number]["key"];

const shortId = (id: string) => `#${id.split("-").pop()}`;
export const dayLabel = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });

// Optimistic: flips at once, rolls back if the save fails. Knob position comes from flex, not offsets.
function Switch({ on, onChange, disabled, label }: { on: boolean; onChange: (v: boolean) => Promise<unknown>; disabled?: boolean; label: string }) {
  const [local, setLocal] = useState(on);
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    if (!saving) setLocal(on);
  }, [on, saving]);
  const flip = async () => {
    const next = !local;
    setLocal(next);
    setSaving(true);
    try {
      await onChange(next);
    } catch {
      setLocal(!next);
    } finally {
      setSaving(false);
    }
  };
  return (
    <button
      type="button"
      role="switch"
      aria-checked={local}
      aria-label={label}
      disabled={disabled || saving}
      onClick={flip}
      className={`flex h-7 w-12 shrink-0 items-center rounded-full p-0.5 transition-colors duration-200 disabled:cursor-wait ${local ? "justify-end bg-go" : "justify-start bg-line"}`}
    >
      <span className="block size-6 rounded-full bg-white shadow-md" />
    </button>
  );
}

function AgentCard({ d, act, busy, reload }: { d: VideoData; act: (fn: () => Promise<unknown>, ok?: string) => void; busy: boolean; reload: () => void }) {
  const noQuota = !d.projects.some((p) => p.enabled && p.perDay > 0); // switch on but nothing to make
  const state = d.running
    ? { dot: "bg-info animate-pulse", text: `Working · ${ago(d.runStartedAt)}` }
    : d.paused
      ? { dot: "bg-hot", text: "Scheduler paused" }
      : d.enabled && noQuota
        ? { dot: "bg-faint", text: "On, but no project has a daily quota: set one in project settings" }
      : d.enabled
        ? { dot: "bg-go", text: d.nextCheckAt ? `On · next check in ${Math.max(1, Math.round((d.nextCheckAt - Date.now()) / 60000))}m` : "On · checking soon" }
        : { dot: "bg-faint", text: "Quota off · still makes what you ask for" };
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-line bg-panel/70 px-4 py-3">
      <Switch
        on={d.enabled}
        label="Auto agent"
        disabled={busy}
        onChange={(v) => api("/video/settings", { method: "POST", json: { enabled: v } }).finally(reload)}
      />
      <div className="min-w-0">
        <div className="text-[13.5px] font-medium text-fg">Daily quota{noQuota ? " (no project has one)" : ""}</div>
        <div className="flex items-center gap-1.5 text-[12.5px] text-dim">
          <span className={`size-1.5 rounded-full ${state.dot}`} />
          {state.text}
        </div>
      </div>
      <button className={`${btnPrimary} ml-auto`} disabled={busy || d.running} onClick={() => act(() => api("/video/run", { method: "POST" }), "Agent started")}>
        {d.running ? "Running…" : "Run now"}
      </button>
    </div>
  );
}

function Card({ v, project }: { v: Video; project?: ProjectSummary }) {
  const lang = v.langs[0]!;
  const voices = v.langs.filter((l) => v.voices[l]).length;
  return (
    <Link href={`/video/${v.id}`} className="group grid min-w-0 grid-cols-1 content-start gap-2.5 rounded-2xl p-1.5 transition-colors hover:bg-panel focus-visible:bg-panel">
      <div className="relative overflow-hidden rounded-xl bg-raise ring-1 ring-line transition group-hover:ring-dim" style={{ aspectRatio: aspectRatio(v.aspect) }}>
        {v.films[lang] ? <Thumb id={v.id} lang={lang} aspect={v.aspect} hook={v.hooks?.[lang] || v.hook_en} v={v.updated_at} /> : <div className="absolute inset-0 grid place-items-center px-4 text-center text-[12px] text-faint">Film not built yet</div>}
        <div className="absolute inset-x-0 top-0 flex items-start justify-between p-2">
          <StatusChip status={v.status} className="bg-white/90 backdrop-blur" />
          <ModeDot mode={v.mode} className="size-3" />
        </div>
        <div className="absolute inset-x-0 bottom-0 flex items-center gap-1 bg-gradient-to-t from-black/80 to-transparent p-2 pt-8">
          {v.langs.map((l) => (
            <span key={l} className={`rounded-md px-1.5 py-0.5 text-[10.5px] font-semibold ${v.voices[l] ? "bg-go text-white" : "bg-white/15 text-white/70"}`}>
              {LABEL[l]}
            </span>
          ))}
          {v.status === "waiting_voice" && <span className="ml-auto text-[11px] text-white/80 tnum">{voices}/{v.langs.length}</span>}
        </div>
      </div>
      <div className="grid min-w-0 grid-cols-1 gap-0.5 px-1">
        <div className="line-clamp-2 text-[13.5px] font-medium leading-snug text-fg">{v.hook_en}</div>
        <div className="flex items-center gap-1.5 text-[12px] text-faint">
          {project && <><ProjectDot accent={project.accent} className="size-2" /><span className="truncate">{project.name}</span>·</>}
          <span className="font-mono">{shortId(v.id)}</span>·<span className="truncate">{PILLAR[v.pillar] ?? `P${v.pillar}`}</span>
        </div>
        {v.fail_reason && <div className="line-clamp-2 text-[12px] text-warn">{v.fail_reason}</div>}
      </div>
    </Link>
  );
}

export default function VideoPage({ projectId }: { projectId: string | null }) {
  const { data, error, reload } = usePoll<VideoData>("/video", 10000);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [tab, setTab] = useState<Tab | null>(null);
  const [drag, setDrag] = useState(false);
  const [showAgent, setShowAgent] = useState(false);

  const act = async (fn: () => Promise<unknown>, ok?: string) => {
    setBusy(true);
    try {
      await fn();
      if (ok) setMsg({ ok: true, text: ok });
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message });
    } finally {
      setBusy(false);
      reload();
    }
  };

  useEffect(() => {
    if (!msg) return;
    const t = setTimeout(() => setMsg(null), 6000);
    return () => clearTimeout(t);
  }, [msg]);

  // Drop any number of {id}_{lang}.mp3 files anywhere on the page: each goes to its video.
  const dropFiles = async (files: FileList) => {
    const list = [...files];
    const bad = list.filter((f) => !voiceName(f.name)).map((f) => f.name);
    let ok = 0;
    const errs: string[] = [];
    const started: string[] = [];
    setBusy(true);
    for (const f of list) {
      const n = voiceName(f.name);
      if (!n) continue;
      try {
        const r = await uploadVoice(n.id, n.lang, f);
        if (r.run?.started) started.push(n.id);
        ok++;
      } catch (e) {
        errs.push(`${f.name}: ${(e as Error).message}`);
      }
    }
    setBusy(false);
    reload();
    const parts = [ok ? `${ok} voice file${ok > 1 ? "s" : ""} saved` : "", started.length ? `rendering started for ${started.join(", ")}` : "", bad.length ? `skipped ${bad.join(", ")} (name must be md-YYYYMMDD-NN_en|fr|dar.mp3)` : "", ...errs];
    setMsg({ ok: !bad.length && !errs.length, text: parts.filter(Boolean).join(" · ") });
  };

  const projects = data?.projects ?? [];
  const pid = projectId && projects.some((p) => p.id === projectId) ? projectId : null;
  const videos = (data?.videos ?? []).filter((v) => !pid || v.project_id === pid);
  const cur = pid ? projects.find((p) => p.id === pid) ?? null : null;
  const counts = useMemo(() => Object.fromEntries(TABS.map((t) => [t.key, videos.filter(t.match).length])) as Record<Tab, number>, [videos]);
  const current: Tab = tab ?? (counts.ready ? "ready" : counts.voice ? "voice" : "all");
  const template = useMemo(() => videos.filter((v) => v.status === "waiting_voice" && !v.directed), [videos]);
  const byDay = useMemo(() => {
    const m = new Map<string, Video[]>();
    for (const v of videos.filter(TABS.find((t) => t.key === current)!.match)) m.set(v.day, [...(m.get(v.day) ?? []), v]);
    return [...m];
  }, [videos, current]);

  if (!data) return <div className="py-10 text-faint">{error ?? "Loading…"}</div>;
  const d = data;
  const st = d.stats;
  const lr = d.lastRun;

  return (
    <div
      className="relative grid gap-6 pb-12"
      onDragOver={(e) => {
        if (![...e.dataTransfer.types].includes("Files")) return;
        e.preventDefault();
        setDrag(true);
      }}
      onDrop={(e) => {
        e.preventDefault();
        setDrag(false);
        if (e.dataTransfer.files.length) dropFiles(e.dataTransfer.files);
      }}
    >
      {drag && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-ink/85 backdrop-blur-sm" onDragLeave={() => setDrag(false)}>
          <div className="pointer-events-none rounded-2xl border-2 border-dashed border-info px-10 py-8 text-center">
            <div className="text-[18px] font-semibold text-fg">Drop voice files</div>
            <div className="mt-1 text-[13px] text-dim">Named {"<video id>_<lang>.mp3"}, each goes to its video</div>
          </div>
        </div>
      )}

      <header className="flex flex-wrap items-end gap-4">
        <div className="mr-auto min-w-0">
          {cur ? (
            <>
              <div className="flex items-center gap-2.5">
                <ProjectDot accent={cur.accent} className="size-3" />
                <h1 className="truncate text-[26px] font-semibold leading-tight text-fg">{cur.name}</h1>
                {!cur.enabled && <span className="rounded-md bg-raise px-1.5 py-0.5 text-[11.5px] font-medium text-dim">Paused</span>}
              </div>
              <p className="mt-0.5 flex flex-wrap items-center gap-x-3 text-[13.5px] text-dim">
                <span>{cur.perDay ? `${cur.made}/${cur.perDay} made today` : "Makes videos on request"}</span>
                <Link href={`/video/projects/${cur.id}`} className="text-info hover:underline">Project settings</Link>
              </p>
            </>
          ) : (
            <>
              <h1 className="text-[26px] font-semibold leading-tight text-fg">All videos</h1>
              <p className="mt-0.5 text-[13.5px] text-dim">Short-form videos for your projects: script, voice, render, post.</p>
            </>
          )}
        </div>
        <AgentCard d={d} act={act} busy={busy} reload={reload} />
      </header>

      <div className="grid gap-3">
        <Composer projects={projects} current={pid} onSent={(m) => { setMsg(m); reload(); }} />
        {msg && <div className={`rounded-lg border px-3 py-2 text-[13px] ${msg.ok ? "border-go/30 bg-go/10 text-go" : "border-warn/30 bg-warn/10 text-warn"}`}>{msg.text}</div>}
        <Inbox
          ideas={d.ideas.filter((i) => !pid || i.projectId === pid)}
          briefs={d.briefs.filter((b) => !pid || b.projectId === pid)}
          projects={projects}
          running={d.running}
          onMsg={setMsg}
          reload={reload}
          showProject={!pid}
        />
      </div>

      <section className="grid gap-4 rounded-2xl border border-line bg-panel/40 p-4 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center sm:gap-8">
        <div className="grid gap-2">
          <div className="flex items-baseline justify-between gap-3 text-[13px]">
            <span className="text-dim">Today, {dayLabel(st.today)}</span>
            <span className="tnum text-fg"><b className="text-[15px]">{st.made}</b><span className="text-faint">{st.quota ? ` / ${st.quota} made` : " made"}</span></span>
          </div>
          {st.quota > 0 ? (
            <div className="h-2 overflow-hidden rounded-full bg-raise">
              <div className="h-full rounded-full bg-gradient-to-r from-info to-go transition-[width] duration-700" style={{ width: `${Math.min(100, (st.made / st.quota) * 100)}%` }} />
            </div>
          ) : (
            <span className="text-[12px] text-faint">No daily quota: videos are made on request.</span>
          )}
        </div>
        <div className="flex gap-6 text-[12.5px] tnum">
          {([
            ["Need voice", st.waitingVoice, "text-hot"],
            ["Rendering", st.rendering, "text-info"],
            ["Ready", st.ready, "text-go"],
            ["Failed", st.failed, "text-warn"],
          ] as const).map(([l, n, tone]) => (
            <div key={l} className="grid">
              <span className={`text-[20px] font-semibold leading-tight ${n ? tone : "text-faint"}`}>{n}</span>
              <span className="text-faint">{l}</span>
            </div>
          ))}
        </div>
      </section>



      <section className="grid gap-4">
        <div className="flex flex-wrap items-center gap-1 border-b border-line">
          {TABS.filter((t) => t.key === "all" || counts[t.key] || t.key === current).map((t) => (
            <button
              key={t.key}
              onClick={() => setTab(t.key)}
              className={`-mb-px flex items-center gap-1.5 border-b-2 px-3 py-2 text-[13.5px] transition-colors ${current === t.key ? "border-info font-medium text-fg" : "border-transparent text-dim hover:text-fg"}`}
            >
              {t.label}
              <span className={`rounded-full px-1.5 text-[11px] tnum ${current === t.key ? "bg-info/20 text-info" : "bg-raise text-faint"}`}>{counts[t.key]}</span>
            </button>
          ))}
          <span className="ml-auto hidden pb-2 text-[12px] text-faint md:block">Drop voice mp3s anywhere on this page</span>
        </div>

        {current === "voice" && template.length > 0 && (
          <div className="flex flex-wrap items-center gap-3 rounded-xl border border-line bg-panel/60 px-4 py-2.5 text-[13px] text-dim">
            <span className="mr-auto">{template.length} {template.length === 1 ? "video was" : "videos were"} built from the old template, with no direction. Archive them instead of recording voices.</span>
            <button
              className={btn}
              disabled={busy}
              onClick={() => confirm(`Archive ${template.length} template videos? They leave the voice queue; Unarchive on a video brings it back.`) &&
                act(() => api("/video/archive", { method: "POST", json: { ids: template.map((v) => v.id) } }), `Archived ${template.length}`)}
            >
              Archive {template.length}
            </button>
          </div>
        )}

        {!byDay.length ? (
          <div className="grid place-items-center rounded-2xl border border-dashed border-line py-16 text-center">
            <div className="text-[15px] font-medium text-fg">{videos.length ? "Nothing here" : "No videos yet"}</div>
            <div className="mt-1 text-[13px] text-dim">{videos.length ? "Pick another tab." : "Press Run now and the agent writes today's videos."}</div>
          </div>
        ) : (
          byDay.map(([day, list]) => (
            <div key={day} className="grid gap-2">
              <h2 className="px-1.5 text-[12px] font-medium uppercase tracking-wider text-faint">{dayLabel(day)} · {list.length}</h2>
              <div className="grid grid-cols-2 gap-1 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5">
                {list.map((v) => <Card key={v.id} v={v} project={pid ? undefined : projects.find((p) => p.id === v.project_id)} />)}
              </div>
            </div>
          ))
        )}
      </section>

      <section className="rounded-2xl border border-line">
        <button onClick={() => setShowAgent(!showAgent)} className="flex w-full items-center gap-3 px-4 py-3 text-left">
          <span className="shrink-0 text-[13.5px] font-medium text-fg">Agent settings and activity</span>
          <span className="truncate text-[12.5px] text-faint">
            {lr ? `last run ${ago(lr.at)} ago · ${usd(lr.costUsd)} · ${lr.ok ? "ok" : lr.durationMs == null ? "running" : "failed"}` : "never run"}
          </span>
          <span className="ml-auto text-dim">{showAgent ? "▴" : "▾"}</span>
        </button>
        {showAgent && (
          <div className="grid gap-5 border-t border-line p-4">
            <div className="grid gap-5 sm:grid-cols-2">
              <div className="grid content-start gap-2 text-[12.5px] text-dim">
                <div>Languages, quota and brief are per project.</div>
                <Link href={pid ? `/video/projects/${pid}` : "/video/projects/new"} className="w-fit text-info hover:underline">{pid ? "Open project settings" : "Add a project"}</Link>
              </div>
              <div className="grid content-start gap-2">
                <div className="text-[12.5px] text-dim">Agent model</div>
                <div className="flex gap-1.5">
                  {(["auto", "opus", "sonnet"] as const).map((m) => (
                    <button
                      key={m}
                      disabled={busy}
                      onClick={() => act(() => api("/settings", { method: "PUT", json: { video_model: m } }))}
                      className={`rounded-lg border px-3 py-1.5 text-[13px] font-medium capitalize ${d.model === m ? "border-info/50 bg-info/15 text-fg" : "border-line text-faint hover:text-fg"}`}
                    >
                      {m}
                    </button>
                  ))}
                </div>
                <div className="text-[12px] text-faint">Auto: Opus for films, Sonnet for setups, brainstorms, copy edits and renders (change it per job in <Link href="/video/settings" className="text-info hover:underline">Settings</Link>). Opus costs about 5× more per run.</div>
              </div>
              <div className="grid content-start gap-2">
                <div className="text-[12.5px] text-dim">Check for work every</div>
                <div className="flex gap-1.5">
                  {[5, 15, 30, 60].map((m) => (
                    <button
                      key={m}
                      disabled={busy}
                      onClick={() => act(() => api("/video/settings", { method: "POST", json: { everyMin: m } }))}
                      className={`rounded-lg border px-3 py-1.5 text-[13px] font-medium tnum ${d.everyMin === m ? "border-info/50 bg-info/15 text-fg" : "border-line text-faint hover:text-fg"}`}
                    >
                      {m}m
                    </button>
                  ))}
                </div>
                <div className="text-[12px] text-faint">A check is free. Claude only runs when there is work.</div>
              </div>
            </div>
            <dl className="grid gap-x-6 gap-y-1.5 text-[12.5px] sm:grid-cols-[auto_1fr]">
              <dt className="text-faint">Last run</dt>
              <dd className="text-dim">
                {lr ? (
                  <>
                    {new Date(lr.at).toLocaleString()} · {usd(lr.costUsd)} · {lr.durationMs != null ? `${Math.max(1, Math.round(lr.durationMs / 60000))}m` : "running"} · <span className={lr.ok ? "text-go" : "text-warn"}>{lr.result}</span>
                  </>
                ) : (
                  "never"
                )}
              </dd>
              <dt className="text-faint">Last check</dt>
              <dd className="text-dim">{d.lastCheckAt ? `${ago(d.lastCheckAt)} ago · ${d.lastCheck}` : "none since restart"}</dd>
              <dt className="text-faint">Lock</dt>
              <dd className="text-dim">{d.lock.held ? `held ${ago(d.lock.since)}${d.lock.stale ? " (stale)" : ""}` : "free"}</dd>
              <dt className="text-faint">Voice inbox</dt>
              <dd className="select-all break-all text-dim">{d.paths.inbox}</dd>
              <dt className="text-faint">Setup</dt>
              <dd className="text-dim">{d.bootstrapped ? d.bootstrapped : "not set up"}</dd>
            </dl>
            <pre className="max-h-64 overflow-auto rounded-xl bg-ink p-3 text-[12px] leading-5 text-dim ring-1 ring-line">{d.log.length ? d.log.join("\n") : "No daily log yet."}</pre>
          </div>
        )}
      </section>
    </div>
  );
}
