// Film timeline editing. Every film starts its <script> with `/*SPEC*/ const SPEC={...};` holding
// T (seconds), WARP ([output s, design s] pairs: where each scene starts against the voice), cues (SFX),
// dropD (music drop, design time). The editor changes WARP output times, cues, and "holds" (pauses
// inserted into the voice, which stretch the scene before them). The agent's version is kept as
// *.agent.* files the first time the user saves, so Reset always works; edits are re-applied from it.
import { copyFileSync, existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { binPath, spawnEnv } from "./bin";
import { applyMusic, resetMusic } from "./music";
import { CUE_KINDS } from "../../../pipeline/render/film";
import { listSfx } from "./sfx";

export type Cue = [string, number, number, ...number[]];
export type Spec = { T: number; WARP: [number, number][]; cues: Cue[]; dropD?: number; [k: string]: unknown };
export type Hold = { at: number; d: number }; // at = time in the agent's voice (s), d = pause length (s)
export type Edits = { holds: Hold[]; music?: { track: string | null; gain: number | null } | null };

const MARK = "const SPEC=";
export { binPath };

// The SPEC object's [start, end) in film.html (brace matching, strings aware).
function locate(html: string): { start: number; end: number } | null {
  const tag = html.indexOf("/*SPEC*/");
  const at = html.indexOf(MARK, tag < 0 ? 0 : tag);
  if (tag < 0 || at < 0) return null;
  const start = at + MARK.length;
  let depth = 0;
  let str = false;
  for (let i = start; i < html.length; i++) {
    const ch = html[i];
    if (str) {
      if (ch === "\\") i++;
      else if (ch === '"') str = false;
      continue;
    }
    if (ch === '"') str = true;
    else if (ch === "{") depth++;
    else if (ch === "}" && --depth === 0) return { start, end: i + 1 };
  }
  return null;
}

export function readSpec(html: string): Spec | null {
  const loc = locate(html);
  if (!loc) return null;
  try {
    const spec = JSON.parse(html.slice(loc.start, loc.end)) as Spec;
    return typeof spec.T === "number" && Array.isArray(spec.WARP) && Array.isArray(spec.cues) ? spec : null;
  } catch {
    return null;
  }
}

export function writeSpec(html: string, spec: Spec): string {
  const loc = locate(html);
  if (!loc) throw new Error("this film has no SPEC block");
  // the renderer reads it with /const SPEC=(\{.*?\});\n/: keep `};` + newline right after the object
  const rest = html.slice(loc.end).replace(/^;?[ \t]*\r?\n?/, "");
  return `${html.slice(0, loc.start)}${JSON.stringify(spec)};\n${rest}`;
}

// Cue kinds the renderer plays (pipeline/render/audio.ts): library sounds (sfx:<id>, enabled first) + the synthesized kinds.
export const cueKinds = (_dir?: string): string[] => {
  const lib = listSfx().sort((a, b) => Number(b.enabled) - Number(a.enabled));
  return [...lib.map((s) => `sfx:${s.id}`), ...CUE_KINDS];
};

const r3 = (x: number) => Math.round(x * 1000) / 1000;

// Validate the edited spec against the agent's: same scenes (design times), only output times / cues / T move.
export function checkSpec(base: Spec, next: Spec, holds: Hold[], kinds: string[]) {
  const total = holds.reduce((s, h) => s + h.d, 0);
  if (Math.abs(next.T - (base.T + total)) > 0.06) throw new Error(`length must be ${r3(base.T + total)} s (agent's ${base.T} s + holds)`);
  if (next.WARP.length !== base.WARP.length) throw new Error("scenes can't be added or removed here");
  next.WARP.forEach(([x, y], i) => {
    if (Math.abs(y - base.WARP[i]![1]) > 1e-6) throw new Error("scene content times can't change");
    if (!(x >= 0 && x <= next.T + 0.001)) throw new Error(`scene ${i + 1} is outside the film`);
    if (i > 0 && x - next.WARP[i - 1]![0] < 0.2 && y !== next.WARP[i - 1]![1]) throw new Error(`scene ${i} is shorter than 0.2 s`);
  });
  if (next.WARP[0]![0] !== 0) throw new Error("the first scene starts at 0");
  if (next.cues.length > 200) throw new Error("too many sound effects");
  for (const c of next.cues) {
    if (!Array.isArray(c) || typeof c[0] !== "string" || typeof c[1] !== "number" || typeof c[2] !== "number") throw new Error("bad sound effect");
    if (kinds.length && !kinds.includes(c[0])) throw new Error(`unknown sound "${c[0]}"`);
    // cue times are design seconds (the renderer maps them through WARP)
    if (c[1] < 0 || c[1] > Math.max(next.T, next.WARP[next.WARP.length - 1]![1]) + 0.01) throw new Error("a sound effect is outside the film");
    if (c[2] < 0 || c[2] > 1.5) throw new Error("sound effect gain: 0-1.5");
  }
  for (const h of holds) if (!(h.d > 0 && h.d <= 5 && h.at >= 0 && h.at <= base.T)) throw new Error("bad pause");
}

// Agent's files, kept the first time the user saves an edit.
export const agentFiles = (dir: string) => ({
  html: resolve(dir, "film.agent.html"),
  vo: resolve(dir, "assets/vo.agent.mp3"),
  edits: resolve(dir, "timeline.json"),
});

export function snapshotAgent(dir: string) {
  const a = agentFiles(dir);
  if (!existsSync(a.html)) copyFileSync(resolve(dir, "film.html"), a.html);
  if (!existsSync(a.vo) && existsSync(resolve(dir, "assets/vo.mp3"))) copyFileSync(resolve(dir, "assets/vo.mp3"), a.vo);
  for (const f of srtFiles(dir)) if (!existsSync(`${f}.agent`)) copyFileSync(f, `${f}.agent`);
}

const srtFiles = (dir: string) => {
  try {
    return [...new Bun.Glob("*.srt").scanSync({ cwd: dir })].map((f) => resolve(dir, f));
  } catch {
    return [];
  }
};

export function readEdits(dir: string): Edits {
  try {
    const e = JSON.parse(readFileSync(agentFiles(dir).edits, "utf8")) as Edits;
    return { holds: Array.isArray(e.holds) ? e.holds : [], music: e.music ?? null };
  } catch {
    return { holds: [], music: null };
  }
}

// time in the agent's voice -> time in the edited film
export const shiftFor = (holds: Hold[], t: number) => holds.reduce((s, h) => s + (h.at < t ? h.d : 0), 0);

const ts = (s: number) => {
  const ms = Math.max(0, Math.round(s * 1000));
  const p = (n: number, w = 2) => String(n).padStart(w, "0");
  return `${p(Math.floor(ms / 3600000))}:${p(Math.floor(ms / 60000) % 60)}:${p(Math.floor(ms / 1000) % 60)},${p(ms % 1000, 3)}`;
};
const secs = (x: string) => {
  const [h, m, rest] = x.trim().split(":");
  const [s, ms] = rest!.split(",");
  return Number(h) * 3600 + Number(m) * 60 + Number(s) + Number(ms) / 1000;
};

function shiftSrt(text: string, holds: Hold[]) {
  return text.replace(/(\d\d:\d\d:\d\d,\d{3}) --> (\d\d:\d\d:\d\d,\d{3})/g, (_, a: string, b: string) => {
    const x = secs(a);
    const y = secs(b);
    return `${ts(x + shiftFor(holds, x + 0.001))} --> ${ts(y + shiftFor(holds, x + 0.001))}`;
  });
}

// Voice = the agent's voice with silence inserted at each hold.
async function buildVoice(dir: string, holds: Hold[]) {
  const a = agentFiles(dir);
  const out = resolve(dir, "assets/vo.mp3");
  if (!existsSync(a.vo)) return;
  if (!holds.length) return copyFileSync(a.vo, out);
  const hs = [...holds].sort((x, y) => x.at - y.at);
  const n = hs.length + 1;
  const fmt = "aformat=sample_fmts=fltp:sample_rates=44100:channel_layouts=stereo";
  const parts = [`[0:a]aresample=44100,${fmt},asplit=${n}${hs.map((_, i) => `[i${i}]`).join("")}[i${hs.length}]`];
  const order: string[] = [];
  let prev = 0;
  hs.forEach((h, i) => {
    parts.push(`[i${i}]atrim=start=${prev}:end=${h.at},asetpts=PTS-STARTPTS[s${i}]`);
    parts.push(`anullsrc=r=44100:cl=stereo,atrim=duration=${h.d},${fmt}[z${i}]`);
    order.push(`[s${i}]`, `[z${i}]`);
    prev = h.at;
  });
  parts.push(`[i${hs.length}]atrim=start=${prev},asetpts=PTS-STARTPTS[s${hs.length}]`);
  order.push(`[s${hs.length}]`);
  const graph = `${parts.join(";")};${order.join("")}concat=n=${order.length}:v=0:a=1[out]`;
  const tmp = resolve(dir, "assets/vo.tmp.mp3");
  const p = Bun.spawn(["ffmpeg", "-v", "error", "-y", "-i", a.vo, "-filter_complex", graph, "-map", "[out]", "-c:a", "libmp3lame", "-q:a", "2", tmp], {
    env: spawnEnv(),
    stderr: "pipe",
  });
  if ((await p.exited) !== 0) throw new Error(`voice edit failed: ${(await new Response(p.stderr).text()).slice(0, 300)}`);
  rmSync(out, { force: true });
  copyFileSync(tmp, out);
  rmSync(tmp, { force: true });
}

// Save: spec into film.html, voice + subtitles rebuilt from the agent's with the holds.
export async function saveTimeline(dir: string, spec: Spec, edits: Edits) {
  snapshotAgent(dir);
  const a = agentFiles(dir);
  const html = readFileSync(a.html, "utf8");
  const base = readSpec(html);
  if (!base) throw new Error("this film has no SPEC block");
  checkSpec(base, spec, edits.holds, cueKinds(dir));
  const current = readFileSync(resolve(dir, "film.html"), "utf8");
  writeFileSync(resolve(dir, "film.prev.html"), current);
  writeFileSync(resolve(dir, "film.html"), writeSpec(current, { ...readSpec(current)!, ...spec }));
  await buildVoice(dir, edits.holds);
  resetMusic(dir);
  if (edits.music && (edits.music.track || edits.music.gain != null)) applyMusic(dir, edits.music.track, edits.music.gain);
  for (const f of srtFiles(dir)) if (existsSync(`${f}.agent`)) writeFileSync(f, shiftSrt(readFileSync(`${f}.agent`, "utf8"), edits.holds));
  writeFileSync(a.edits, JSON.stringify({ ...edits, savedAt: new Date().toISOString() }, null, 2));
}

// Reset: back to the agent's film, voice and subtitles.
export function resetTimeline(dir: string) {
  const a = agentFiles(dir);
  if (!existsSync(a.html)) return false;
  copyFileSync(resolve(dir, "film.html"), resolve(dir, "film.prev.html"));
  copyFileSync(a.html, resolve(dir, "film.html"));
  if (existsSync(a.vo)) copyFileSync(a.vo, resolve(dir, "assets/vo.mp3"));
  for (const f of srtFiles(dir)) if (existsSync(`${f}.agent`)) copyFileSync(`${f}.agent`, f);
  resetMusic(dir);
  for (const f of [a.html, a.vo, a.edits, ...srtFiles(dir).map((f) => `${f}.agent`)]) rmSync(f, { force: true });
  return true;
}

// Waveform peaks (0-1) of a voice file, cached by path + mtime.
const peakCache = new Map<string, { mtime: number; peaks: number[]; seconds: number }>();
export async function peaks(file: string, buckets = 900) {
  if (!existsSync(file)) return null;
  const mtime = Bun.file(file).lastModified;
  const hit = peakCache.get(file);
  if (hit && hit.mtime === mtime) return hit;
  const p = Bun.spawn(["ffmpeg", "-v", "error", "-i", file, "-ac", "1", "-ar", "4000", "-f", "f32le", "-"], { env: spawnEnv(), stdout: "pipe" });
  const buf = new Float32Array(await new Response(p.stdout).arrayBuffer());
  await p.exited;
  const seconds = buf.length / 4000;
  const size = Math.max(1, Math.floor(buf.length / buckets));
  const out: number[] = [];
  let max = 0;
  for (let i = 0; i < buf.length; i += size) {
    let m = 0;
    for (let j = i; j < Math.min(buf.length, i + size); j++) m = Math.max(m, Math.abs(buf[j]!));
    out.push(m);
    max = Math.max(max, m);
  }
  const res = { mtime, peaks: out.map((x) => (max ? Math.round((x / max) * 1000) / 1000 : 0)), seconds };
  peakCache.set(file, res);
  return res;
}

// The render that runs now (set by the render queue, render.ts). Kept for older readers (storage.ts).
export type RenderJob = { videoId: string; lang: string; state: "running" | "done" | "failed"; startedAt: number; endedAt?: number; error?: string };
export const renderJob: { current: RenderJob | null } = { current: null };
