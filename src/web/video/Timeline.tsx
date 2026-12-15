import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { api } from "../api";
import { fmtTime, PAUSE, PLAY, type PlayerHandle } from "./Player";
import { EffectPicker, SoundPicker, soundColor, soundLabel, useCatalog, useSounds } from "./library";

type Cue = [string, number, number, ...number[]];
type Spec = { T: number; WARP: [number, number][]; cues: Cue[]; dropD?: number; [k: string]: unknown };
type Hold = { at: number; d: number };
type Music = { track: string | null; gain: number | null };
type Doc = { spec: Spec; holds: Hold[]; music: Music | null };
type Track = { id: string; name: string; mood: string; bpm: number | null; drop: number; duration: number; enabled: boolean };
// this film's latest render job in the studio's render queue
type Job = { state: "queued" | "running" | "done" | "failed" | "agent"; position: number | null; stage: string | null; elapsedMs: number | null; kind: string; error: string | null };
type Data = {
  editable: boolean;
  reason: string | null;
  spec: Spec | null;
  base: Spec | null;
  edits: { holds: Hold[]; music?: Music | null };
  music: { track: string | null; gain: number | null; agentGain: number | null };
  edited: boolean;
  kinds: string[];
  lines: string[];
  voice: { seconds: number; peaks: number[] } | null;
  hasVoice: boolean;
  agentRunning: boolean;
  render: Job | null;
  renderBusy: string | null;
};
type Sel = { kind: "scene" | "cue" | "hold"; i: number } | { kind: "music" } | { kind: "add" } | null;

// The playhead time, shared without re-rendering the page on every frame.
export type Clock = { get: () => number; playing: () => boolean; subscribe: (f: () => void) => () => void };

const KIND_COLOR: Record<string, string> = { whoosh: "#5aa9ff", rise: "#a78bfa", pop: "#f0855a", tick: "#a3a3a9", thump: "#3fcf8e" };
const r2 = (x: number) => Math.round(x * 100) / 100;
const fmt = (t: number) => `${t.toFixed(t < 10 ? 2 : 1)}s`;
const clone = (d: Doc): Doc => JSON.parse(JSON.stringify(d));
// the film's shape from its canvas (effects list the shapes they suit)
const shapeOf = (s: Spec) => {
  const W = typeof s.W === "number" ? s.W : 1080;
  const H = typeof s.H === "number" ? s.H : 1920;
  const r = W / H;
  return r > 1.3 ? "16:9" : r > 0.9 ? "1:1" : r > 0.7 ? "4:5" : "9:16";
};

// position of a hold in the edited timeline (its own pause starts there)
const curOf = (holds: Hold[], h: Hold) => h.at + holds.reduce((s, o) => s + (o !== h && o.at < h.at ? o.d : 0), 0);
const shiftFor = (holds: Hold[], t: number) => holds.reduce((s, h) => s + (h.at < t ? h.d : 0), 0);

// Cue times in SPEC are design seconds (the renderer maps them through WARP), like the film's own clock.
// output time -> design time (the film's warp(t))
function warpIn(spec: Spec, t: number) {
  const w = spec.WARP;
  for (let i = 1; i < w.length; i++) {
    const [a, p] = w[i - 1]!;
    const [b, q] = w[i]!;
    if (t <= b) return b > a ? p + ((q - p) * (t - a)) / (b - a) : q;
  }
  return w[w.length - 1]![1];
}

// design time -> output time (inverse of the film's WARP)
function warpOut(spec: Spec, d: number) {
  const w = spec.WARP;
  for (let i = 1; i < w.length; i++) {
    const [a, p] = w[i - 1]!;
    const [b, q] = w[i]!;
    if (d <= q) return q > p ? a + ((b - a) * (d - p)) / (q - p) : a;
  }
  return w[w.length - 1]![0];
}

function scenesOf(spec: Spec) {
  const out: { i: number; a: number; b: number }[] = [];
  spec.WARP.forEach(([x], i) => {
    const next = spec.WARP[i + 1]?.[0] ?? spec.T;
    if (i < spec.WARP.length - 1 || next > x + 0.05) out.push({ i, a: x, b: Math.max(x, i < spec.WARP.length - 1 ? next : spec.T) });
  });
  return out.filter((s) => s.b - s.a > 0.01);
}

// track rows (px)
const ROW = { ruler: 26, scenes: 56, voice: 52, sounds: 40, music: 36 };
const PAD = 14;
const LANES = [
  { key: "scenes", label: "Scenes", h: ROW.scenes },
  { key: "voice", label: "Voice", h: ROW.voice },
  { key: "sounds", label: "Sounds", h: ROW.sounds },
  { key: "music", label: "Music", h: ROW.music },
] as const;

function Svg({ children, className = "size-4" }: { children: React.ReactNode; className?: string }) {
  return (
    <svg viewBox="0 0 20 20" className={className} fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      {children}
    </svg>
  );
}
const UNDO = <path d="M7.5 5 4 8.5 7.5 12M4.5 8.5H12a4 4 0 0 1 0 8H9" />;
const REDO = <path d="M12.5 5 16 8.5 12.5 12M15.5 8.5H8a4 4 0 0 0 0 8h3" />;
const ZOOM_IN = <><circle cx="8.5" cy="8.5" r="5" /><path d="m16 16-3.6-3.6M6.5 8.5h4M8.5 6.5v4" /></>;
const ZOOM_OUT = <><circle cx="8.5" cy="8.5" r="5" /><path d="m16 16-3.6-3.6M6.5 8.5h4" /></>;
const FIT = <path d="M3 7V4h3M14 4h3v3M17 13v3h-3M6 16H3v-3M7 10h6" />;
const PLUS = <path d="M10 5v10M5 10h10" />;
const CLOSE = <path d="m5.5 5.5 9 9M14.5 5.5l-9 9" />;

// editor buttons (dark theme)
export const eBtn = "inline-flex h-8 items-center justify-center gap-1.5 rounded-md bg-raise px-3 text-[12.5px] font-medium text-fg transition-colors hover:bg-[#2b2b2f] disabled:pointer-events-none disabled:opacity-40";
export const ePrimary = "inline-flex h-8 items-center justify-center gap-1.5 rounded-md bg-accent px-3 text-[12.5px] font-semibold text-[#1a0d07] transition hover:brightness-110 disabled:pointer-events-none disabled:opacity-40";
export const eGhost = "inline-flex h-8 items-center gap-1.5 rounded-md px-2.5 text-[12.5px] text-dim transition-colors hover:bg-raise hover:text-fg disabled:pointer-events-none disabled:opacity-40";
const btn = eBtn;
const btnPrimary = ePrimary;
const btnGhost = eGhost;
const iconBtn = "grid size-8 place-items-center rounded-md text-dim transition-colors hover:bg-raise hover:text-fg disabled:pointer-events-none disabled:opacity-35";
const field = "w-full rounded-md border border-line bg-raise/60 px-2.5 py-1.5 text-[13px] text-fg placeholder:text-faint focus:border-dim focus:outline-none";

function Section({ title, children, hint }: { title: string; children: React.ReactNode; hint?: string }) {
  return (
    <section className="grid gap-2 border-t border-line px-4 py-3.5 first:border-t-0">
      <div className="flex items-baseline gap-2">
        <h3 className="text-[10.5px] font-semibold uppercase tracking-[0.06em] text-faint">{title}</h3>
        {hint && <span className="text-[11.5px] text-faint">{hint}</span>}
      </div>
      {children}
    </section>
  );
}

export default function Timeline({ videoId, lang, player, clock, inspector, actions, onDirty, onSaved, onNote, onMsg }: {
  videoId: string;
  lang: string;
  player: React.RefObject<PlayerHandle | null>;
  clock: Clock;
  // where the inspector (side panel) and the save / render buttons (top bar) render
  inspector: HTMLElement | null;
  actions: HTMLElement | null;
  onDirty?: (dirty: boolean) => void;
  onSaved: () => void;
  onNote: (text: string, opts?: { extend?: "part" | "full" }) => Promise<void>;
  onMsg: (m: string) => void;
}) {
  const [data, setData] = useState<Data | null>(null);
  const [doc, setDoc] = useState<Doc | null>(null);
  const [saved, setSaved] = useState("");
  const [past, setPast] = useState<Doc[]>([]);
  const [future, setFuture] = useState<Doc[]>([]);
  const [sel, setSelRaw] = useState<Sel>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const [swap, setSwap] = useState(false);
  const [fx, setFx] = useState<{ open: boolean; id: string | null; text: string }>({ open: false, id: null, text: "" });
  const [ext, setExt] = useState<{ open: boolean; text: string; mode: "part" | "full" }>({ open: false, text: "", mode: "part" });
  const [playing, setPlaying] = useState(false);
  const [hint, setHint] = useState<{ x: number; text: string } | null>(null);
  const sounds = useSounds();
  const catalog = useCatalog();
  const cueColor = (k: string) => soundColor(k, sounds) ?? KIND_COLOR[k] ?? "#a3a3a9";
  const gainOf = (k: string, fallback = 0.25) => sounds?.find((x) => `sfx:${x.id}` === k)?.gain ?? fallback;
  const [viewW, setViewW] = useState(800);
  const [zoom, setZoom] = useState(1);
  const scroller = useRef<HTMLDivElement>(null);
  const playhead = useRef<HTMLDivElement>(null);
  const timecode = useRef<HTMLSpanElement>(null);
  const [tracks, setTracks] = useState<Track[]>([]);
  const [listening, setListening] = useState<string | null>(null);
  const preview = useRef<HTMLAudioElement | null>(null);

  const setSel = (s: Sel) => {
    setSelRaw(s);
    setSwap(false);
    if (s?.kind !== "scene") {
      setFx({ open: false, id: null, text: "" });
      setExt((e) => ({ ...e, open: false }));
    }
  };

  useEffect(() => {
    api<Track[]>("/video/music").then(setTracks).catch(() => {});
    return () => preview.current?.pause();
  }, []);
  const listen = (t: Track) => {
    preview.current?.pause();
    if (listening === t.id) return setListening(null);
    const a = new Audio(`/api/video/music/${t.id}/file`);
    a.currentTime = Math.max(0, t.drop - 4);
    a.volume = 0.7;
    a.play().catch(() => {});
    a.onended = () => setListening(null);
    preview.current = a;
    setListening(t.id);
  };

  const load = useCallback(async (keepDoc = false) => {
    const d = await api<Data>(`/video/${videoId}/timeline/${lang}`);
    setData(d);
    if (!keepDoc && d.spec) {
      const fresh: Doc = { spec: d.spec, holds: d.edits.holds ?? [], music: d.edits.music ?? null };
      setDoc(fresh);
      setSaved(JSON.stringify(fresh));
      setPast([]);
      setFuture([]);
    }
  }, [videoId, lang]);

  useEffect(() => {
    setDoc(null);
    setSel(null);
    load().catch((e) => onMsg((e as Error).message));
  }, [load]);

  // poll while a render is queued or runs
  const inQueue = data?.render?.state === "running" || data?.render?.state === "queued";
  useEffect(() => {
    if (!inQueue) return;
    const t = setInterval(() => load(true).then(() => {}), 3000);
    return () => clearInterval(t);
  }, [inQueue, load]);
  const wasRunning = useRef(false);
  useEffect(() => {
    if (wasRunning.current && data?.render && !inQueue) {
      onMsg(data.render.state === "done" ? `Rendered ${lang.toUpperCase()}.` : `Render failed: ${data.render.error ?? "see out/final.log"}`);
      onSaved();
    }
    wasRunning.current = inQueue;
  }, [data?.render?.state]);

  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setViewW(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, [doc != null]);

  const T = doc?.spec.T ?? 1;
  const ppsOf = (z: number) => Math.max(8, ((viewW - PAD * 2) / T) * z); // px per second
  const pps = ppsOf(zoom);
  const X = (t: number) => PAD + t * pps;
  const contentW = Math.max(X(T) + PAD, viewW);
  const geom = useRef({ pps, T });
  geom.current = { pps, T };
  const dirty = !!doc && JSON.stringify(doc) !== saved;
  useEffect(() => onDirty?.(dirty), [dirty]);

  // playhead + timecode follow the clock without React renders; keep the playhead in view while playing
  const paint = useCallback(() => {
    const t = clock.get();
    const { pps: p, T: total } = geom.current;
    const x = PAD + t * p;
    if (playhead.current) playhead.current.style.transform = `translateX(${x}px)`;
    if (timecode.current) timecode.current.textContent = `${fmtTime(t)} / ${fmtTime(total)}`;
    const s = scroller.current;
    if (s && clock.playing() && (x < s.scrollLeft + 20 || x > s.scrollLeft + s.clientWidth - 40)) s.scrollLeft = Math.max(0, x - s.clientWidth / 4);
  }, [clock]);
  useEffect(() => clock.subscribe(() => {
    paint();
    setPlaying(clock.playing());
  }), [clock, paint]);
  useLayoutEffect(paint);

  // ctrl/⌘ + wheel (or pinch) zooms around the pointer
  const zoomTo = useRef<{ t: number; px: number } | null>(null);
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const on = (e: WheelEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      e.preventDefault();
      const px = e.clientX - el.getBoundingClientRect().left;
      const t = (el.scrollLeft + px - PAD) / geom.current.pps;
      zoomTo.current = { t, px };
      setZoom((z) => Math.min(40, Math.max(1, z * Math.exp(-e.deltaY * 0.01))));
    };
    el.addEventListener("wheel", on, { passive: false });
    return () => el.removeEventListener("wheel", on);
  }, [doc != null]);
  useLayoutEffect(() => {
    const z = zoomTo.current;
    const el = scroller.current;
    if (!z || !el) return;
    zoomTo.current = null;
    el.scrollLeft = Math.max(0, PAD + z.t * pps - z.px);
  }, [zoom]);
  const zoomBy = (f: number) => {
    const el = scroller.current;
    if (el) zoomTo.current = { t: clock.get(), px: Math.min(el.clientWidth / 2, PAD + clock.get() * pps - el.scrollLeft) };
    setZoom((z) => Math.min(40, Math.max(1, z * f)));
  };

  const change = (fn: (d: Doc) => void) => {
    if (!doc) return;
    const next = clone(doc);
    fn(next);
    setPast((p) => [...p.slice(-60), doc]);
    setFuture([]);
    setDoc(next);
  };
  const undo = () => {
    if (!past.length || !doc) return;
    setFuture((f) => [doc, ...f]);
    setDoc(past[past.length - 1]!);
    setPast((p) => p.slice(0, -1));
  };
  const redo = () => {
    if (!future.length || !doc) return;
    setPast((p) => [...p, doc]);
    setDoc(future[0]!);
    setFuture((f) => f.slice(1));
  };

  // insert a pause in the voice at edited time `cur`: everything after moves right, the scene before it stretches
  const addHold = (cur: number, d: number) =>
    change((x) => {
      const orig = r2(cur - x.holds.reduce((s, h) => s + (curOf(x.holds, h) < cur ? h.d : 0), 0));
      x.spec.WARP = x.spec.WARP.map(([a, y]) => [a > cur ? r2(a + d) : a, y]);
      x.spec.T = r2(x.spec.T + d);
      const same = x.holds.find((h) => Math.abs(h.at - orig) < 0.02);
      if (same) same.d = r2(same.d + d);
      else x.holds.push({ at: orig, d });
    });
  const removeHold = (i: number) =>
    change((x) => {
      const h = x.holds[i]!;
      const cur = curOf(x.holds, h);
      const end = cur + h.d;
      x.spec.WARP = x.spec.WARP.map(([a, y]) => [a >= end ? r2(a - h.d) : a > cur ? cur : a, y]);
      x.spec.T = r2(x.spec.T - h.d);
      x.holds.splice(i, 1);
    });
  const moveCue = (i: number, out: number) =>
    change((x) => void (x.spec.cues[i]![1] = r2(warpIn(x.spec, Math.min(x.spec.T, Math.max(0, out))))));

  // dragging: scene edges and sound markers
  const drag = useRef<{ kind: "edge" | "cue"; i: number; x0: number; t0: number; moved: boolean } | null>(null);
  const startDrag = (kind: "edge" | "cue", i: number, t0: number) => (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    drag.current = { kind, i, x0: e.clientX, t0, moved: false };
    if (doc) {
      setPast((p) => [...p.slice(-60), doc]);
      setFuture([]);
    }
    if (kind === "cue") setSel({ kind: "cue", i });
  };
  const onDragMove = (e: React.PointerEvent) => {
    const g = drag.current;
    if (!g || !doc) return;
    const dt = (e.clientX - g.x0) / pps;
    if (Math.abs(e.clientX - g.x0) > 2) g.moved = true;
    if (!g.moved) return;
    const next = clone(doc);
    let at: number;
    if (g.kind === "edge") {
      const lo = next.spec.WARP[g.i - 1]![0] + 0.2;
      const hi = (next.spec.WARP[g.i + 1]?.[0] ?? next.spec.T + 0.2) - 0.2;
      at = r2(Math.min(hi, Math.max(lo, g.t0 + dt)));
      next.spec.WARP[g.i]![0] = at;
    } else {
      at = Math.min(next.spec.T, Math.max(0, g.t0 + dt));
      next.spec.cues[g.i]![1] = r2(warpIn(next.spec, at)); // dragged in output time, stored as design time
    }
    setHint({ x: X(at), text: fmtTime(at) });
    setDoc(next);
  };
  const endDrag = () => {
    const g = drag.current;
    drag.current = null;
    setHint(null);
    if (g && !g.moved) setPast((p) => p.slice(0, -1)); // a click, not an edit
  };

  // ruler: press and drag to scrub
  const scrub = useRef(false);
  const timeAt = (e: React.PointerEvent | React.MouseEvent) => {
    const el = scroller.current!;
    return Math.max(0, Math.min(T, (e.clientX - el.getBoundingClientRect().left + el.scrollLeft - PAD) / pps));
  };
  const onRulerDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    scrub.current = true;
    player.current?.seek(timeAt(e));
  };
  const onRulerMove = (e: React.PointerEvent) => scrub.current && player.current?.seek(timeAt(e));
  const onRulerUp = () => (scrub.current = false);
  const onLaneClick = (e: React.MouseEvent) => {
    player.current?.seek(timeAt(e));
    setSel(null);
  };

  const save = async () => {
    if (!doc) return false;
    setBusy(true);
    try {
      await api(`/video/${videoId}/timeline/${lang}`, { method: "PUT", json: { spec: doc.spec, holds: doc.holds, music: doc.music } });
      setSaved(JSON.stringify(doc));
      onSaved();
      await load(true);
      return true;
    } catch (e) {
      onMsg((e as Error).message);
      return false;
    } finally {
      setBusy(false);
    }
  };
  const reset = async () => {
    if (!confirm("Go back to the agent's version of this film? Your timeline edits for this language are dropped.")) return;
    setBusy(true);
    try {
      await api(`/video/${videoId}/timeline/${lang}/reset`, { method: "POST" });
      onSaved();
      await load();
      setSel(null);
      onMsg("Back to the agent's version.");
    } catch (e) {
      onMsg((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const render = async () => {
    if (dirty && !(await save())) return;
    setBusy(true);
    try {
      await api(`/video/${videoId}/timeline/${lang}/render`, { method: "POST" });
      onMsg(dirty ? "Saved and queued for render. About 2 minutes once it starts." : "Queued for render. About 2 minutes once it starts.");
      await load(true);
    } catch (e) {
      onMsg((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const scenes = useMemo(() => (doc ? scenesOf(doc.spec) : []), [doc]);
  const lineFor = (i: number) => data?.lines[i] ?? null;
  const locked = !data?.editable;
  const rendering = data?.render?.state === "running" || data?.render?.state === "queued";
  const canSave = dirty && !busy && !locked && !rendering && !data?.agentRunning;

  // keyboard: undo/redo, save, delete the selection, escape
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT" || el.isContentEditable) return;
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key.toLowerCase() === "z") {
        e.preventDefault();
        if (!locked) e.shiftKey ? redo() : undo();
      } else if (mod && e.key.toLowerCase() === "s") {
        e.preventDefault();
        if (canSave) save().then((ok) => ok && onMsg("Saved. The preview plays your timing now."));
      } else if (mod && (e.key === "=" || e.key === "+")) {
        e.preventDefault();
        zoomBy(1.5);
      } else if (mod && e.key === "-") {
        e.preventDefault();
        zoomBy(1 / 1.5);
      } else if ((e.key === "Backspace" || e.key === "Delete") && !locked && sel && (sel.kind === "cue" || sel.kind === "hold")) {
        e.preventDefault();
        if (sel.kind === "cue") change((x) => void x.spec.cues.splice(sel.i, 1));
        else removeHold(sel.i);
        setSel(null);
      } else if (e.key === "Escape" && sel) setSel(null);
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  });

  // voice waveform, one path (re-built only when the voice, the pauses or the zoom change)
  const wave = useMemo(() => {
    const v = data?.voice;
    if (!v || !doc) return null;
    const mid = ROW.voice / 2;
    const bw = (v.seconds / v.peaks.length) * pps;
    let d = "";
    v.peaks.forEach((p, k) => {
      const t0 = (k / v.peaks.length) * v.seconds;
      const x = X(t0 + shiftFor(doc.holds, t0));
      const h = Math.max(1, p * (ROW.voice - 12));
      d += `M${x.toFixed(1)} ${(mid - h / 2).toFixed(1)}h${Math.max(0.8, bw - 0.4).toFixed(1)}v${h.toFixed(1)}h-${Math.max(0.8, bw - 0.4).toFixed(1)}z`;
    });
    return d;
  }, [data?.voice, doc?.holds, pps]);

  // ruler ticks: pick a step that keeps labels ~70 px apart
  const step = [0.1, 0.25, 0.5, 1, 2, 5, 10, 15, 30].find((s) => s * pps >= 70) ?? 60;
  const minor = step / (step >= 1 && step !== 15 ? 5 : 2);

  if (!data) return <div className="h-full min-h-56 animate-pulse bg-panel" />;
  if (!data.spec || !doc) {
    return <div className="grid h-full min-h-40 place-items-center bg-panel px-4 text-[13px] text-faint">{data.reason ?? "No timeline for this film."}</div>;
  }

  const selScene = sel?.kind === "scene" ? scenes.find((s) => s.i === sel.i) ?? null : null;
  const selSceneN = selScene ? scenes.indexOf(selScene) : -1;
  const selCue = sel?.kind === "cue" ? doc.spec.cues[sel.i] ?? null : null;
  const selHold = sel?.kind === "hold" ? doc.holds[sel.i] ?? null : null;
  const musicId = doc.music?.track ?? data.music.track;
  const musicTrack = tracks.find((x) => x.id === musicId);
  const order = doc.spec.cues.map((c, i) => ({ i, x: X(warpOut(doc.spec, c[1])) })).sort((a, b) => a.x - b.x);
  const nextX = new Map(order.map((o, k) => [o.i, order[k + 1]?.x ?? contentW]));
  const tracksH = ROW.ruler + LANES.reduce((s, l) => s + l.h, 0);

  const status = locked
    ? { tone: "text-faint", text: data.reason ?? "Read only" }
    : data.agentRunning
      ? { tone: "text-info", text: "Agent working: editing paused" }
      : dirty
        ? { tone: "text-fg", text: "Unsaved changes" }
        : data.render?.state === "failed"
          ? { tone: "text-warn", text: `Last render failed${data.render.error ? `: ${data.render.error}` : ""}` }
          : data.edited
            ? { tone: "text-faint", text: "Your edit, saved" }
            : { tone: "text-faint", text: "Agent's version" };

  const actionsBody = (
    <>
      <span className={`hidden min-w-0 truncate text-[12px] md:block ${status.tone}`} title={status.text}>
          {dirty && <span className="mr-1.5 inline-block size-1.5 rounded-full bg-accent align-middle" />}
          {status.text}
        </span>
        <div className="ml-auto flex shrink-0 items-center gap-1.5">
          {data.edited && !locked && <button className={`${btnGhost} h-8 py-0`} onClick={reset} disabled={busy || rendering} title="Drop your timeline edits for this language">Revert to agent's</button>}
          {!locked && (
            <button className={`${dirty ? btnPrimary : btn} h-8 py-0`} onClick={() => save().then((ok) => ok && onMsg("Saved. The preview plays your timing now."))} disabled={!canSave} title="Save (⌘S)">
              {dirty ? "Save" : "Saved"}
            </button>
          )}
          {!locked && (
            <button
              className={`${!dirty && data.edited ? btnPrimary : btn} h-8 py-0`}
              onClick={render}
              disabled={busy || rendering || !data.hasVoice || data.agentRunning}
              title={!data.hasVoice ? "No voice in this film yet" : "Render this language with your timing (no agent)"}
            >
              {data.render?.state === "queued" ? (
                `Queued${data.render.position ? ` #${data.render.position}` : ""}`
              ) : rendering ? (
                <><span className="size-3 animate-spin rounded-full border-2 border-line border-t-fg" />Rendering{data.render?.stage ? ` · ${data.render.stage}` : "…"}</>
              ) : dirty ? "Save & render" : "Render"}
            </button>
          )}
        </div>
    </>
  );

  const inspectorBody = sel && (
    <div className="grid">
      <div className="sticky top-0 z-10 flex items-center gap-2 border-b border-line bg-panel px-4 py-2.5">
        {selCue && <span className="size-2.5 rounded-full" style={{ background: cueColor(selCue[0]) }} />}
        <span className="text-[13.5px] font-semibold text-fg">
          {selScene ? `Scene ${selSceneN + 1}` : selCue ? "Sound" : selHold ? "Pause" : sel.kind === "music" ? "Music" : "Add a sound"}
        </span>
        <span className="text-[12px] text-faint tnum">
          {selScene ? `${fmtTime(selScene.a)} to ${fmtTime(selScene.b)} · ${(selScene.b - selScene.a).toFixed(1)}s` : selCue ? `at ${fmtTime(warpOut(doc.spec, selCue[1]))}` : selHold ? `+${selHold.d}s at ${fmtTime(curOf(doc.holds, selHold))}` : sel.kind === "add" ? `at ${fmtTime(clock.get())}` : ""}
        </span>
        <button className={`${iconBtn} ml-auto -mr-1.5`} onClick={() => setSel(null)} title="Close (Esc)" aria-label="Close">
          <Svg>{CLOSE}</Svg>
        </button>
      </div>

      {selScene && (
        <>
          {lineFor(selSceneN) && (
            <Section title="Line">
              <p dir="auto" className="text-[14px] leading-relaxed text-fg">“{lineFor(selSceneN)}”</p>
            </Section>
          )}
          <Section title="Note for the agent" hint="what to change in this scene">
            <textarea
              rows={3}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              onKeyDown={(e) => (e.metaKey || e.ctrlKey) && e.key === "Enter" && note.trim() && send()}
              placeholder="e.g. the price is cut off, make it bigger"
              className={`${field} resize-y leading-relaxed`}
            />
            <div className="flex items-center gap-2">
              <span className="text-[11.5px] text-faint">⌘↵ to send</span>
              <button className={`${btnPrimary} ml-auto`} disabled={!note.trim() || busy} onClick={send}>Send to agent</button>
            </div>
          </Section>
          {!locked && (
            <Section title="Hold longer" hint="adds a pause in the voice after this line">
              <div className="flex gap-1.5">
                {[0.5, 1, 2].map((d) => (
                  <button key={d} className={`${btn} flex-1`} disabled={!data.hasVoice} onClick={() => addHold(Math.max(selScene.a + 0.1, selScene.b - 0.05), d)}>+{d}s</button>
                ))}
              </div>
            </Section>
          )}
          {!locked && (
            <Section title="Effect">
              {fx.open ? (
                <div className="grid gap-2">
                  <EffectPicker single value={fx.id ? [fx.id] : []} shape={shapeOf(doc.spec)} onChange={(ids) => setFx({ ...fx, id: ids[0] ?? null })} />
                  <input value={fx.text} onChange={(e) => setFx({ ...fx, text: e.target.value })} placeholder="Optional: how to use it (on the total, for the hook…)" className={field} />
                  <div className="flex justify-end gap-1.5">
                    <button className={btnGhost} onClick={() => setFx({ open: false, id: null, text: "" })}>Cancel</button>
                    <button className={btnPrimary} disabled={!fx.id || busy} onClick={sendEffect}>Send to agent</button>
                  </div>
                </div>
              ) : (
                <button className={`${btn} w-full`} onClick={() => setFx({ open: true, id: null, text: "" })}>Pick an effect for this scene…</button>
              )}
            </Section>
          )}
          {!locked && (
            <Section title="New section" hint={selSceneN === scenes.length - 1 ? "at the end" : "after this scene"}>
              {ext.open ? (
                <div className="grid gap-2">
                  <textarea rows={3} value={ext.text} onChange={(e) => setExt({ ...ext, text: e.target.value })} placeholder="What it shows and says: e.g. a quick demo of the stock alert, then the price" className={`${field} resize-y`} />
                  <div className="grid gap-1 text-[12.5px] text-dim">
                    {([["part", "Record just the new part (spliced in)"], ["full", "Re-record the whole voice"]] as const).map(([k, label]) => (
                      <label key={k} className="flex items-center gap-2">
                        <input type="radio" name="extmode" checked={ext.mode === k} onChange={() => setExt({ ...ext, mode: k })} />
                        {label}
                      </label>
                    ))}
                  </div>
                  <div className="flex justify-end gap-1.5">
                    <button className={btnGhost} onClick={() => setExt({ ...ext, open: false })}>Cancel</button>
                    <button className={btnPrimary} disabled={!ext.text.trim() || busy} onClick={sendExtend}>Send to agent</button>
                  </div>
                </div>
              ) : (
                <button className={`${btn} w-full`} onClick={() => setExt({ ...ext, open: true })}>Add a section after this…</button>
              )}
            </Section>
          )}
        </>
      )}

      {selCue && sel?.kind === "cue" && (
        <>
          <Section title="Sound">
            <button className={`${btn} w-full justify-between`} disabled={locked} onClick={() => setSwap(!swap)}>
              <span className="truncate">{soundLabel(selCue[0], sounds)}</span>
              <span className="text-faint">{swap ? "▴" : "▾"}</span>
            </button>
            {swap && !locked && (
              <SoundPicker
                value={selCue[0]}
                kinds={data.kinds}
                onClose={() => setSwap(false)}
                onPick={(k) => {
                  const i = sel.i;
                  change((x) => {
                    const c = x.spec.cues[i]!;
                    // a different recorded sound has its own loudness: start from its default gain
                    if (k !== c[0] && k.startsWith("sfx:")) c[2] = gainOf(k, c[2]);
                    c[0] = k;
                    x.spec.cues[i] = [c[0], c[1], c[2], ...(k === "pop" ? (c.slice(3) as number[]) : [])] as Cue;
                  });
                  setSwap(false);
                }}
              />
            )}
          </Section>
          <Section title="Timing" hint="or drag it on the timeline">
            <div className="flex items-center gap-1.5">
              <button className={btn} disabled={locked} onClick={() => moveCue(sel.i, warpOut(doc.spec, selCue[1]) - 0.1)}>−0.1s</button>
              <span className="flex-1 text-center text-[14px] font-medium text-fg tnum">{fmtTime(warpOut(doc.spec, selCue[1]))}</span>
              <button className={btn} disabled={locked} onClick={() => moveCue(sel.i, warpOut(doc.spec, selCue[1]) + 0.1)}>+0.1s</button>
            </div>
            <button className={btn} disabled={locked} onClick={() => moveCue(sel.i, clock.get())}>Move to playhead ({fmtTime(clock.get())})</button>
          </Section>
          <Section title="Volume">
            <div className="flex items-center gap-3">
              <input type="range" min={0} max={1.5} step={0.05} disabled={locked} value={selCue[2]} onChange={(e) => change((x) => void (x.spec.cues[sel.i]![2] = Number(e.target.value)))} className="flex-1" />
              <span className="w-9 text-right text-[13px] text-fg tnum">{selCue[2].toFixed(2)}</span>
            </div>
          </Section>
          <div className="flex gap-1.5 border-t border-line px-4 py-3.5">
            <button className={btn} onClick={() => player.current?.seek(Math.max(0, warpOut(doc.spec, selCue[1]) - 0.5))}>Play from here</button>
            {!locked && <button className={`${btnGhost} ml-auto text-warn hover:text-warn`} onClick={() => { change((x) => void x.spec.cues.splice(sel.i, 1)); setSel(null); }}>Delete</button>}
          </div>
        </>
      )}

      {selHold && sel?.kind === "hold" && (
        <Section title="Pause in the voice">
          <p className="text-[13px] text-dim">The voice stops for {selHold.d}s here; the scene before it holds longer.</p>
          {!locked && <button className={`${btn} w-fit text-warn`} onClick={() => { removeHold(sel.i); setSel(null); }}>Remove pause</button>}
        </Section>
      )}

      {sel?.kind === "music" && (
        <>
          <Section title="Track">
            <select
              disabled={locked}
              value={musicId ?? ""}
              onChange={(e) => change((x) => void (x.music = { track: e.target.value || null, gain: x.music?.gain ?? null }))}
              className={`${field} h-9`}
            >
              {!data.music.track && <option value="">Agent's track</option>}
              {tracks.filter((t) => t.enabled || t.id === musicId).map((t) => (
                <option key={t.id} value={t.id}>{t.name}{t.mood ? ` · ${t.mood.split(",")[0]}` : ""}{t.bpm ? ` · ${t.bpm} BPM` : ""}</option>
              ))}
            </select>
            {musicTrack && <button className={`${btn} w-fit`} onClick={() => listen(musicTrack)}>{listening === musicTrack.id ? "Stop" : "Listen to the drop"}</button>}
            <p className="text-[12px] text-faint">The drop (▼) lands on the film's key moment.</p>
          </Section>
          {data.music.gain != null && (
            <Section title="Level">
              <div className="flex items-center gap-3">
                <input
                  type="range"
                  min={0}
                  max={1.4}
                  step={0.05}
                  disabled={locked}
                  value={doc.music?.gain ?? data.music.gain}
                  onChange={(e) => change((x) => void (x.music = { track: x.music?.track ?? null, gain: Number(e.target.value) }))}
                  className="flex-1"
                />
                <span className="w-9 text-right text-[13px] text-fg tnum">{(doc.music?.gain ?? data.music.gain).toFixed(2)}</span>
              </div>
            </Section>
          )}
        </>
      )}

      {sel?.kind === "add" && !locked && (
        <div className="p-3">
          <SoundPicker
            value={null}
            kinds={data.kinds}
            onClose={() => setSel(null)}
            onPick={(k) => {
              const at = r2(warpIn(doc.spec, clock.get()));
              change((x) => void x.spec.cues.push([k, at, gainOf(k)]));
              setSel({ kind: "cue", i: doc.spec.cues.length });
            }}
          />
        </div>
      )}
    </div>
  );

  const idleBody = (
    <div className="grid">
      <div className="border-b border-line px-4 py-3">
        <h2 className="text-[13.5px] font-semibold text-fg">Scenes</h2>
        <p className="mt-0.5 text-[12px] leading-relaxed text-faint">Click a scene, a sound or the music to edit it. Drag scene edges and sounds on the timeline.</p>
      </div>
      <ol className="grid gap-px p-2">
        {scenes.map((s, k) => (
          <li key={s.i}>
            <button
              onClick={() => {
                setSel({ kind: "scene", i: s.i });
                player.current?.seek(s.a + 0.01);
              }}
              className="grid w-full grid-cols-[22px_minmax(0,1fr)_auto] items-baseline gap-2 rounded-md px-2 py-2 text-left hover:bg-raise"
            >
              <span className="text-[11.5px] text-faint tnum">{k + 1}</span>
              <span dir="auto" className="line-clamp-2 text-[12.5px] leading-snug text-fg">{lineFor(k) ?? "Scene"}</span>
              <span className="text-[11px] text-faint tnum">{(s.b - s.a).toFixed(1)}s</span>
            </button>
          </li>
        ))}
      </ol>
      <div className="mt-2 border-t border-line px-4 py-3 text-[11.5px] leading-relaxed text-faint">
        <div className="mb-1 font-semibold uppercase tracking-wide">Shortcuts</div>
        Space play · ← → 1s (⇧ 0.1s) · ⌘Z undo · ⌘S save · ⌫ delete · Esc deselect · ⌘ + scroll zoom
      </div>
    </div>
  );

  return (
    <div className="flex h-full min-h-0 flex-col bg-panel">
      {/* toolbar */}
      <div className="flex h-10 shrink-0 items-center gap-1 border-b border-line bg-ink px-2">
        <button className={iconBtn} onClick={() => player.current?.toggle()} title="Play / pause (Space)" aria-label={playing ? "Pause" : "Play"}>
          <svg viewBox="0 0 20 20" className="size-[17px]" fill="currentColor" aria-hidden>{playing ? PAUSE : PLAY}</svg>
        </button>
        <span ref={timecode} className="w-[104px] text-[12.5px] text-fg tnum" />
        <span className="mx-1 h-5 w-px bg-line" />
        <button className={iconBtn} onClick={undo} disabled={!past.length || locked} title="Undo (⌘Z)" aria-label="Undo"><Svg>{UNDO}</Svg></button>
        <button className={iconBtn} onClick={redo} disabled={!future.length || locked} title="Redo (⇧⌘Z)" aria-label="Redo"><Svg>{REDO}</Svg></button>
        <span className="mx-1 h-5 w-px bg-line" />
        <button className={iconBtn} onClick={() => zoomBy(1 / 1.5)} disabled={zoom <= 1} title="Zoom out (⌘−, or ⌘ + scroll)" aria-label="Zoom out"><Svg>{ZOOM_OUT}</Svg></button>
        <button className={iconBtn} onClick={() => zoomBy(1.5)} disabled={zoom >= 40} title="Zoom in (⌘=, or ⌘ + scroll)" aria-label="Zoom in"><Svg>{ZOOM_IN}</Svg></button>
        <button className={iconBtn} onClick={() => setZoom(1)} disabled={zoom === 1} title="Fit the whole film" aria-label="Fit"><Svg>{FIT}</Svg></button>
        {!locked && (
          <>
            <span className="mx-1 h-5 w-px bg-line" />
            <button className={`${btnGhost} h-8 py-0`} onClick={() => setSel(sel?.kind === "add" ? null : { kind: "add" })} title="Add a sound at the playhead">
              <Svg>{PLUS}</Svg>Sound
            </button>
          </>
        )}
      </div>

      {/* tracks */}
      <div className="flex min-h-0 flex-1 overflow-y-auto thin-scroll">
        <div className="w-[76px] shrink-0 border-r border-line bg-ink" style={{ height: tracksH }}>
          <div style={{ height: ROW.ruler }} className="border-b border-line" />
          {LANES.map((l) => (
            <div key={l.key} style={{ height: l.h }} className="flex items-center border-b border-line px-3 text-[10.5px] font-semibold uppercase tracking-[0.06em] text-faint last:border-b-0">
              {l.label}
            </div>
          ))}
        </div>
        <div
          ref={scroller}
          className="relative min-w-0 flex-1 overflow-x-auto overflow-y-hidden bg-[#111113] thin-scroll"
          style={{ height: tracksH }}
          onPointerMove={onDragMove}
          onPointerUp={endDrag}
          onPointerCancel={endDrag}
        >
          <div className="relative" style={{ width: contentW, height: tracksH }}>
            {/* ruler */}
            <div className="relative cursor-ew-resize touch-none border-b border-line bg-ink" style={{ height: ROW.ruler }} onPointerDown={onRulerDown} onPointerMove={onRulerMove} onPointerUp={onRulerUp} onPointerCancel={onRulerUp}>
              {Array.from({ length: Math.floor(T / minor) + 1 }, (_, k) => r2(k * minor)).map((s) => {
                const major = Math.abs(s / step - Math.round(s / step)) < 1e-6;
                return (
                  <span key={s} className={`absolute bottom-0 border-l ${major ? "h-2.5 border-dim/60" : "h-1.5 border-line"}`} style={{ left: X(s) }}>
                    {major && <span className="absolute -top-[15px] left-1 whitespace-nowrap text-[10.5px] text-faint tnum">{step < 1 ? s.toFixed(step < 0.5 ? 2 : 1) : fmtTime(s).replace(/\.0$/, "")}</span>}
                  </span>
                );
              })}
              {hint && (
                <span className="pointer-events-none absolute top-1 z-30 -translate-x-1/2 rounded bg-accent px-1.5 text-[10.5px] font-semibold text-[#1a0d07] tnum" style={{ left: hint.x }}>{hint.text}</span>
              )}
            </div>

            {/* scenes */}
            <div className="relative border-b border-line" style={{ height: ROW.scenes }} onClick={onLaneClick}>
              {scenes.map((s, k) => {
                const on = sel?.kind === "scene" && sel.i === s.i;
                const w = Math.max(4, (s.b - s.a) * pps - 2);
                return (
                  <button
                    key={s.i}
                    onClick={(e) => {
                      e.stopPropagation();
                      setSel(on ? null : { kind: "scene", i: s.i });
                      player.current?.seek(s.a + 0.01);
                    }}
                    className={`absolute top-1.5 bottom-1.5 overflow-hidden rounded-md px-2 text-left leading-tight transition-colors ${on ? "bg-accent/15 ring-2 ring-inset ring-accent" : "bg-raise ring-1 ring-inset ring-white/[0.05] hover:bg-[#28282c]"}`}
                    style={{ left: X(s.a) + 1, width: w }}
                    title={`${lineFor(k) ?? `Scene ${k + 1}`} · ${fmt(s.a)} to ${fmt(s.b)}`}
                  >
                    {w > 22 && (
                      <>
                        <span className="flex items-center gap-1.5 truncate pt-1 text-[12px] font-medium text-fg">
                          <span className={`tnum ${on ? "text-accent" : "text-faint"}`}>{k + 1}</span>
                          <span dir="auto" className="truncate">{lineFor(k) ?? "Scene"}</span>
                        </span>
                        <span className="block text-[10.5px] text-faint tnum">{(s.b - s.a).toFixed(1)}s</span>
                      </>
                    )}
                  </button>
                );
              })}
              {!locked &&
                doc.spec.WARP.map(([x], i) =>
                  i === 0 ? null : (
                    <span
                      key={`e${i}`}
                      onPointerDown={startDrag("edge", i, x)}
                      onClick={(e) => e.stopPropagation()}
                      className="group/edge absolute top-0 bottom-0 z-10 w-3 -translate-x-1/2 cursor-ew-resize touch-none"
                      style={{ left: X(x) }}
                      title="Drag to move this scene change against the voice"
                    >
                      <span className="absolute inset-y-3 left-1/2 w-[3px] -translate-x-1/2 rounded-full bg-transparent transition-colors group-hover/edge:bg-accent" />
                    </span>
                  ),
                )}
            </div>

            {/* voice */}
            <div className="relative border-b border-line" style={{ height: ROW.voice }} onClick={onLaneClick}>
              {wave ? (
                <svg className="pointer-events-none absolute inset-0" width={contentW} height={ROW.voice} aria-hidden>
                  <path d={wave} fill="var(--color-info)" opacity={0.55} />
                </svg>
              ) : (
                <span className="absolute inset-y-0 left-3 flex items-center text-[12px] text-faint">No voice in this film yet</span>
              )}
              {doc.holds.map((h, i) => {
                const on = sel?.kind === "hold" && sel.i === i;
                return (
                  <button
                    key={i}
                    onClick={(e) => {
                      e.stopPropagation();
                      setSel({ kind: "hold", i });
                    }}
                    className={`absolute top-1.5 bottom-1.5 rounded text-[10.5px] font-semibold text-hot ${on ? "bg-hot/30 ring-2 ring-hot" : "bg-[repeating-linear-gradient(135deg,rgb(242_161_74/0.22)_0_4px,transparent_4px_8px)] ring-1 ring-hot/60"}`}
                    style={{ left: X(curOf(doc.holds, h)), width: Math.max(6, h.d * pps) }}
                    title={`Pause +${h.d}s`}
                  >
                    {h.d * pps > 34 ? `+${h.d}s` : ""}
                  </button>
                );
              })}
            </div>

            {/* sounds */}
            <div className="relative border-b border-line" style={{ height: ROW.sounds }} onClick={onLaneClick}>
              {doc.spec.cues.map((c, i) => {
                const on = sel?.kind === "cue" && sel.i === i;
                const x = X(warpOut(doc.spec, c[1]));
                const w = Math.max(10, Math.min(130, (nextX.get(i) ?? contentW) - x - 3));
                const color = cueColor(c[0]);
                return (
                  <span
                    key={i}
                    onPointerDown={locked ? undefined : startDrag("cue", i, warpOut(doc.spec, c[1]))}
                    onClick={(e) => {
                      e.stopPropagation();
                      setSel({ kind: "cue", i });
                    }}
                    className={`absolute top-2 z-10 flex h-6 items-center overflow-hidden rounded-r-md border-l-2 pl-1.5 pr-1 text-[11px] font-medium text-fg touch-none ${locked ? "cursor-pointer" : "cursor-grab active:cursor-grabbing"} ${on ? "ring-2 ring-accent" : ""}`}
                    style={{ left: x, width: w, borderColor: color, background: `color-mix(in srgb, ${color} ${Math.round(18 + Math.min(1, c[2]) * 22)}%, transparent)` }}
                    title={`${soundLabel(c[0], sounds)} · ${fmtTime(warpOut(doc.spec, c[1]))} · volume ${c[2]}`}
                  >
                    {w > 30 && <span className="truncate">{soundLabel(c[0], sounds)}</span>}
                  </span>
                );
              })}
            </div>

            {/* music */}
            <div className="relative" style={{ height: ROW.music }} onClick={onLaneClick}>
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  setSel(sel?.kind === "music" ? null : { kind: "music" });
                }}
                className={`absolute top-1.5 bottom-1.5 flex items-center overflow-hidden rounded-md bg-go/10 px-2.5 text-left text-[11.5px] text-go ${sel?.kind === "music" ? "ring-2 ring-inset ring-accent" : "ring-1 ring-inset ring-go/25 hover:bg-go/15"}`}
                style={{ left: X(0), width: T * pps }}
                title="Music: click to change the track or its level"
              >
                <span className="truncate font-medium">{musicTrack ? `${musicTrack.name}${musicTrack.bpm ? ` · ${musicTrack.bpm} BPM` : ""}` : musicId ?? "Agent's track"}</span>
              </button>
              {doc.spec.dropD != null && (
                <span className="pointer-events-none absolute top-0 bottom-0 w-px -translate-x-1/2 bg-go" style={{ left: X(warpOut(doc.spec, doc.spec.dropD)) }} title="Music drop">
                  <span className="absolute -left-[5px] -top-0.5 text-[10px] leading-none text-go">▼</span>
                </span>
              )}
            </div>

            {/* playhead */}
            <div ref={playhead} className="pointer-events-none absolute left-0 top-0 z-20 h-full w-0">
              <span className="absolute -left-px top-0 h-full w-0.5 bg-accent" />
              <span className="absolute -left-[6px] top-0 h-3 w-3 rounded-b-sm bg-accent [clip-path:polygon(0_0,100%_0,100%_60%,50%_100%,0_60%)]" />
            </div>
          </div>
        </div>
      </div>

      {inspector && createPortal(sel ? inspectorBody : idleBody, inspector)}
      {actions && createPortal(actionsBody, actions)}
    </div>
  );

  async function sendExtend() {
    if (!selScene || !ext.text.trim()) return;
    const k = scenes.indexOf(selScene);
    const last = k === scenes.length - 1;
    setBusy(true);
    try {
      await onNote(
        `Add a new section ${last ? "at the end, before the end card" : `after scene ${k + 1} (it ends at ${fmt(selScene.b)}${lineFor(k) ? `, line "${lineFor(k)}"` : ""})`}: ${ext.text.trim()}`,
        { extend: ext.mode },
      );
      setExt({ open: false, text: "", mode: ext.mode });
    } finally {
      setBusy(false);
    }
  }

  async function sendEffect() {
    if (!selScene || !fx.id) return;
    const k = scenes.indexOf(selScene);
    const e = catalog?.effects.find((x) => x.id === fx.id);
    setBusy(true);
    try {
      await onNote(`Scene ${k + 1} (${fmt(selScene.a)} to ${fmt(selScene.b)}${lineFor(k) ? `, line "${lineFor(k)}"` : ""}): use the VFX catalog effect \`${fx.id}\`${e ? ` (${e.name})` : ""} here${fx.text.trim() ? `: ${fx.text.trim()}` : ""}. Inline it (vfx-inline) and add it to SPEC.vfx.`);
      setFx({ open: false, id: null, text: "" });
    } finally {
      setBusy(false);
    }
  }

  async function send() {
    if (!selScene || !note.trim()) return;
    const k = scenes.indexOf(selScene);
    setBusy(true);
    try {
      await onNote(`Scene ${k + 1} (${fmt(selScene.a)} to ${fmt(selScene.b)}${lineFor(k) ? `, line "${lineFor(k)}"` : ""}): ${note.trim()}`);
      setNote("");
    } finally {
      setBusy(false);
    }
  }
}
