// Shared pieces for the SFX library (Sounds page, timeline) and the VFX catalog (Effects page, composer,
// project page, timeline scene inspector).
import { useEffect, useMemo, useRef, useState } from "react";
import { api } from "../api";
import { btn, btnGhost } from "./shared";

// ---------- sounds ----------
export type Sound = { id: string; name: string; tags: string; duration: number; peak: number; gain: number; source: string | null; enabled: boolean; films: number; usedIn: string[]; wave: number[]; cue: string };

let soundCache: Sound[] | null = null;
export function useSounds(refresh = 0) {
  const [s, setS] = useState<Sound[] | null>(soundCache);
  useEffect(() => {
    api<{ sounds: Sound[] }>("/video/sfx")
      .then((r) => {
        soundCache = r.sounds;
        setS(r.sounds);
      })
      .catch(() => setS((x) => x ?? []));
  }, [refresh]);
  return s;
}

const tagList = (t: string) => t.split(",").map((x) => x.trim()).filter(Boolean);

// One audio element for every "hear it" button in the app.
let player: HTMLAudioElement | null = null;
export function playSound(id: string, onEnd?: () => void) {
  player?.pause();
  const a = new Audio(`/api/video/sfx/${id}/file`);
  a.volume = 0.8;
  a.play().catch(() => {});
  a.onended = () => onEnd?.();
  player = a;
  return () => a.pause();
}

export const stopSound = () => player?.pause();

// Marker colour on the timeline: by what the sound is for.
export function soundColor(kind: string, sounds: Sound[] | null) {
  if (!kind.startsWith("sfx:")) return null;
  const s = sounds?.find((x) => x.id === kind.slice(4));
  const t = s ? tagList(s.tags) : [];
  if (t.some((x) => ["success", "win", "money", "sale"].includes(x))) return "#1f8a5b";
  if (t.some((x) => ["transition", "whoosh", "swoosh", "riser"].includes(x))) return "#8b5cf6";
  if (t.some((x) => ["impact", "drop", "camera"].includes(x))) return "#d9653b";
  if (t.some((x) => ["notification", "message", "toast"].includes(x))) return "#c08a1e";
  return "#2383e2";
}

export const soundLabel = (kind: string, sounds: Sound[] | null) =>
  kind.startsWith("sfx:") ? (sounds?.find((x) => x.id === kind.slice(4))?.name ?? kind) : `${kind} (synth)`;

function Wave({ peaks, peak, duration, className = "" }: { peaks: number[]; peak?: number; duration?: number; className?: string }) {
  if (!peaks.length) return null;
  const w = peaks.length;
  return (
    <svg viewBox={`0 0 ${w} 20`} preserveAspectRatio="none" className={className} aria-hidden>
      {peaks.map((p, i) => <rect key={i} x={i + 0.15} width={0.7} y={10 - Math.max(0.4, p * 9.5)} height={Math.max(0.8, p * 19)} fill="currentColor" />)}
      {peak != null && duration ? <rect x={(peak / duration) * w - 0.4} width={0.8} y={0} height={20} fill="var(--color-warn)" /> : null}
    </svg>
  );
}
export { Wave };

// Searchable list of library sounds (enabled first) + the synthesized kinds; ▶ hears it, click picks it.
export function SoundPicker({ value, kinds, onPick, onClose }: { value: string | null; kinds: string[]; onPick: (kind: string) => void; onClose: () => void }) {
  const sounds = useSounds();
  const [q, setQ] = useState("");
  const [hearing, setHearing] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => input.current?.focus(), []);
  const lib = (sounds ?? []).filter((s) => kinds.includes(s.cue));
  const synth = kinds.filter((k) => !k.startsWith("sfx:"));
  const ql = q.trim().toLowerCase();
  const hit = (s: string) => !ql || s.toLowerCase().includes(ql);
  const shown = lib.filter((s) => hit(`${s.id} ${s.name} ${s.tags}`)).sort((a, b) => Number(b.enabled) - Number(a.enabled));
  return (
    <div className="grid w-80 max-w-[calc(100vw-2rem)] gap-1 rounded-xl border border-line bg-panel p-2 shadow-[var(--shadow-pop,0_8px_30px_rgb(0_0_0/0.12))]" onKeyDown={(e) => e.key === "Escape" && onClose()}>
      <input ref={input} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search sounds: click, whoosh, success…" className="rounded-md border border-line bg-panel px-2.5 py-1.5 text-[13px] text-fg placeholder:text-faint focus:border-dim focus:outline-none" />
      <div className="max-h-72 overflow-y-auto">
        {shown.map((s) => (
          <div key={s.id} className={`flex items-center gap-2 rounded-md px-1.5 py-1 ${value === s.cue ? "bg-raise" : "hover:bg-raise"} ${s.enabled ? "" : "opacity-60"}`}>
            <button
              className="grid size-6 shrink-0 place-items-center rounded-full bg-raise text-fg hover:bg-line"
              onClick={() => {
                setHearing(s.id);
                playSound(s.id, () => setHearing(null));
              }}
              aria-label={`Hear ${s.name}`}
            >
              {hearing === s.id ? <span className="size-2 rounded-sm bg-fg" /> : <svg viewBox="0 0 20 20" className="ml-0.5 size-3" fill="currentColor" aria-hidden><path d="M6 4.5v11l9-5.5z" /></svg>}
            </button>
            <button className="min-w-0 flex-1 text-left" onClick={() => onPick(s.cue)}>
              <span className="block truncate text-[13px] text-fg">{s.name}</span>
              <span className="block truncate text-[11px] text-faint">{s.tags} · {s.duration.toFixed(1)}s</span>
            </button>
            <Wave peaks={s.wave} peak={s.peak} duration={s.duration} className="h-5 w-12 shrink-0 text-faint" />
          </div>
        ))}
        {!shown.length && sounds && <p className="px-2 py-2 text-[12px] text-faint">No library sound matches.</p>}
        {!sounds && <div className="h-16 animate-pulse" />}
        {synth.some(hit) && <p className="px-1.5 pb-0.5 pt-2 text-[10.5px] font-medium uppercase tracking-wide text-faint">Synthesized</p>}
        {synth.filter(hit).map((k) => (
          <button key={k} className={`block w-full rounded-md px-1.5 py-1 text-left text-[13px] ${value === k ? "bg-raise text-fg" : "text-dim hover:bg-raise"}`} onClick={() => onPick(k)}>
            {k}
          </button>
        ))}
      </div>
    </div>
  );
}

// ---------- effects ----------
export type Effect = {
  id: string;
  name: string;
  type: string;
  purpose: string;
  shapes: string[];
  hook?: boolean;
  api: string;
  params: { name: string; type: string; default?: unknown; doc: string }[];
  usage: string;
  preview: { T: number; W: number; H: number; posterAt: number };
  source?: string;
  used?: { films: number; videos: number; projects: Record<string, number> };
  pinnedBy?: string[];
  draft?: { film: string | null; proposedAt: string; problems: string[] };
};
export type Catalog = { types: string[]; shapes: string[]; effects: Effect[]; drafts: Effect[]; projects: { id: string; name: string }[] };

export const TYPE_LABEL: Record<string, string> = { text: "Text", transition: "Transitions", ui: "UI motion", depth: "Depth", camera: "Camera", layout: "Layouts" };

let catCache: Catalog | null = null;
export function useCatalog(refresh = 0) {
  const [c, setC] = useState<Catalog | null>(catCache);
  useEffect(() => {
    api<Catalog>("/video/vfx")
      .then((r) => {
        catCache = r;
        setC(r);
      })
      .catch(() => {});
  }, [refresh]);
  return c;
}

const canHover = () => typeof window !== "undefined" && window.matchMedia("(hover: hover) and (pointer: fine)").matches;

// Poster first; the live looping preview mounts only while the card is on screen (desktop), or on tap (touch).
// Offscreen = unmounted, so it costs nothing. Sandboxed: effect code runs in an opaque origin.
export function EffectPreview({ e, live: forceLive = false, className = "" }: { e: Effect; live?: boolean; className?: string }) {
  const box = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);
  const [tapped, setTapped] = useState(false);
  const [posterOk, setPosterOk] = useState(true);
  const draft = e.draft ? "?draft=1" : "";
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const io = new IntersectionObserver(([en]) => setVisible(!!en?.isIntersecting), { rootMargin: "80px" });
    io.observe(el);
    return () => io.disconnect();
  }, []);
  const live = visible && (forceLive || tapped || canHover());
  const ratio = `${e.preview.W} / ${e.preview.H}`;
  return (
    <div ref={box} className={`relative overflow-hidden bg-raise ${className}`} style={{ aspectRatio: ratio }} onClick={() => setTapped(true)}>
      {posterOk && <img src={`/api/video/vfx/${e.id}/poster${draft}`} alt="" loading="lazy" className="absolute inset-0 size-full object-cover" onError={() => setPosterOk(false)} />}
      {live && <iframe title={e.name} src={`/api/video/vfx/${e.id}/preview${draft}`} sandbox="allow-scripts" loading="lazy" className="absolute inset-0 size-full border-0" />}
      {!live && !canHover() && (
        <span className="absolute bottom-2 right-2 grid size-7 place-items-center rounded-full bg-black/55 text-white" aria-hidden>
          <svg viewBox="0 0 20 20" className="ml-0.5 size-3.5" fill="currentColor"><path d="M6 4.5v11l9-5.5z" /></svg>
        </span>
      )}
    </div>
  );
}

// Multi-select (composer, project page) or single pick (timeline scene).
export function EffectPicker({ value, onChange, single, shape, onClose }: { value: string[]; onChange: (ids: string[]) => void; single?: boolean; shape?: string | null; onClose?: () => void }) {
  const cat = useCatalog();
  const [type, setType] = useState<string>("all");
  const [q, setQ] = useState("");
  const list = useMemo(() => {
    const ql = q.trim().toLowerCase();
    return (cat?.effects ?? []).filter((e) => (type === "all" || e.type === type) && (!shape || e.shapes.includes(shape)) && (!ql || `${e.id} ${e.name} ${e.purpose}`.toLowerCase().includes(ql)));
  }, [cat, type, q, shape]);
  const toggle = (id: string) => onChange(single ? [id] : value.includes(id) ? value.filter((x) => x !== id) : [...value, id]);
  return (
    <div className="grid gap-2" onKeyDown={(e) => e.key === "Escape" && onClose?.()}>
      <div className="flex flex-wrap items-center gap-1">
        {["all", ...(cat?.types ?? [])].map((t) => (
          <button key={t} onMouseDown={(e) => e.preventDefault()} onClick={() => setType(t)} className={`rounded-full px-2.5 py-0.5 text-[12px] ${type === t ? "bg-fg text-white" : "bg-raise text-dim hover:text-fg"}`}>
            {t === "all" ? "All" : (TYPE_LABEL[t] ?? t)}
          </button>
        ))}
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search" className="ml-auto w-32 rounded-md border border-line bg-panel px-2 py-0.5 text-[12.5px] text-fg placeholder:text-faint focus:border-dim focus:outline-none" />
      </div>
      {/* scroll an outer box: a height-capped grid shrinks its rows instead of scrolling */}
      <div className="max-h-96 overflow-y-auto">
      <div className="grid auto-rows-max grid-cols-2 gap-2 sm:grid-cols-3">
        {list.map((e) => {
          const on = value.includes(e.id);
          return (
            <button key={e.id} onMouseDown={(ev) => ev.preventDefault()} onClick={() => toggle(e.id)} className={`overflow-hidden rounded-lg border text-left ${on ? "border-fg ring-1 ring-fg" : "border-line hover:border-dim"}`} title={e.purpose}>
              <img src={`/api/video/vfx/${e.id}/poster`} alt="" loading="lazy" className="block aspect-video w-full bg-raise object-cover" />
              <span className="flex items-center gap-1 px-2 py-1 text-[12px] text-fg">
                {!single && <input type="checkbox" readOnly checked={on} className="pointer-events-none accent-[var(--color-fg)]" />}
                <span className="truncate">{e.name}</span>
              </span>
            </button>
          );
        })}
        {cat && !list.length && <p className="col-span-full py-3 text-[12.5px] text-faint">No effect matches{shape ? ` for ${shape}` : ""}.</p>}
      </div>
      </div>
      {onClose && (
        <div className="flex justify-end">
          <button className={btnGhost} onClick={onClose}>Done</button>
        </div>
      )}
    </div>
  );
}

// Chips of pinned effects with a remove "×" and an "Effects…" button opening the picker.
export function EffectPins({ value, onChange, shape, label = "Effects" }: { value: string[]; onChange: (ids: string[]) => void; shape?: string | null; label?: string }) {
  const cat = useCatalog();
  const [open, setOpen] = useState(false);
  const name = (id: string) => cat?.effects.find((e) => e.id === id)?.name ?? id;
  return (
    <div className="grid gap-2">
      <div className="flex flex-wrap items-center gap-1.5">
        {value.map((id) => (
          <span key={id} className="inline-flex items-center gap-1 rounded-full bg-raise px-2 py-0.5 text-[12px] text-fg">
            {name(id)}
            <button onMouseDown={(e) => e.preventDefault()} onClick={() => onChange(value.filter((x) => x !== id))} className="text-faint hover:text-warn" aria-label={`Unpin ${name(id)}`}>×</button>
          </span>
        ))}
        <button onMouseDown={(e) => e.preventDefault()} className={btn} onClick={() => setOpen(!open)}>{open ? "Close" : value.length ? `${label}…` : `+ ${label}`}</button>
      </div>
      {open && <EffectPicker value={value} onChange={onChange} shape={shape} onClose={() => setOpen(false)} />}
    </div>
  );
}
