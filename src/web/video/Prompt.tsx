import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Link } from "wouter";
import { ago, api } from "../api";
import { EffectPicker } from "./library";
import { AspectPicker, useLanguages, btn, btnPrimary, formatLabel, FormatPicker, type Aspect, LABEL, PILLAR, ProjectDot, type Brief, type Idea, type Lang, type Length, type Pace, type ProjectSummary } from "./shared";

type Kind = "make" | "brainstorm";
type Msg = (m: { ok: boolean; text: string }) => void;

// Generic starters, filled with the selected project's name.
const EXAMPLES: Record<Kind, (name: string) => string[]> = {
  make: (n) => [`A 20 s demo of ${n}'s best feature, start to finish`, `Before/after: a customer's day without ${n}, then with it`],
  brainstorm: (n) => [`Ideas that show ${n} solving one everyday problem`, `Videos about what ${n} shipped this month`],
};

const keep = (e: React.MouseEvent) => e.preventDefault(); // footer clicks keep the textarea focused

function Stepper({ value, max, onChange }: { value: number; max: number; onChange: (n: number) => void }) {
  return (
    <span className="inline-flex h-7 items-center rounded-md border border-line bg-panel text-[12.5px]">
      <button onMouseDown={keep} className="px-1.5 text-dim hover:text-fg disabled:opacity-30" disabled={value <= 1} onClick={() => onChange(value - 1)} aria-label="Fewer">−</button>
      <span className="w-5 text-center text-fg tnum">{value}</span>
      <button onMouseDown={keep} className="px-1.5 text-dim hover:text-fg disabled:opacity-30" disabled={value >= max} onClick={() => onChange(value + 1)} aria-label="More">+</button>
    </span>
  );
}

// One bar, two outcomes: "Make" = the agent makes exactly this now; "Ideas" = it proposes ideas to pick from.
// Collapsed it is a single line; focus or text opens the options.
export function Composer({ projects, current, onSent }: { projects: ProjectSummary[]; current: string | null; onSent: Msg }) {
  const usable = projects.filter((p) => p.enabled);
  const ALL_LANGS = useLanguages().map((l) => l.code);
  const [projectId, setProjectId] = useState<string>(current ?? usable[0]?.id ?? "");
  const [kind, setKind] = useState<Kind>("make");
  const [text, setText] = useState("");
  const [count, setCount] = useState(1);
  const [langs, setLangs] = useState<Lang[] | null>(null);
  const [format, setFormat] = useState<{ length: Length; pace: Pace } | null>(null); // null = the project's defaults
  const [aspect, setAspect] = useState<Aspect | null>(null); // null = the project's
  const [vfx, setVfx] = useState<string[]>([]); // VFX catalog effects pinned for this prompt (optional)
  const [fxOpen, setFxOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [focused, setFocused] = useState(false);
  const area = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (current) setProjectId(current);
    else if (!projectId && usable[0]) setProjectId(usable[0].id);
  }, [current, usable.length]);
  const project = projects.find((p) => p.id === projectId);
  useEffect(() => { setLangs(null); setFormat(null); setAspect(null); setVfx([]); setFxOpen(false); }, [projectId]);
  useEffect(() => setCount(kind === "make" ? 1 : 6), [kind]);
  const effLangs = langs ?? project?.langs ?? ALL_LANGS;
  const effFormat = format ?? { length: project?.length ?? "standard", pace: project?.pace ?? "balanced" };
  const open = focused || !!text || fxOpen;

  useLayoutEffect(() => {
    const el = area.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 220)}px`;
  }, [text, open]);

  const send = async () => {
    if (!text.trim() || !project?.hasBrief || busy) return;
    setBusy(true);
    try {
      const r = await api<{ run: { started: boolean } | null }>("/video/briefs", {
        method: "POST",
        json: { projectId: project.id, kind, text, count, langs: langs ?? null, length: format?.length ?? null, pace: format?.pace ?? null, aspect, vfx: kind === "make" && vfx.length ? vfx : null },
      });
      setText("");
      setVfx([]);
      setFxOpen(false);
      area.current?.blur();
      const what = kind === "make" ? (count > 1 ? `${count} videos` : "the video") : `${count} ideas`;
      onSent({ ok: true, text: r.run?.started ? `The agent is making ${what} for ${project.name} now.` : `Queued: ${what} for ${project.name}, after the current run.` });
    } catch (e) {
      onSent({ ok: false, text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  };

  if (!projects.length) return null;
  const noBrief = project && !project.hasBrief;

  return (
    <section
      className={`rounded-xl border bg-panel transition-shadow ${open ? "border-dim/40 shadow-[0_4px_16px_-6px_rgb(0_0_0/0.12)]" : "border-line shadow-[var(--shadow-card)]"}`}
      onFocus={() => setFocused(true)}
      onBlur={(e) => !e.currentTarget.contains(e.relatedTarget as Node | null) && setFocused(false)}
    >
      <div className="flex items-start gap-2 p-1.5 pl-3">
        <svg viewBox="0 0 20 20" className="mt-2 size-4 shrink-0 text-faint" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          {kind === "make" ? <path d="M10 3.5l1.6 4.2 4.4.3-3.4 2.8 1.1 4.3L10 12.7 6.3 15.1l1.1-4.3L4 8l4.4-.3z" /> : <path d="M10 3a5 5 0 0 0-3 9v2h6v-2a5 5 0 0 0-3-9zM8 17h4" />}
        </svg>
        <textarea
          ref={area}
          rows={1}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) send();
            if (e.key === "Escape") area.current?.blur();
          }}
          placeholder={kind === "make" ? "Describe a video to make…" : "What kind of ideas? A theme, an audience, a season…"}
          className="min-h-8 flex-1 resize-none bg-transparent py-1.5 text-[14.5px] leading-snug text-fg placeholder:text-faint focus:outline-none"
          aria-label="Prompt"
        />
        <div className="inline-flex shrink-0 rounded-lg bg-ink p-0.5 ring-1 ring-line">
          {(["make", "brainstorm"] as const).map((k) => (
            <button
              key={k}
              onMouseDown={keep}
              onClick={() => setKind(k)}
              className={`rounded-md px-2.5 py-1 text-[12.5px] font-medium transition-colors ${kind === k ? "bg-panel text-fg shadow-[0_1px_2px_rgb(0_0_0/0.08)]" : "text-dim hover:text-fg"}`}
            >
              {k === "make" ? "Make" : "Ideas"}
            </button>
          ))}
        </div>
        <button
          onMouseDown={keep}
          onClick={send}
          disabled={busy || !text.trim() || !!noBrief}
          className="grid size-8 shrink-0 place-items-center rounded-lg bg-fg text-white transition hover:bg-black disabled:bg-raise disabled:text-faint"
          title={noBrief ? "This project needs a brief first" : `${kind === "make" ? "Make it" : "Get ideas"} (⌘↵)`}
          aria-label="Send"
        >
          {busy ? <span className="size-3.5 animate-spin rounded-full border-2 border-white/40 border-t-white" /> : (
            <svg viewBox="0 0 20 20" className="size-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M10 15V5M5.5 9.5 10 5l4.5 4.5" /></svg>
          )}
        </button>
      </div>

      {open && (
        <div className="grid gap-2 border-t border-line px-3 py-2">
          {!text && (
            <div className="flex flex-wrap gap-1.5">
              {EXAMPLES[kind](project?.name ?? "the product").map((x) => (
                <button key={x} onMouseDown={keep} onClick={() => setText(x)} className="truncate rounded-md bg-ink px-2 py-1 text-left text-[12px] text-dim hover:bg-raise hover:text-fg">{x}</button>
              ))}
            </div>
          )}
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-[12.5px] text-dim">
            {!current && (
              <label className="flex items-center gap-1.5">
                <ProjectDot accent={project?.accent ?? null} className="size-2" />
                <select value={projectId} onChange={(e) => setProjectId(e.target.value)} className="h-7 rounded-md border border-line bg-panel px-1.5 text-[12.5px] text-fg">
                  {usable.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                </select>
              </label>
            )}
            <span className="flex items-center gap-1.5">
              <Stepper value={count} max={kind === "make" ? 5 : 20} onChange={setCount} />
              {kind === "make" ? (count > 1 ? "videos" : "video") : "ideas"}
            </span>
            <span className="flex items-center gap-1">
              {ALL_LANGS.map((l) => {
                const on = effLangs.includes(l);
                return (
                  <button
                    key={l}
                    onMouseDown={keep}
                    onClick={() => setLangs(on ? (effLangs.filter((x) => x !== l).length ? effLangs.filter((x) => x !== l) : effLangs) : [...effLangs, l])}
                    className={`h-6 rounded-md px-1.5 text-[11.5px] font-semibold transition-colors ${on ? "bg-info/12 text-info" : "text-faint hover:bg-raise hover:text-fg"}`}
                  >
                    {LABEL[l]}
                  </button>
                );
              })}
            </span>
            <FormatPicker size="sm" keepFocus length={effFormat.length} pace={effFormat.pace} onChange={setFormat} />
            <AspectPicker size="sm" keepFocus value={aspect ?? project?.aspect ?? "9:16"} onChange={setAspect} />
            {kind === "make" && (
              <button
                onMouseDown={keep}
                onClick={() => setFxOpen(!fxOpen)}
                className={`h-6 rounded-md px-1.5 text-[11.5px] font-semibold transition-colors ${vfx.length ? "bg-info/12 text-info" : "text-faint hover:bg-raise hover:text-fg"}`}
                title="Optional: VFX catalog effects this video must use"
              >
                Effects{vfx.length ? ` · ${vfx.length}` : ""}
              </button>
            )}
            {noBrief ? (
              <span className="ml-auto text-hot">
                No brief yet. <Link href={`/video/projects/${project!.id}`} className="underline">Write it</Link>
              </span>
            ) : (
              <span className="ml-auto hidden text-faint sm:inline">⌘↵ to send</span>
            )}
          </div>
          {fxOpen && kind === "make" && (
            <div className="border-t border-line px-1 pt-2">
              <EffectPicker value={vfx} onChange={setVfx} shape={aspect ?? project?.aspect ?? "9:16"} onClose={() => setFxOpen(false)} />
            </div>
          )}
        </div>
      )}
    </section>
  );
}

const STATE: Record<string, { label: string; dot: string }> = {
  pending: { label: "Queued", dot: "bg-info" },
  done: { label: "Done", dot: "bg-go" },
  rejected: { label: "Not done", dot: "bg-warn" },
};

function Prompts({ briefs, projects, running, reload, showProject }: { briefs: Brief[]; projects: ProjectSummary[]; running: boolean; reload: () => void; showProject: boolean }) {
  const [all, setAll] = useState(false);
  const [openId, setOpenId] = useState<number | null>(null);
  const list = all ? briefs : briefs.slice(0, 6);
  const project = (id: string) => projects.find((p) => p.id === id);
  return (
    <div className="divide-y divide-line">
      {list.map((b) => {
        const st = b.status === "pending" && running ? { label: "Working", dot: "bg-info animate-pulse" } : STATE[b.status] ?? STATE.pending!;
        const p = project(b.projectId);
        const expanded = openId === b.id;
        return (
          <div key={b.id} className="group">
            <button onClick={() => setOpenId(expanded ? null : b.id)} className="flex w-full items-center gap-3 px-3 py-2 text-left hover:bg-ink/70">
              <span className={`size-1.5 shrink-0 rounded-full ${st.dot}`} title={st.label} />
              <span className={`min-w-0 flex-1 text-[13.5px] text-fg ${expanded ? "" : "truncate"}`}>{b.text}</span>
              <span className="hidden shrink-0 items-center gap-1.5 text-[12px] text-faint sm:flex">
                {showProject && p && <><ProjectDot accent={p.accent} className="size-1.5" />{p.name} ·</>}
                {b.kind === "make" ? `Make ${b.count}` : `${b.count} ideas`}{formatLabel(b.length, b.pace) ? ` · ${formatLabel(b.length, b.pace)}` : ""} · {ago(Date.parse(b.createdAt))}
              </span>
            </button>
            {(expanded || (b.note && b.status !== "pending")) && (
              <div className="-mt-1 flex items-start gap-3 px-3 pb-2 pl-[1.6rem]">
                {b.note && <p className={`min-w-0 flex-1 text-[12.5px] ${b.status === "rejected" ? "text-warn" : "text-dim"} ${expanded ? "" : "truncate"}`}>{b.note}</p>}
                {expanded && b.status === "pending" && !running && (
                  <button className="ml-auto shrink-0 text-[12px] text-faint hover:text-warn" onClick={() => api(`/video/briefs/${b.id}`, { method: "DELETE" }).finally(reload)}>Cancel</button>
                )}
              </div>
            )}
          </div>
        );
      })}
      {briefs.length > 6 && (
        <button onClick={() => setAll(!all)} className="w-full px-3 py-2 text-left text-[12.5px] text-dim hover:text-fg">{all ? "Show less" : `Show all ${briefs.length}`}</button>
      )}
    </div>
  );
}

function Ideas({ ideas, projects, running, onMsg, reload, showProject }: { ideas: Idea[]; projects: ProjectSummary[]; running: boolean; onMsg: Msg; reload: () => void; showProject: boolean }) {
  const [sel, setSel] = useState<Set<number>>(new Set());
  const [openId, setOpenId] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const proposed = ideas.filter((i) => i.status === "proposed");
  const project = (id: string) => projects.find((p) => p.id === id);
  useEffect(() => setSel((s) => new Set([...s].filter((id) => proposed.some((i) => i.id === id)))), [ideas]);

  const set = async (list: Idea[], status: "approved" | "dismissed" | "proposed") => {
    setBusy(true);
    try {
      let started = false;
      for (const i of list) {
        const r = await api<{ run: { started: boolean } | null }>(`/video/ideas/${i.id}`, { method: "POST", json: { status } });
        started ||= !!r.run?.started;
      }
      if (status === "approved") {
        const what = list.length === 1 ? `"${list[0]!.title}"` : `${list.length} ideas`;
        onMsg({ ok: true, text: started ? `Making ${what} now.` : `${what} queued.` });
      }
      setSel(new Set());
    } catch (e) {
      onMsg({ ok: false, text: (e as Error).message });
    } finally {
      setBusy(false);
      reload();
    }
  };
  const toggle = (id: number) => setSel((s) => {
    const n = new Set(s);
    n.has(id) ? n.delete(id) : n.add(id);
    return n;
  });
  const chosen = proposed.filter((i) => sel.has(i.id));

  return (
    <div>
      {proposed.length > 1 && (
        <div className="flex h-10 items-center gap-2 border-b border-line px-3 text-[12.5px]">
          <input
            type="checkbox"
            className="size-3.5 accent-[var(--color-fg)]"
            checked={chosen.length === proposed.length}
            ref={(el) => { if (el) el.indeterminate = chosen.length > 0 && chosen.length < proposed.length; }}
            onChange={() => setSel(chosen.length === proposed.length ? new Set() : new Set(proposed.map((i) => i.id)))}
            aria-label="Select all ideas"
          />
          {chosen.length ? (
            <>
              <span className="text-fg">{chosen.length} selected</span>
              <button className={`${btnPrimary} ml-auto h-7 py-0`} disabled={busy} onClick={() => set(chosen, "approved")}>Make {chosen.length}</button>
              <button className={`${btn} h-7 py-0`} disabled={busy} onClick={() => set(chosen, "dismissed")}>Dismiss</button>
            </>
          ) : (
            <span className="text-faint">Pick the ones worth making</span>
          )}
        </div>
      )}
      <div className="divide-y divide-line">
        {ideas.map((i) => {
          const p = project(i.projectId);
          const approved = i.status === "approved";
          const expanded = openId === i.id;
          return (
            <div key={i.id} className={`group flex items-start gap-3 px-3 py-2.5 ${sel.has(i.id) ? "bg-info/[0.04]" : "hover:bg-ink/70"}`}>
              {approved ? (
                <span className={`mt-1.5 size-1.5 shrink-0 rounded-full bg-go ${running ? "animate-pulse" : ""} mx-[3px]`} />
              ) : (
                <input type="checkbox" className="mt-[3px] size-3.5 shrink-0 accent-[var(--color-fg)]" checked={sel.has(i.id)} onChange={() => toggle(i.id)} aria-label={`Select ${i.title}`} />
              )}
              <button className="min-w-0 flex-1 text-left" onClick={() => setOpenId(expanded ? null : i.id)}>
                <div className="flex items-baseline gap-2">
                  <span className={`text-[13.5px] font-medium text-fg ${expanded ? "" : "truncate"}`}>{i.title}</span>
                  {i.pillar != null && <span className="hidden shrink-0 rounded bg-raise px-1.5 text-[11px] text-dim sm:inline">{PILLAR[i.pillar] ?? `P${i.pillar}`}</span>}
                  {formatLabel(i.length, i.pace) && <span className="hidden shrink-0 text-[11px] text-faint md:inline">{formatLabel(i.length, i.pace)}</span>}
                  {showProject && p && <span className="hidden shrink-0 items-center gap-1 text-[11.5px] text-faint sm:flex"><ProjectDot accent={p.accent} className="size-1.5" />{p.name}</span>}
                </div>
                {i.hook && <div className={`text-[12.5px] text-dim ${expanded ? "" : "truncate"}`}>“{i.hook}”</div>}
                {expanded && (
                  <div className="mt-1.5 grid gap-1 text-[12.5px]">
                    {i.angle && <p className="text-fg/85">{i.angle}</p>}
                    {i.why && <p className="text-faint">Why: {i.why}</p>}
                  </div>
                )}
              </button>
              <div className="flex shrink-0 items-center gap-1">
                {approved ? (
                  <>
                    <span className="text-[12px] text-go">{running ? "Being made" : "Queued"}</span>
                    <button className="rounded-md px-1.5 py-0.5 text-[12px] text-faint hover:bg-raise hover:text-fg" disabled={busy} onClick={() => set([i], "proposed")}>Undo</button>
                  </>
                ) : (
                  <>
                    <button className="rounded-md px-2 py-0.5 text-[12.5px] font-medium text-fg ring-1 ring-line hover:bg-fg hover:text-white hover:ring-fg" disabled={busy} onClick={() => set([i], "approved")}>Make</button>
                    <button className="grid size-6 place-items-center rounded-md text-faint hover:bg-raise hover:text-warn" disabled={busy} onClick={() => set([i], "dismissed")} title="Dismiss" aria-label={`Dismiss ${i.title}`}>
                      <svg viewBox="0 0 20 20" className="size-3.5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden><path d="M6 6l8 8M14 6l-8 8" /></svg>
                    </button>
                  </>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

// Ideas to review + your prompts, in one compact tabbed panel. Hidden when both are empty.
export function Inbox({ ideas, briefs, projects, running, onMsg, reload, showProject }: { ideas: Idea[]; briefs: Brief[]; projects: ProjectSummary[]; running: boolean; onMsg: Msg; reload: () => void; showProject: boolean }) {
  const open = ideas.filter((i) => i.status === "proposed" || i.status === "approved");
  const proposed = open.filter((i) => i.status === "proposed").length;
  const pending = briefs.filter((b) => b.status === "pending").length;
  const [tab, setTab] = useState<"ideas" | "prompts" | null>(null);
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem("studio.inbox") === "closed");
  useEffect(() => localStorage.setItem("studio.inbox", collapsed ? "closed" : "open"), [collapsed]);
  if (!open.length && !briefs.length) return null;
  const cur = tab ?? (open.length ? "ideas" : "prompts");

  const tabBtn = (k: "ideas" | "prompts", label: string, n: number, hot: boolean) => (
    <button
      onClick={() => { setTab(k); setCollapsed(false); }}
      className={`-mb-px flex h-10 items-center gap-1.5 border-b-2 px-1 text-[13px] transition-colors ${cur === k && !collapsed ? "border-fg font-medium text-fg" : "border-transparent text-dim hover:text-fg"}`}
    >
      {label}
      {n > 0 && <span className={`rounded-full px-1.5 text-[11px] font-medium tnum ${hot ? "bg-hot/15 text-hot" : "bg-raise text-dim"}`}>{n}</span>}
    </button>
  );

  return (
    <section className="overflow-hidden rounded-xl border border-line bg-panel shadow-[var(--shadow-card)]">
      <div className={`flex items-center gap-4 px-3 ${collapsed ? "" : "border-b border-line"}`}>
        {tabBtn("ideas", "Ideas", proposed || open.length, proposed > 0)}
        {tabBtn("prompts", "Prompts", pending || briefs.length, false)}
        <button onClick={() => setCollapsed(!collapsed)} className="ml-auto grid size-7 place-items-center rounded-md text-faint hover:bg-raise hover:text-fg" aria-label={collapsed ? "Expand" : "Collapse"} title={collapsed ? "Expand" : "Collapse"}>
          <svg viewBox="0 0 20 20" className={`size-4 transition-transform ${collapsed ? "" : "rotate-180"}`} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M6 8l4 4 4-4" /></svg>
        </button>
      </div>
      {!collapsed && (
        <div className="max-h-[420px] overflow-y-auto">
          {cur === "ideas" ? (
            open.length ? <Ideas ideas={open} projects={projects} running={running} onMsg={onMsg} reload={reload} showProject={showProject} /> : <p className="px-3 py-4 text-[13px] text-faint">No ideas waiting. Switch the prompt bar to Ideas to get some.</p>
          ) : (
            <Prompts briefs={briefs} projects={projects} running={running} reload={reload} showProject={showProject} />
          )}
        </div>
      )}
    </section>
  );
}
