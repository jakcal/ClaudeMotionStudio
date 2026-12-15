import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, utimesSync } from "node:fs";
import { resolve } from "node:path";
import { env } from "../env";
import { spawnEnv } from "./bin";
import { videoConfig } from "./config";
import { ASPECTS } from "./format";
import { getVideo, listVideos, type Video } from "./ledger";

// Static poster per film/lang for the dashboard cards (a JPEG instead of a live 1080x1920 iframe).
// Source: the final mp4 (ffmpeg, one frame) when there is one, else film.html in Chromium (pipeline/render.ts <film> poster).
// Cached in <VIDEO_HOME>/posters/<id>_<lang>.jpg, rebuilt when film.html, assets/ or the mp4 is newer. Always safe to delete.

export const POSTER_W = 540; // card size on a retina phone
const DEFAULT_T = 1.4;
const TIMEOUT = { mp4: 20_000, film: 90_000 };
const RETRY_FAILED_MS = 10 * 60_000;

export const postersDir = () => resolve(videoConfig().home, "posters");
const posterPath = (id: string, lang: string) => resolve(postersDir(), `${id}_${lang}.jpg`);
const filmDir = (id: string, lang: string) => resolve(videoConfig().workDir, id, lang);
const mtime = (p: string) => {
  try {
    return statSync(p).mtimeMs;
  } catch {
    return 0;
  }
};

// Final mp4: the film's out/ first, then the ready folder (same order of truth as a fresh render).
function finalMp4(v: Video, lang: string) {
  const name = `${v.id}_${lang}.mp4`;
  for (const dir of [resolve(filmDir(v.id, lang), "out"), v.ready_dir]) if (dir && existsSync(resolve(dir, name))) return resolve(dir, name);
  return null;
}

// Newest source mtime: film.html, assets/ (top level files but audio, and the dir itself), final mp4.
function sources(v: Video, lang: string) {
  const dir = filmDir(v.id, lang);
  const html = resolve(dir, "film.html");
  if (!existsSync(html)) return null;
  const mp4 = finalMp4(v, lang);
  let newest = Math.max(mtime(html), mp4 ? mtime(mp4) : 0);
  const assets = resolve(dir, "assets");
  try {
    newest = Math.max(newest, mtime(assets));
    for (const f of readdirSync(assets)) if (!/\.(mp3|wav|m4a)$/i.test(f)) newest = Math.max(newest, mtime(resolve(assets, f)));
  } catch {}
  return { dir, html, mp4, newest };
}

// The moment: the hook fully on screen, just before its scene exits. The hook scene's end in film time
// (scenes[0].b or lines[1]) is mapped to output time through WARP ([out, film] pairs), minus 0.6 s.
// No SPEC = 1.4 s, as the old live Thumb. A pre-voice film has an identity WARP, which maps 1:1.
type PosterSpec = { WARP?: [number, number][]; T?: number; scenes?: { b?: number }[]; lines?: number[] };
export function posterTime(html: string) {
  const m = html.match(/const SPEC=(\{.*?\});\n/s);
  try {
    const spec = m ? (JSON.parse(m[1]!) as PosterSpec) : {};
    const end = spec.scenes?.[0]?.b ?? spec.lines?.[1];
    if (end == null) return DEFAULT_T;
    const w = spec.WARP?.length ? spec.WARP : [[0, 0] as [number, number]];
    let out = end + (w.at(-1)![0] - w.at(-1)![1]); // past the last point: shift by its offset
    for (let i = 1; i < w.length; i++) {
      const [a, x] = w[i - 1]!, [b, y] = w[i]!;
      if (end <= y) {
        out = y > x ? a + ((b - a) * (end - x)) / (y - x) : a;
        break;
      }
    }
    return Math.min(Math.max(out - 0.6, 1.0), Math.max(1.0, (spec.T ?? 99) - 0.1));
  } catch {
    return DEFAULT_T;
  }
}

type Job = { id: string; lang: string; done: Promise<string | null>; resolve: (p: string | null) => void };
const queue: Job[] = [];
const jobs = new Map<string, Job>();
const failed = new Map<string, { at: number; src: number; error: string }>();
let working = false;
export const posterStats = { made: 0, failed: 0, lastMs: 0, lastSource: "" as "" | "mp4" | "film", lastError: "" };

async function run(cmd: string[], cwd: string, ms: number) {
  const p = Bun.spawn(cmd, { cwd, env: spawnEnv(), stdout: "ignore", stderr: "pipe" });
  const timer = setTimeout(() => p.kill(), ms);
  const [code, err] = await Promise.all([p.exited, new Response(p.stderr).text()]);
  clearTimeout(timer);
  if (code !== 0) throw new Error(err.trim().split("\n").slice(-2).join(" ").slice(0, 300) || `exit ${code}`);
}

async function make(id: string, lang: string): Promise<string | null> {
  const v = getVideo(id);
  const src = v && v.langs.includes(lang) ? sources(v, lang) : null;
  if (!v || !src) return null;
  const out = posterPath(id, lang);
  mkdirSync(postersDir(), { recursive: true });
  const t = posterTime(readFileSync(src.html, "utf8"));
  const t0 = performance.now();
  const tmp = `${out}.tmp.jpg`;
  try {
    if (src.mp4) {
      posterStats.lastSource = "mp4";
      await run(["ffmpeg", "-v", "error", "-y", "-ss", t.toFixed(2), "-i", src.mp4, "-frames:v", "1", "-vf", `scale=${POSTER_W}:-2`, "-q:v", "4", tmp], src.dir, TIMEOUT.mp4);
    } else {
      posterStats.lastSource = "film";
      const a = ASPECTS[v.aspect ?? "9:16"];
      await run([process.execPath, resolve(env.root, "pipeline/render.ts"), src.dir, "poster", tmp, t.toFixed(2), String(POSTER_W), String(a.w), String(a.h)], src.dir, TIMEOUT.film);
    }
    if (!existsSync(tmp) || statSync(tmp).size === 0) throw new Error("no image written");
    // poster mtime = the sources' newest mtime it was made from: a source edited mid-build reads as stale
    utimesSync(tmp, new Date(), new Date(Math.ceil(src.newest)));
    renameSync(tmp, out);
    failed.delete(`${id}/${lang}`);
    posterStats.made++;
    posterStats.lastMs = Math.round(performance.now() - t0);
    return out;
  } catch (e) {
    rmSync(tmp, { force: true });
    const error = (e as Error).message;
    failed.set(`${id}/${lang}`, { at: Date.now(), src: src.newest, error });
    posterStats.failed++;
    posterStats.lastError = `${id}/${lang}: ${error}`;
    console.error(`[poster] ${id}/${lang}: ${error}`);
    return null;
  }
}

// One at a time: Chromium is heavy. `gap` = pause after warm jobs so a background warm never hogs the CPU.
async function pump() {
  if (working) return;
  working = true;
  try {
    for (let job = queue.shift(); job; job = queue.shift()) {
      const p = await make(job.id, job.lang).catch(() => null);
      jobs.delete(`${job.id}/${job.lang}`);
      job.resolve(p);
      if (queue.length) await Bun.sleep(500);
    }
  } finally {
    working = false;
  }
}

function enqueue(id: string, lang: string, front = false) {
  const key = `${id}/${lang}`;
  const have = jobs.get(key);
  if (have) {
    if (front && queue.indexOf(have) > 0) queue.unshift(...queue.splice(queue.indexOf(have), 1));
    return have.done;
  }
  let res!: (p: string | null) => void;
  const job: Job = { id, lang, done: new Promise((r) => (res = r)), resolve: (p) => res(p) };
  jobs.set(key, job);
  front ? queue.unshift(job) : queue.push(job);
  void pump();
  return job.done;
}

export type PosterState = { path: string | null; fresh: boolean; pending: Promise<string | null> | null; error: string | null };

// Current poster for a film/lang. Stale or missing = a rebuild is queued (unless it failed on these same sources
// less than 10 min ago); a stale poster is still returned so the card never goes blank while it rebuilds.
export function posterFile(id: string, lang: string, front = true): PosterState {
  const v = getVideo(id);
  const src = v && v.langs.includes(lang) ? sources(v, lang) : null;
  if (!src) return { path: null, fresh: false, pending: null, error: "no film" };
  const out = posterPath(id, lang);
  const have = mtime(out);
  if (have && have >= src.newest) return { path: out, fresh: true, pending: null, error: null };
  const f = failed.get(`${id}/${lang}`);
  if (f && f.src === src.newest && Date.now() - f.at < RETRY_FAILED_MS && !jobs.has(`${id}/${lang}`))
    return { path: have ? out : null, fresh: false, pending: null, error: f.error };
  return { path: have ? out : null, fresh: false, pending: enqueue(id, lang, front), error: null };
}

// Background warm: queue every film/lang without a fresh poster (behind user requests, one at a time).
export function warmPosters() {
  let n = 0;
  for (const v of listVideos()) for (const l of v.langs) if (posterFile(v.id, l, false).pending) n++;
  return n;
}

export const posterQueue = () => ({ working, queued: queue.length, ...posterStats });
