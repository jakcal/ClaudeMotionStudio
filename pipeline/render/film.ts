// A film folder and its render settings. The source of truth is film.html's SPEC block
// (`/*SPEC*/` then `const SPEC={...};` + newline). Films made before the TypeScript renderer also carry
// render.py / audio.py copies: their settings fill in what SPEC does not say (they are never run).
//   frames : T from SPEC (else render.py); FPS, SUB, SHUTTER, CUTS, DRAFT_SCALE from render.py, else SPEC, else defaults
//   canvas : SPEC.W x SPEC.H, else 1080x1920
//   audio  : T, WARP, cues, dropD from SPEC; dropSong / musicLevel from SPEC, else audio.py (DROP_SONG, music gain), else defaults
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

export const ROOT = resolve(import.meta.dir, "../..");

// ffmpeg / ffprobe: vendor/bin (linked from node_modules by ./setup), else PATH.
export const bin = (name: "ffmpeg" | "ffprobe") => {
  const v = resolve(ROOT, "vendor/bin", name);
  return existsSync(v) ? v : name;
};

// Sound effect kinds the mixer synthesizes (audio.ts): SPEC.cues = [kind, design s, gain, ...args].
export const CUE_KINDS = ["whoosh", "rise", "pop", "tick", "thump"] as const;

export type Cue = [string, number, number, ...number[]];
export type Spec = Record<string, unknown> & { T?: number; W?: number; H?: number; WARP?: [number, number][]; cues?: Cue[]; dropD?: number };

export type Film = {
  dir: string;
  spec: Spec | null;
  W: number;
  H: number;
  FPS: number;
  T: number; // frames
  SUB: number;
  SHUTTER: number;
  CUTS: number[];
  DRAFT_SCALE: number;
  audio: {
    T: number;
    WARP: [number, number][];
    cues: Cue[];
    dropSong: number;
    dropFilm: number; // output seconds where the song's drop lands
    musicLevel: number;
    voiceGain: number;
    duck: number; // music gain under full voice = 1 - duck
  };
  notes: string[]; // where each value came from, when it is not SPEC
};

export const DEFAULTS = { FPS: 30, SUB: 4, SHUTTER: 0.5, DRAFT_SCALE: 0.5, W: 1080, H: 1920, dropSong: 31.97, musicLevel: 0.8, voiceGain: 1.6, duck: 0.65 };

const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
const read = (p: string) => (existsSync(p) ? readFileSync(p, "utf8").replace(/\r\n?/g, "\n") : "");

// Same match as the old per-film scripts: the first `});` + newline after `const SPEC=`.
export function parseSpec(html: string): Spec | null {
  const m = html.replace(/\r\n?/g, "\n").match(/const SPEC=(\{[\s\S]*?\});\n/);
  if (!m) return null;
  try {
    return JSON.parse(m[1]!) as Spec;
  } catch {
    return null;
  }
}

// Legacy render.py: `FPS, T, SUB = 30, 17.6, 4`, `SHUTTER = 0.5`, `CUTS = [..]`, `DRAFT_SCALE = 0.5`.
export function parseRenderPy(py: string) {
  const fts = py.match(/^FPS\s*,\s*T\s*,\s*SUB\s*=\s*(\d+)\s*,\s*([\d.]+)\s*,\s*(\d+)/m);
  const shutter = py.match(/^SHUTTER\s*=\s*([\d.]+)/m);
  const cuts = py.match(/^CUTS\s*=\s*\[([^\]]*)\]/m);
  const draft = py.match(/^DRAFT_SCALE\s*=\s*([\d.]+)/m);
  return {
    FPS: fts ? Number(fts[1]) : undefined,
    T: fts ? Number(fts[2]) : undefined,
    SUB: fts ? Number(fts[3]) : undefined,
    SHUTTER: shutter ? Number(shutter[1]) : undefined,
    CUTS: cuts ? cuts[1]!.split(",").map((s) => s.trim()).filter(Boolean).map(Number).filter(Number.isFinite) : undefined,
    DRAFT_SCALE: draft ? Number(draft[1]) : undefined,
  };
}

// Legacy audio.py: `DROP_SONG = 31.97` (or `DROP_SONG, DROP_FILM = 31.97, 8.70`), the music gain in
// `mix[:len(m)] += m * 0.8 * duck[...]`, the voice gain in `mix[:len(vo)] += vo * 1.6`, `duck = 1 - 0.65 * env`.
export function parseAudioPy(py: string) {
  const pair = py.match(/\bDROP_SONG\s*,\s*DROP_FILM\s*=\s*([\d.]+)\s*,\s*([\d.]+)/);
  const drop = py.match(/\bDROP_SONG\s*=\s*([\d.]+)/);
  const film = py.match(/\bDROP_FILM\s*=\s*([\d.]+)\s*$/m);
  const gain = py.match(/mix\[:len\(m\)\]\s*\+=\s*m\s*\*\s*([\d.]+)/);
  const voice = py.match(/mix\[:len\(vo\)\]\s*\+=\s*vo\s*\*\s*([\d.]+)/);
  const duck = py.match(/\bduck\s*=\s*1\s*-\s*([\d.]+)\s*\*\s*env/);
  return {
    dropSong: pair ? Number(pair[1]) : drop ? Number(drop[1]) : undefined,
    dropFilm: pair ? Number(pair[2]) : film ? Number(film[1]) : undefined,
    musicLevel: gain ? Number(gain[1]) : undefined,
    voiceGain: voice ? Number(voice[1]) : undefined,
    duck: duck ? Number(duck[1]) : undefined,
    readsSpecCues: /SPEC\[["']cues["']\]/.test(py),
    ownPuts: /^put\(/m.test(py),
  };
}

// design time -> output time through WARP ([output s, design s] pairs), as every film's audio.py did
export function warpOut(WARP: [number, number][], x: number) {
  for (let i = 0; i + 1 < WARP.length; i++) {
    const [a, p] = WARP[i]!;
    const [b, q] = WARP[i + 1]!;
    if (x <= q) return q > p ? a + ((b - a) * (x - p)) / (q - p) : a;
  }
  return WARP[WARP.length - 1]![0];
}

export function loadFilm(dir: string): Film {
  dir = resolve(dir);
  const html = read(resolve(dir, "film.html"));
  if (!html) throw new Error(`${dir}: no film.html`);
  const spec = parseSpec(html);
  const rp = parseRenderPy(read(resolve(dir, "render.py")));
  const apSrc = read(resolve(dir, "audio.py"));
  const ap = parseAudioPy(apSrc);
  const notes: string[] = [];
  const sT = num(spec?.T);
  const T = sT ?? rp.T ?? 0;
  if (!T) notes.push("no T (SPEC.T): only poster and layout can run");
  const FPS = rp.FPS ?? num(spec?.FPS) ?? DEFAULTS.FPS;
  const SUB = rp.SUB ?? num(spec?.SUB) ?? DEFAULTS.SUB;
  const SHUTTER = rp.SHUTTER ?? num(spec?.SHUTTER) ?? DEFAULTS.SHUTTER;
  const cutsSpec = Array.isArray(spec?.CUTS) ? (spec!.CUTS as unknown[]).filter((x): x is number => typeof x === "number") : undefined;
  const CUTS = rp.CUTS ?? cutsSpec ?? [];
  const DRAFT_SCALE = rp.DRAFT_SCALE ?? DEFAULTS.DRAFT_SCALE;

  const WARP = Array.isArray(spec?.WARP) && spec!.WARP!.length ? spec!.WARP!.map(([a, b]) => [a, b] as [number, number]) : ([[0, 0], [T, T]] as [number, number][]);
  const cues = Array.isArray(spec?.cues) ? spec!.cues! : [];
  if (!spec) notes.push("no SPEC block: identity WARP, no sound effects");
  if (apSrc && ap.ownPuts && !ap.readsSpecCues) notes.push("audio.py has its own put() list: ignored, sound effects come from SPEC.cues");
  const dropD = num(spec?.dropD);
  const dropFilm = dropD !== undefined ? warpOut(WARP, dropD) : (ap.dropFilm ?? 0);
  return {
    dir,
    spec,
    W: Math.trunc(num(spec?.W) ?? DEFAULTS.W),
    H: Math.trunc(num(spec?.H) ?? DEFAULTS.H),
    FPS,
    T,
    SUB,
    SHUTTER,
    CUTS,
    DRAFT_SCALE,
    audio: {
      T,
      WARP,
      cues,
      dropSong: num(spec?.dropSong) ?? ap.dropSong ?? DEFAULTS.dropSong,
      dropFilm,
      musicLevel: num(spec?.musicLevel) ?? ap.musicLevel ?? DEFAULTS.musicLevel,
      voiceGain: ap.voiceGain ?? DEFAULTS.voiceGain,
      duck: ap.duck ?? DEFAULTS.duck,
    },
    notes,
  };
}

// py-style round(): half to even (frame counts must match the old renderer exactly).
export function pyRound(x: number) {
  const f = Math.floor(x);
  const d = x - f;
  if (d > 0.5) return f + 1;
  if (d < 0.5) return f;
  return f % 2 === 0 ? f : f + 1;
}

// Length of the film's output in seconds: what the studio shows and counts frames against.
export function filmLength(dir: string): number | null {
  try {
    return loadFilm(dir).T || null;
  } catch {
    return null;
  }
}
