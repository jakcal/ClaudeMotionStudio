// Music library (data/video/music/{id}.mp3 + video_music rows). The agent picks a track per video;
// the user can swap it on a film's timeline. The renderer plays a film's assets/music.mp3 from
// its dropSong - the film's drop (SPEC.dropD through WARP), so a track needs its drop time (where the main hit lands).
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { asc, eq } from "drizzle-orm";
import { db, schema } from "../db/client";
import { videoConfig } from "./config";
import { spawnEnv } from "./bin";
import { readSpec, writeSpec } from "./timeline";
import { DEFAULTS } from "../../../pipeline/render/film";

const DEFAULT_LEVEL = DEFAULTS.musicLevel;

export type Track = typeof schema.videoMusic.$inferSelect;

export const musicDir = () => {
  const d = resolve(videoConfig().home, "music");
  mkdirSync(d, { recursive: true });
  return d;
};
export const trackFile = (id: string) => resolve(musicDir(), `${id}.mp3`);
const SLUG = /^[a-z0-9][a-z0-9-]{0,40}$/;

// Mixkit tracks measured in the motion-design skill (free licence). Seeded when their files are present.
const SEED: Omit<Track, "createdAt" | "enabled" | "duration">[] = [
  { id: "mixkit-207", name: "Tech house drive", mood: "upbeat, electronic, confident", bpm: 120, drop: 31.97, source: "Mixkit #207 (Mixkit free licence)" },
  { id: "mixkit-190", name: "Mixkit 190", mood: "upbeat, electronic", bpm: 120, drop: 16.01, source: "Mixkit #190 (Mixkit free licence)" },
  { id: "mixkit-129", name: "Mixkit 129", mood: "upbeat, bright", bpm: 120, drop: 16.09, source: "Mixkit #129 (Mixkit free licence)" },
  { id: "mixkit-32", name: "Driving Ambition", mood: "uplifting, piano, calm", bpm: 99, drop: 37.66, source: "Mixkit #32 (Mixkit free licence)" },
  { id: "mixkit-684", name: "Classical Vibes 4", mood: "elegant, classical, calm, premium", bpm: 94, drop: 7.95, source: "Mixkit #684 (Mixkit free licence)" },
  { id: "mixkit-357", name: "Head Bang", mood: "hip-hop, half-time, bold", bpm: 74, drop: 12.96, source: "Mixkit #357 (Mixkit free licence)" },
  { id: "mixkit-371", name: "Cat Walk", mood: "fashion, hype, energetic", bpm: 130, drop: 14.769, source: "Mixkit #371, Arulo (Mixkit free licence)" },
  { id: "mixkit-364", name: "Waka Floka Type", mood: "trap, hype, street", bpm: null, drop: 14.75, source: "Mixkit #364, Arulo (Mixkit free licence)" },
];

export async function probeDuration(file: string) {
  const p = Bun.spawn(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", file], { env: spawnEnv(), stdout: "pipe" });
  const out = await new Response(p.stdout).text();
  await p.exited;
  return Number(out.trim()) || 0;
}

// Drop guess (a starting point, the user checks it): the biggest jump in loudness, next 1 s vs previous 2 s, between 6 s and 60 s.
export async function guessDrop(file: string) {
  const p = Bun.spawn(["ffmpeg", "-v", "error", "-i", file, "-ac", "1", "-ar", "4000", "-f", "f32le", "-"], { env: spawnEnv(), stdout: "pipe" });
  const buf = new Float32Array(await new Response(p.stdout).arrayBuffer());
  await p.exited;
  const win = 1000; // 0.25 s
  const rms: number[] = [];
  for (let i = 0; i + win <= buf.length; i += win) {
    let s = 0;
    for (let j = i; j < i + win; j++) s += buf[j]! * buf[j]!;
    rms.push(Math.sqrt(s / win));
  }
  let best = 0;
  let at = 0;
  for (let k = 24; k < Math.min(rms.length - 40, 240); k++) { // 6 s to 60 s: where a short video wants its drop
    const before = rms.slice(k - 8, k).reduce((a, b) => a + b, 0) / 8;
    const after = rms.slice(k, k + 4).reduce((a, b) => a + b, 0) / 4;
    if (after - before > best) {
      best = after - before;
      at = k;
    }
  }
  return Math.round(at * 0.25 * 100) / 100;
}

export async function ensureMusic() {
  const have = new Set(listMusic().map((t) => t.id));
  for (const t of SEED) {
    if (have.has(t.id) || !existsSync(trackFile(t.id))) continue;
    db.insert(schema.videoMusic).values({ ...t, duration: await probeDuration(trackFile(t.id)), enabled: true, createdAt: new Date().toISOString() }).run();
  }
}

export const listMusic = () => db.select().from(schema.videoMusic).orderBy(asc(schema.videoMusic.createdAt), asc(schema.videoMusic.id)).all();
export const getMusic = (id: string) => db.select().from(schema.videoMusic).where(eq(schema.videoMusic.id, id)).get() ?? null;

export async function addMusic(src: string, meta: { id?: string; name: string; mood?: string; bpm?: number | null; drop?: number | null; source?: string | null }) {
  const id = (meta.id || meta.name).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40);
  if (!SLUG.test(id)) throw new Error("give the track a name");
  if (getMusic(id)) throw new Error(`a track called ${id} exists`);
  copyFileSync(src, trackFile(id));
  const duration = await probeDuration(trackFile(id));
  if (!duration) {
    rmSync(trackFile(id), { force: true });
    throw new Error("not an audio file ffmpeg can read");
  }
  const drop = meta.drop ?? (await guessDrop(trackFile(id)));
  db.insert(schema.videoMusic)
    .values({ id, name: meta.name.trim(), mood: meta.mood?.trim() ?? "", bpm: meta.bpm ?? null, drop, duration, source: meta.source ?? null, enabled: true, createdAt: new Date().toISOString() })
    .run();
  return getMusic(id)!;
}

export function updateMusic(id: string, patch: Partial<Pick<Track, "name" | "mood" | "bpm" | "drop" | "source" | "enabled">>) {
  const t = getMusic(id);
  if (!t) throw new Error("no such track");
  if (patch.drop != null && (patch.drop < 0 || patch.drop > t.duration)) throw new Error(`drop: 0-${Math.floor(t.duration)} s`);
  db.update(schema.videoMusic).set(patch).where(eq(schema.videoMusic.id, id)).run();
  return getMusic(id)!;
}

export function deleteMusic(id: string) {
  const used = db.select().from(schema.videoProjects).where(eq(schema.videoProjects.music, id)).all();
  if (used.length) throw new Error(`default music of ${used.map((p) => p.name).join(", ")}`);
  db.delete(schema.videoMusic).where(eq(schema.videoMusic.id, id)).run();
  rmSync(trackFile(id), { force: true });
}

// Which library track a film plays now (by file content), cached by mtime.
const hashCache = new Map<string, { mtime: number; hash: string }>();
function fileHash(file: string) {
  const mtime = Bun.file(file).lastModified;
  const hit = hashCache.get(file);
  if (hit?.mtime === mtime) return hit.hash;
  const hash = Bun.hash(readFileSync(file)).toString(16);
  hashCache.set(file, { mtime, hash });
  return hash;
}
export function filmTrack(dir: string): string | null {
  const f = resolve(dir, "assets/music.mp3");
  if (!existsSync(f)) return null;
  const h = fileHash(f);
  return listMusic().find((t) => existsSync(trackFile(t.id)) && fileHash(trackFile(t.id)) === h)?.id ?? null;
}

// Where a film keeps its music settings: SPEC.dropSong / SPEC.musicLevel in film.html (the renderer
// reads them first), or, in films made before the TypeScript renderer, DROP_SONG and the music gain line of
// their audio.py (the renderer reads those when SPEC has no dropSong).
const DROP_RE = /(\bDROP_SONG\s*=\s*)([\d.]+)/;
const GAIN_RE = /(mix\[:len\(m\)\]\s*\+=\s*m\s*\*\s*)([\d.]+)/;
type SpecMusic = { dropSong: number | null; musicLevel: number | null };
const html = (dir: string) => resolve(dir, "film.html");
const agentJson = (dir: string) => resolve(dir, "assets/music.agent.json");
function legacyPy(dir: string): string | null {
  const py = resolve(dir, "audio.py");
  if (!existsSync(py)) return null;
  const spec = readSpec(readFileSync(html(dir), "utf8"));
  if (spec && typeof spec.dropSong === "number") return null;
  return DROP_RE.test(readFileSync(py, "utf8")) ? py : null;
}
const specMusic = (dir: string): SpecMusic => {
  const spec = readSpec(readFileSync(html(dir), "utf8"));
  const n = (v: unknown) => (typeof v === "number" ? v : null);
  return { dropSong: n(spec?.dropSong), musicLevel: n(spec?.musicLevel) };
};
function setSpecMusic(dir: string, m: Partial<SpecMusic>) {
  const src = readFileSync(html(dir), "utf8");
  const spec = readSpec(src);
  if (!spec) throw new Error("this film has no SPEC block: music can't be switched here");
  for (const [k, v] of Object.entries(m)) {
    if (v == null) delete spec[k];
    else spec[k] = v;
  }
  writeFileSync(html(dir), writeSpec(src, spec));
}

export const filmMusicGain = (dir: string, agent = false) => {
  try {
    const py = legacyPy(dir);
    if (!py) {
      if (agent && existsSync(agentJson(dir))) return (JSON.parse(readFileSync(agentJson(dir), "utf8")) as SpecMusic).musicLevel ?? DEFAULT_LEVEL;
      return specMusic(dir).musicLevel ?? DEFAULT_LEVEL;
    }
    const file = agent && existsSync(`${py}.agent`) ? `${py}.agent` : py;
    return Number(readFileSync(file, "utf8").match(GAIN_RE)?.[2] ?? NaN) || null;
  } catch {
    return null;
  }
};

// Put a library track (and/or a music level) into a film: assets/music.mp3 + the drop and level (SPEC, or a legacy audio.py).
// The agent's music and settings are kept as *.agent.* the first time (Reset restores them).
export function applyMusic(dir: string, track: string | null, gain: number | null) {
  const t = track ? getMusic(track) : null;
  if (track && (!t || !existsSync(trackFile(t.id)))) throw new Error("that track is not in the library");
  if (gain != null && !(gain >= 0 && gain <= 1.6)) throw new Error("music level: 0-1.6");
  const py = legacyPy(dir);
  const music = resolve(dir, "assets/music.mp3");
  if (py) {
    const src = readFileSync(py, "utf8");
    if (gain != null && !GAIN_RE.test(src)) throw new Error("this film's audio.py mixes music differently: level can't be changed here");
    if (!existsSync(`${py}.agent`)) copyFileSync(py, `${py}.agent`);
  } else if (!existsSync(agentJson(dir))) writeFileSync(agentJson(dir), JSON.stringify(specMusic(dir)));
  if (existsSync(music) && !existsSync(resolve(dir, "assets/music.agent.mp3"))) copyFileSync(music, resolve(dir, "assets/music.agent.mp3"));
  if (t) copyFileSync(trackFile(t.id), music);
  if (py) {
    let out = readFileSync(py, "utf8");
    if (t) out = out.replace(DROP_RE, `$1${t.drop}`);
    if (gain != null) out = out.replace(GAIN_RE, `$1${gain}`);
    writeFileSync(py, out);
  } else {
    const m: Partial<SpecMusic> = {};
    if (t) m.dropSong = t.drop;
    if (gain != null) m.musicLevel = gain;
    setSpecMusic(dir, m);
  }
}

export function resetMusic(dir: string) {
  const py = resolve(dir, "audio.py");
  if (existsSync(`${py}.agent`)) {
    copyFileSync(`${py}.agent`, py);
    rmSync(`${py}.agent`);
  }
  if (existsSync(agentJson(dir))) {
    try {
      setSpecMusic(dir, JSON.parse(readFileSync(agentJson(dir), "utf8")) as SpecMusic);
    } catch {}
    rmSync(agentJson(dir));
  }
  const agent = resolve(dir, "assets/music.agent.mp3");
  if (existsSync(agent)) {
    copyFileSync(agent, resolve(dir, "assets/music.mp3"));
    rmSync(agent);
  }
}
