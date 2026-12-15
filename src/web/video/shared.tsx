import { useEffect, useRef, useState } from "react";

// Languages come from the registry (/api/video/languages). LABEL / LANG_NAME read the loaded list.
export type Lang = string;
export type Language = { code: string; name: string; label: string; rtl: boolean; wordsPerSec: number; voice: string | null; voiceId?: string | null; guide: string; sort: number };

// ElevenLabs on demand: is the key set (server side), and the account's voices.
export type ElevenVoice = { id: string; name: string; category: string | null; labels: Record<string, string>; previewUrl: string | null };
export type ElevenStatus = { configured: boolean; model: string; quota: { used: number; limit: number; resetAt: number | null } | null };
let elevenStatus: Promise<ElevenStatus> | null = null;
export function useEleven(refresh = 0) {
  const [st, setSt] = useState<ElevenStatus | null>(null);
  useEffect(() => {
    if (!elevenStatus || refresh) elevenStatus = fetch("/api/video/eleven").then((r) => r.json());
    elevenStatus.then(setSt).catch(() => setSt({ configured: false, model: "", quota: null }));
  }, [refresh]);
  return st;
}
export async function generateVoice(id: string, lang: string) {
  const res = await fetch(`/api/video/${id}/voice/${lang}/generate`, { method: "POST" });
  const b = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(b.error ?? `HTTP ${res.status}`);
  return b as { ok: true; chars: number; complete: boolean; run: { started: boolean } | null };
}
let registry: Language[] = [
  { code: "en", name: "English", label: "EN", rtl: false, wordsPerSec: 2.6, voice: null, voiceId: null, guide: "", sort: 10 },
  { code: "fr", name: "French", label: "FR", rtl: false, wordsPerSec: 2.5, voice: null, guide: "", sort: 20 },
  { code: "dar", name: "Darija", label: "DARIJA", rtl: false, wordsPerSec: 2.2, voice: null, guide: "", sort: 30 },
];
const listeners = new Set<() => void>();
export function setLanguages(l: Language[]) {
  if (!l.length || JSON.stringify(l) === JSON.stringify(registry)) return;
  registry = l;
  for (const f of listeners) f();
}
let loading: Promise<void> | null = null;
export function loadLanguages(force = false) {
  if (!loading || force)
    loading = fetch("/api/video/languages")
      .then((r) => r.json())
      .then((l: Language[]) => setLanguages(l))
      .catch(() => {});
  return loading;
}
export function useLanguages(): Language[] {
  const [, bump] = useState(0);
  useEffect(() => {
    const f = () => bump((n) => n + 1);
    listeners.add(f);
    loadLanguages();
    return () => void listeners.delete(f);
  }, []);
  return registry;
}
const find = (c: string) => registry.find((l) => l.code === c);
// short chip text: the code in capitals (EN, FR, DAR, AR, PT-BR)
export const LABEL = new Proxy({} as Record<string, string>, { get: (_, c: string) => c.toUpperCase() });
export const LANG_NAME = new Proxy({} as Record<string, string>, { get: (_, c: string) => find(c)?.name ?? c.toUpperCase() });
export const isRtl = (c: string) => !!find(c)?.rtl;

export type Video = {
  id: string;
  aspect: Aspect | null;
  source_video: string | null;
  length: Length | null;
  pace: Pace | null;
  project_id: string;
  day: string;
  pillar: number;
  mode: string;
  feature: string;
  business_type: string | null;
  angle: string;
  hook_en: string;
  hook_fr: string;
  hook_dar: string;
  hooks: Record<string, string>;
  status: string;
  fail_reason: string | null;
  attempts: number;
  ready_dir: string | null;
  langs: Lang[];
  renders: Record<string, string>;
  voices: Partial<Record<Lang, boolean>>;
  films: Partial<Record<Lang, boolean>>;
  directed: boolean;
  missingVoice: string[];
  scriptsPath: string;
  hasScripts: boolean;
  created_at: string;
  updated_at: string;
};

export const STAGES = [
  { key: "script", label: "Script", statuses: ["idea", "scripted"] },
  { key: "voice", label: "Voices", statuses: ["waiting_voice"] },
  { key: "render", label: "Render", statuses: ["rendering"] },
  { key: "ready", label: "Ready", statuses: ["ready_to_post"] },
  { key: "posted", label: "Posted", statuses: ["posted"] },
] as const;

export const STATUS: Record<string, { label: string; tone: string; dot: string }> = {
  idea: { label: "Idea", tone: "bg-raise text-dim", dot: "bg-faint" },
  scripted: { label: "Scripted", tone: "bg-raise text-fg", dot: "bg-dim" },
  waiting_voice: { label: "Needs voice", tone: "bg-hot/15 text-hot", dot: "bg-hot" },
  rendering: { label: "Rendering", tone: "bg-info/15 text-info", dot: "bg-info" },
  ready_to_post: { label: "Ready to post", tone: "bg-go/15 text-go", dot: "bg-go" },
  posted: { label: "Posted", tone: "bg-go/10 text-go/80", dot: "bg-go/70" },
  failed: { label: "Failed", tone: "bg-warn/15 text-warn", dot: "bg-warn" },
  archived: { label: "Archived", tone: "bg-raise text-faint", dot: "bg-line" },
};

export const MODE: Record<string, { label: string; style: React.CSSProperties }> = {
  stock: { label: "Stock", style: { background: "#E8772E" } },
  hospitality: { label: "Hospitality", style: { background: "#0E8B8B" } },
  hybrid: { label: "Hybrid", style: { background: "linear-gradient(135deg,#E8772E 50%,#0E8B8B 50%)" } },
  brand: { label: "Brand", style: { background: "radial-gradient(circle at 30% 30%,#E8772E,#0e1116 70%)" } },
};

export const PILLAR: Record<number, string> = {
  1: "Pain point",
  2: "Before / after",
  3: "Feature demo",
  4: "Use case",
  5: "Build in public",
  6: "Business tip",
};

export const btn =
  "inline-flex items-center justify-center gap-1.5 rounded-lg border border-line bg-panel px-3 py-1.5 text-[13px] font-medium text-fg shadow-[0_1px_0_rgb(0_0_0/0.05)] transition-colors hover:bg-ink disabled:pointer-events-none disabled:opacity-40";
export const btnPrimary =
  "inline-flex items-center justify-center gap-1.5 rounded-lg bg-fg px-3 py-1.5 text-[13px] font-semibold text-panel shadow-[inset_0_-1px_0_rgb(0_0_0/0.3)] transition hover:bg-fg/85 disabled:pointer-events-none disabled:opacity-40";
export const btnGhost = "inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[13px] text-dim transition-colors hover:bg-raise hover:text-fg disabled:opacity-40";

export function StatusChip({ status, className = "" }: { status: string; className?: string }) {
  const s = STATUS[status] ?? { label: status, tone: "bg-raise text-dim", dot: "bg-faint" };
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[11.5px] font-medium ${s.tone} ${className}`}>
      <span className={`size-1.5 rounded-full ${s.dot}`} />
      {s.label}
    </span>
  );
}

export function ModeDot({ mode, className = "size-2.5" }: { mode: string; className?: string }) {
  const m = MODE[mode];
  return <span title={m?.label ?? mode} className={`inline-block shrink-0 rounded-full ring-1 ring-black/10 ${className}`} style={m?.style ?? { background: "#78726b" }} />;
}

// Sync copy so it runs inside the click gesture (works over plain http on Tailscale too).
export function copyText(text: string) {
  if (navigator.clipboard && window.isSecureContext) return navigator.clipboard.writeText(text);
  const ta = document.createElement("textarea");
  ta.value = text;
  ta.style.position = "fixed";
  ta.style.opacity = "0";
  document.body.appendChild(ta);
  ta.select();
  document.execCommand("copy");
  document.body.removeChild(ta);
  return Promise.resolve();
}

export function CopyButton({ text, label = "Copy", className = btn }: { text: string; label?: string; className?: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      className={className}
      onClick={() =>
        copyText(text).then(() => {
          setDone(true);
          setTimeout(() => setDone(false), 1400);
        })
      }
    >
      {done ? "Copied ✓" : label}
    </button>
  );
}

export async function uploadVoice(id: string, lang: Lang, file: File) {
  const fd = new FormData();
  fd.append("file", file);
  const res = await fetch(`/api/video/${id}/voice/${lang}`, { method: "POST", body: fd });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error ?? `HTTP ${res.status}`);
  return body as { ok: true; complete: boolean; run: { started: boolean; reason: string } | null };
}

// "abc-20261213-08_fr.mp3" -> { id, lang } (any project prefix)
export function voiceName(name: string): { id: string; lang: Lang } | null {
  const m = name.match(/^([a-z0-9]{2,6}-\d{8}-\d+)_([a-z]{2,3}(?:-[a-z0-9]{2,8})?)\.mp3$/i);
  return m ? { id: m[1]!, lang: m[2]!.toLowerCase() as Lang } : null;
}

export const VOICE_OPEN = ["idea", "scripted", "waiting_voice", "failed"];

type FilmWin = Window & { seek?: (t: number) => Promise<void>; ready?: boolean };

// The live film at one moment (the hook). No pointer events, never focused. Heavy: desktop hover only.
function LiveThumb({ id, lang, at, aspect }: { id: string; lang: Lang; at: number; aspect?: Aspect | null }) {
  const dim = ASPECTS[aspect ?? "9:16"];
  const box = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(0);
  const [ready, setReady] = useState(false);
  const ref = (el: HTMLDivElement | null) => {
    box.current = el;
    if (el && !w) setW(el.clientWidth);
  };
  const onLoad = (e: React.SyntheticEvent<HTMLIFrameElement>) => {
    const win = e.currentTarget.contentWindow as FilmWin | null;
    let tries = 0;
    const wait = () => {
      if (win?.ready && win.seek) win.seek(at).then(() => setReady(true));
      else if (tries++ < 80) setTimeout(wait, 100);
    };
    wait();
  };
  const scale = w / dim.w;
  return (
    <div ref={ref} className="absolute inset-0 overflow-hidden">
      {w > 0 && (
        <iframe
          title={id}
          tabIndex={-1}
          src={`/api/video/${id}/film/${lang}/film.html?render=1`}
          onLoad={onLoad}
          className={`transition-opacity duration-500 ${ready ? "opacity-100" : "opacity-0"}`}
          style={{ width: dim.w, height: dim.h, transform: `scale(${scale})`, transformOrigin: "0 0", border: 0, pointerEvents: "none" }}
        />
      )}
    </div>
  );
}

const canHover = typeof window !== "undefined" && !!window.matchMedia?.("(hover: hover) and (pointer: fine)").matches;

// Card thumbnail: a static JPEG poster (/api/video/poster), lazy. `v` = cache key that changes with the film
// (the ETag revalidation covers the rest). Poster missing or still building: the hook text, retried a few times.
// Desktop only: hovering the card (closest link) for 300 ms swaps in the live film.
export function Thumb({ id, lang, at = 1.4, aspect, hook, v = "" }: { id: string; lang: Lang; at?: number; aspect?: Aspect | null; hook?: string; v?: string }) {
  const box = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<"load" | "ok" | "fail">("load");
  const [retry, setRetry] = useState(0);
  const [live, setLive] = useState(false);
  useEffect(() => {
    setState("load");
    setRetry(0);
  }, [id, lang, v]);
  useEffect(() => {
    if (state !== "fail" || retry >= 5) return;
    const t = setTimeout(() => setRetry((n) => n + 1), 5000 * 2 ** retry);
    return () => clearTimeout(t);
  }, [state, retry]);
  useEffect(() => {
    const el = box.current;
    const host = el?.closest("a") ?? el?.parentElement;
    if (!canHover || !host) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const enter = () => (timer = setTimeout(() => setLive(true), 300));
    const leave = () => {
      clearTimeout(timer);
      setLive(false);
    };
    host.addEventListener("mouseenter", enter);
    host.addEventListener("mouseleave", leave);
    return () => {
      leave();
      host.removeEventListener("mouseenter", enter);
      host.removeEventListener("mouseleave", leave);
    };
  }, []);
  const src = `/api/video/poster/${id}/${lang}?v=${encodeURIComponent(v)}${retry ? `&r=${retry}` : ""}`;
  return (
    <div ref={box} className="absolute inset-0 overflow-hidden">
      {state !== "fail" && (
        <img
          key={src}
          src={src}
          alt=""
          loading="lazy"
          decoding="async"
          draggable={false}
          onLoad={() => setState("ok")}
          onError={() => setState("fail")}
          className={`absolute inset-0 size-full object-cover transition-opacity duration-300 ${state === "ok" ? "opacity-100" : "opacity-0"}`}
        />
      )}
      {state === "load" && <div className="absolute inset-0 animate-pulse bg-raise/60" />}
      {state === "fail" && (
        <div dir="auto" className="absolute inset-0 grid place-items-center bg-raise px-4 text-center text-[12.5px] font-medium leading-snug text-dim">
          <span className="line-clamp-5">{hook || id}</span>
        </div>
      )}
      {live && <LiveThumb id={id} lang={lang} at={at} aspect={aspect} />}
    </div>
  );
}

// Drop zone for one language's voice file (drag or click).
export function VoiceDrop({ id, lang, has, onDone, compact = false }: { id: string; lang: Lang; has: boolean; onDone: (msg: string) => void; compact?: boolean }) {
  const [over, setOver] = useState(false);
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const send = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true);
    try {
      const r = await uploadVoice(id, lang, file);
      onDone(r.run?.started ? `${LANG_NAME[lang]} voice saved. All voices are in: rendering started.` : r.complete ? `${LANG_NAME[lang]} voice saved. All voices are in: renders on the next run.` : `${LANG_NAME[lang]} voice saved`);
    } catch (e) {
      onDone(`${LANG_NAME[lang]}: ${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div
      role="button"
      tabIndex={0}
      onClick={() => input.current?.click()}
      onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && input.current?.click()}
      onDragOver={(e) => {
        e.preventDefault();
        e.stopPropagation();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        e.stopPropagation();
        setOver(false);
        send(e.dataTransfer.files[0]);
      }}
      className={`grid cursor-pointer place-items-center rounded-xl border border-dashed text-center transition-colors ${compact ? "px-3 py-2.5" : "px-4 py-7"} ${over ? "border-info bg-info/10" : "border-line hover:border-dim hover:bg-panel"}`}
    >
      <input ref={input} type="file" accept="audio/mpeg,.mp3" className="hidden" onChange={(e) => send(e.target.files?.[0])} />
      <div className="text-[13.5px] font-medium text-fg">{busy ? "Uploading…" : has ? "Replace the mp3" : "Drop the mp3 here"}</div>
      {!compact && <div className="mt-1 text-[12px] text-faint">or click to choose · {id}_{lang}.mp3</div>}
    </div>
  );
}

export type ProjectSummary = { id: string; name: string; prefix: string; enabled: boolean; perDay: number; langs: Lang[]; hasBrief: boolean; accent: string | null; hasLogo: boolean; made: number; length: Length; pace: Pace; aspect: Aspect };
export type Brief = { id: number; projectId: string; kind: "make" | "brainstorm"; text: string; count: number; langs: Lang[] | null; length: Length | null; pace: Pace | null; aspect: Aspect | null; status: string; note: string | null; createdAt: string; doneAt: string | null };
export type Idea = { id: number; projectId: string; briefId: number | null; title: string; hook: string | null; angle: string | null; pillar: number | null; why: string | null; status: string; videoId: string | null; length: Length | null; pace: Pace | null; aspect: Aspect | null; createdAt: string };

export function ProjectDot({ accent, className = "size-2.5" }: { accent: string | null; className?: string }) {
  return <span className={`inline-block shrink-0 rounded-full ring-1 ring-black/10 ${className}`} style={{ background: accent ?? "#78726b" }} />;
}

// Length and pace presets (mirror of src/server/video/format.ts).
export const LENGTHS = {
  short: { label: "Short", range: "15-20 s" },
  standard: { label: "Standard", range: "25-35 s" },
  long: { label: "Long", range: "40-55 s" },
  extended: { label: "Extended", range: "60-90 s" },
} as const;
export const PACES = {
  calm: { label: "Calm", hint: "Room to breathe: a new thing every 3-4 s, long holds, softer voice" },
  balanced: { label: "Balanced", hint: "A new thing every 2-3 s, every screen readable" },
  punchy: { label: "Punchy", hint: "Fast cuts on the beat, quicker voice" },
} as const;
export type Length = keyof typeof LENGTHS;
export type Pace = keyof typeof PACES;

export function formatLabel(length: Length | null | undefined, pace: Pace | null | undefined) {
  if (!length && !pace) return null;
  return `${length ? LENGTHS[length].range : "15-30 s"} · ${pace ? PACES[pace].label : "Balanced"}`;
}

// Two compact segmented rows. `size="sm"` for the prompt bar, default for forms.
export function FormatPicker({ length, pace, onChange, size = "md", keepFocus }: { length: Length; pace: Pace; onChange: (f: { length: Length; pace: Pace }) => void; size?: "sm" | "md"; keepFocus?: boolean }) {
  const md = size === "md";
  const seg = (on: boolean) =>
    `rounded-md font-medium transition-colors ${md ? "px-3 py-1.5 text-[13px]" : "px-2 py-0.5 text-[12px]"} ${on ? "bg-panel text-fg shadow-[0_1px_2px_rgb(0_0_0/0.08)]" : "text-dim hover:text-fg"}`;
  const hold = keepFocus ? (e: React.MouseEvent) => e.preventDefault() : undefined;
  return (
    <span className={`flex flex-wrap items-center ${md ? "gap-2" : "gap-1.5"}`}>
      <span className="inline-flex rounded-lg bg-ink p-0.5 ring-1 ring-line" role="group" aria-label="Length">
        {(Object.keys(LENGTHS) as Length[]).map((k) => (
          <button key={k} type="button" onMouseDown={hold} onClick={() => onChange({ length: k, pace })} className={seg(length === k)} title={LENGTHS[k].range}>
            {md ? <>{LENGTHS[k].label} <span className="font-normal text-faint">{LENGTHS[k].range}</span></> : LENGTHS[k].range.replace(" s", "s")}
          </button>
        ))}
      </span>
      <span className="inline-flex rounded-lg bg-ink p-0.5 ring-1 ring-line" role="group" aria-label="Pace">
        {(Object.keys(PACES) as Pace[]).map((k) => (
          <button key={k} type="button" onMouseDown={hold} onClick={() => onChange({ length, pace: k })} className={seg(pace === k)} title={PACES[k].hint}>
            {PACES[k].label}
          </button>
        ))}
      </span>
    </span>
  );
}

// Video shapes (mirror of ASPECTS in src/server/video/format.ts).
export const ASPECTS = {
  "9:16": { label: "Vertical", w: 1080, h: 1920, for: "Reels, TikTok, Shorts" },
  "4:5": { label: "Portrait", w: 1080, h: 1350, for: "Instagram and Facebook feed" },
  "1:1": { label: "Square", w: 1080, h: 1080, for: "Feeds, LinkedIn" },
  "16:9": { label: "Landscape", w: 1920, h: 1080, for: "YouTube, LinkedIn, websites" },
} as const;
export type Aspect = keyof typeof ASPECTS;
export const aspectRatio = (a: Aspect | null | undefined) => `${ASPECTS[a ?? "9:16"].w} / ${ASPECTS[a ?? "9:16"].h}`;

function ShapeIcon({ a, on }: { a: Aspect; on: boolean }) {
  const { w, h } = ASPECTS[a];
  const k = 14 / Math.max(w, h);
  return (
    <span className="grid size-4 place-items-center" aria-hidden>
      <span className={`block rounded-[2px] border-[1.5px] ${on ? "border-fg" : "border-faint"}`} style={{ width: w * k, height: h * k }} />
    </span>
  );
}

// Shape picker: one segmented row with little frames. `multi` = pick several (make other shapes).
export function AspectPicker({ value, onChange, size = "md", keepFocus, disabled = [] }: { value: Aspect; onChange: (a: Aspect) => void; size?: "sm" | "md"; keepFocus?: boolean; disabled?: Aspect[] }) {
  const md = size === "md";
  const hold = keepFocus ? (e: React.MouseEvent) => e.preventDefault() : undefined;
  return (
    <span className="inline-flex rounded-lg bg-ink p-0.5 ring-1 ring-line" role="group" aria-label="Shape">
      {(Object.keys(ASPECTS) as Aspect[]).map((k) => {
        const on = value === k;
        return (
          <button
            key={k}
            type="button"
            disabled={disabled.includes(k)}
            onMouseDown={hold}
            onClick={() => onChange(k)}
            title={`${ASPECTS[k].label} ${k} · ${ASPECTS[k].w}×${ASPECTS[k].h} · ${ASPECTS[k].for}`}
            className={`flex items-center gap-1.5 rounded-md font-medium transition-colors disabled:opacity-35 ${md ? "px-2.5 py-1.5 text-[13px]" : "px-1.5 py-0.5 text-[12px]"} ${on ? "bg-panel text-fg shadow-[0_1px_2px_rgb(0_0_0/0.08)]" : "text-dim hover:text-fg"}`}
          >
            <ShapeIcon a={k} on={on} />
            {md ? <>{ASPECTS[k].label} <span className="font-normal text-faint">{k}</span></> : k}
          </button>
        );
      })}
    </span>
  );
}
