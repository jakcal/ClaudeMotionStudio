// Frames and video: probe stills, draft, motion-blurred final in 3 parallel Chromium workers, QA scans.
// A port of the render.py + final.sh + preview.sh every film carried; same capture, same frame times.
import { existsSync, mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import type { Browser } from "playwright";
import { mixAudio } from "./audio";
import { launchArgs, openPage, shot } from "./browser";
import { bin, pyRound, type Film } from "./film";
import { renderWorkers } from "./workers";
import { chromium } from "playwright";

const log = (s: string) => console.log(s);

export async function ff(args: string[], what = "ffmpeg") {
  const p = Bun.spawn([bin("ffmpeg"), ...args], { stdout: "ignore", stderr: "pipe" });
  const [err, code] = await Promise.all([new Response(p.stderr).text(), p.exited]);
  if (code !== 0) throw new Error(`${what} failed (exit ${code}): ${err.trim().split("\n").slice(-3).join(" ")}`);
}

async function ffprobeStreams(file: string) {
  const p = Bun.spawn([bin("ffprobe"), "-v", "error", "-show_entries", "stream=codec_type,duration", "-of", "compact", file], { stdout: "pipe", stderr: "inherit" });
  const out = await new Response(p.stdout).text();
  await p.exited;
  return out.trim();
}

const pageErrors = (errs: string[]) => {
  if (errs.length) log(`PAGE ERRORS: ${JSON.stringify(errs.slice(0, 8))}`);
};

// one Chromium on the film; closes it whatever happens
async function withPage<T>(film: Film, url: string, fn: (pg: Awaited<ReturnType<typeof openPage>>) => Promise<T>): Promise<T> {
  const pg = await openPage(url, film.W, film.H);
  try {
    return await fn(pg);
  } finally {
    await pg.browser.close().catch(() => {});
    pageErrors(pg.errs);
  }
}

function sheetArgs(folder: string, pattern: string, n: number, out: string, cols = 4, size = 360) {
  const rows = Math.ceil(n / cols);
  return ["-v", "error", "-y", "-i", resolve(folder, pattern), "-vf", `scale=${size}:-1,tile=${cols}x${rows}:padding=6:color=white`, "-frames:v", "1", out];
}

// probe t1 t2 ... -> probe/p_XX.png + probe/<name> contact sheet
export async function probe(film: Film, url: string, times: number[], name = "sheet.png", cols = 4) {
  const out = resolve(film.dir, "probe");
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out);
  await withPage(film, url, async ({ page }) => {
    for (let i = 0; i < times.length; i++) await Bun.write(resolve(out, `p_${String(i).padStart(2, "0")}.png`), await shot(page, times[i]!));
  });
  await ff(sheetArgs(out, "p_%02d.png", times.length, resolve(out, name), cols), "contact sheet");
  log(`probe: ${times.length} -> ${resolve(out, name)}`);
}

export const frameCount = (film: Film) => pyRound(film.T * film.FPS);

// Subframe times of output frame i: SUB captures across SHUTTER of the frame interval, never across a cut.
export function subTimes(film: Film, i: number) {
  const { FPS, SUB, SHUTTER, T, CUTS } = film;
  const out: number[] = [];
  for (let j = 0; j < SUB; j++) {
    const o = ((j - (SUB - 1) / 2) * SHUTTER) / (FPS * SUB);
    let t = Math.min(T - 1e-3, Math.max(0.0, i / FPS + o));
    for (const c of CUTS) if (t < c !== i / FPS < c) t = i / FPS >= c ? c : c - 1e-4;
    out.push(t);
  }
  return out;
}

// frames [a, e) with motion blur -> out/<name>.mp4 (chunk encode: x264 veryfast crf 14, full range like the JPEG
// frames: the final mux converts pc -> tv; older ffmpeg builds would squeeze it to tv here and the mux again)
export async function full(film: Film, url: string, a = 0, e: number | null = null, name = "video", opts: { keep?: boolean } = {}) {
  const { FPS, SUB } = film;
  const sub = resolve(film.dir, `sub_${name}`);
  rmSync(sub, { recursive: true, force: true });
  mkdirSync(sub);
  const n = frameCount(film);
  const end = e ?? n;
  try {
    await withPage(film, url, async ({ page }) => {
      let k = 0;
      for (let i = a; i < end; i++) {
        for (const t of subTimes(film, i)) await Bun.write(resolve(sub, `s_${String(k++).padStart(5, "0")}.jpg`), await shot(page, t, "jpeg"));
        if (i % 60 === 0) log(`frame ${i}/${n}`);
      }
    });
    mkdirSync(resolve(film.dir, "out"), { recursive: true });
    await ff(
      [
        "-v", "error", "-y", "-framerate", String(FPS * SUB), "-i", resolve(sub, "s_%05d.jpg"),
        "-vf", `tmix=frames=${SUB},select='eq(mod(n\\,${SUB})\\,${SUB - 1})',setpts=N/${FPS}/TB,scale=out_range=pc`, "-r", String(FPS),
        "-c:v", "libx264", "-crf", "14", "-preset", "veryfast", "-pix_fmt", "yuv420p", "-color_range", "pc", resolve(film.dir, `out/${name}.mp4`),
      ],
      `encode ${name}`,
    );
  } finally {
    if (!opts.keep) rmSync(sub, { recursive: true, force: true });
  }
  log(`video -> ${resolve(film.dir, `out/${name}.mp4`)}`);
}

// 30 fps, one half-size capture per frame, 540 px wide, crf 23 veryfast -> out/draft.mp4 (rhythm, not sharpness)
export async function draft(film: Film, url: string, fps = 30) {
  const sub = resolve(film.dir, "sub_draft");
  rmSync(sub, { recursive: true, force: true });
  mkdirSync(sub);
  const n = pyRound(film.T * fps);
  try {
    await withPage(film, url, async ({ page }) => {
      for (let i = 0; i < n; i++) await Bun.write(resolve(sub, `d_${String(i).padStart(5, "0")}.jpg`), await shot(page, Math.min(film.T - 1e-3, i / fps), "jpeg", film.DRAFT_SCALE));
    });
    mkdirSync(resolve(film.dir, "out"), { recursive: true });
    await ff(["-v", "error", "-y", "-framerate", String(fps), "-i", resolve(sub, "d_%05d.jpg"), "-vf", "scale=540:-2", "-c:v", "libx264", "-crf", "23", "-preset", "veryfast", "-pix_fmt", "yuv420p", resolve(film.dir, "out/draft.mp4")], "draft encode");
  } finally {
    rmSync(sub, { recursive: true, force: true }); // frames are only an encode input
  }
  log(`draft -> ${resolve(film.dir, "out/draft.mp4")}`);
}

const now = () => performance.now() / 1000;

// The final render (what final.sh did): audio, K parallel chunks (workers.ts: auto from the CPU, or RENDER_WORKERS), concat, BT.709 x264 crf 17 slow capped at 10 Mbit/s (High@4.1) + AAC 256k + faststart.
export async function final(film: Film, url: string, name = "final") {
  const out = resolve(film.dir, "out");
  mkdirSync(resolve(out, "work"), { recursive: true });
  const t0 = now();
  let s = t0;
  const stage = (what: string) => {
    const e = now();
    log(`stage ${what} ${(e - s).toFixed(1)}s`);
    s = e;
  };
  await mixAudio(film, log);
  stage("audio");
  const N = frameCount(film);
  const K = renderWorkers(N, film.FPS);
  // same split as before for K = 3 (floor(i * N / K)), so 3-worker output is unchanged
  const parts: [number, number, string][] = Array.from({ length: K }, (_, i) => [Math.floor((i * N) / K), Math.floor(((i + 1) * N) / K), `c${i}`]);
  log(`workers ${K}`);
  for (const [, , c] of parts) rmSync(resolve(out, `${c}.mp4`), { force: true });
  const res = await Promise.allSettled(parts.map(([a, e, c]) => full(film, url, a, e, c)));
  res.forEach((r, i) => {
    if (r.status === "rejected") console.error(`chunk ${parts[i]![2]}: ${(r.reason as Error)?.message ?? r.reason}`);
  });
  for (const [, , c] of parts) if (!existsSync(resolve(out, `${c}.mp4`))) throw new Error(`chunk ${c} failed`);
  stage("chunks");
  writeFileSync(resolve(out, "list.txt"), parts.map(([, , c]) => `file '${c}.mp4'\n`).join(""));
  await ff(["-v", "error", "-y", "-f", "concat", "-safe", "0", "-i", resolve(out, "list.txt"), "-c", "copy", resolve(out, "work/video.mp4")], "concat");
  await ff(
    [
      "-v", "error", "-y", "-i", resolve(out, "work/video.mp4"), "-i", resolve(out, "audio.wav"), "-map", "0:v", "-map", "1:a",
      "-vf", "scale=in_range=pc:out_range=tv:out_color_matrix=bt709,format=yuv420p", "-color_range", "tv", "-colorspace", "bt709",
      // delivery cap: crf 17 quality, but never above 10 Mbit/s (phones, Instagram, TikTok, Safari choke on more), High@4.1
      "-c:v", "libx264", "-crf", "17", "-preset", "slow", "-maxrate", "10M", "-bufsize", "20M", "-profile:v", "high", "-level:v", "4.1",
      "-c:a", "aac", "-b:a", "256k", "-movflags", "+faststart", "-shortest", resolve(out, `${name}.mp4`),
    ],
    "final encode",
  );
  renameSync(resolve(out, "audio.wav"), resolve(out, "work/audio.wav"));
  for (const f of [...parts.map(([, , c]) => `${c}.mp4`), "list.txt"]) rmSync(resolve(out, f), { force: true });
  stage("concat+mux");
  s = t0;
  stage("total");
  log(await ffprobeStreams(resolve(out, `${name}.mp4`)));
}

// Fast check (what preview.sh did, without opening a player): fresh draft + current audio -> out/preview.mp4
export async function preview(film: Film, url: string) {
  const out = resolve(film.dir, "out");
  mkdirSync(resolve(out, "work"), { recursive: true });
  rmSync(resolve(out, "draft.mp4"), { force: true });
  await draft(film, url);
  await mixAudio(film, log);
  await ff(["-v", "error", "-y", "-i", resolve(out, "draft.mp4"), "-i", resolve(out, "audio.wav"), "-map", "0:v", "-map", "1:a", "-c:v", "copy", "-c:a", "aac", "-b:a", "192k", "-shortest", resolve(out, "preview.mp4")], "preview mux");
  renameSync(resolve(out, "draft.mp4"), resolve(out, "work/draft.mp4"));
  renameSync(resolve(out, "audio.wav"), resolve(out, "work/audio.wav"));
  log(await ffprobeStreams(resolve(out, "preview.mp4")));
}

// ---- QA scans on a rendered video ----

async function framesGray(path: string, size = 180) {
  const p = Bun.spawn([bin("ffmpeg"), "-v", "quiet", "-i", path, "-vf", `scale=${size}:${size},format=gray`, "-f", "rawvideo", "-"], { stdout: "pipe" });
  const buf = new Uint8Array(await new Response(p.stdout).arrayBuffer());
  if ((await p.exited) !== 0) throw new Error(`ffmpeg could not read ${path}`);
  const px = size * size;
  const fr: Uint8Array[] = [];
  for (let i = 0; i + px <= buf.length; i += px) fr.push(buf.subarray(i, i + px));
  return fr;
}
const mad = (a: Uint8Array, b: Uint8Array) => {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += Math.abs(a[i]! - b[i]!);
  return s / a.length;
};
const r = (x: number, d: number) => String(Math.round(x * 10 ** d) / 10 ** d);

// single-frame pops (diff spikes 3x their neighbours) and one-frame flashes
export async function pops(film: Film, path?: string) {
  const fr = await framesGray(path ?? resolve(film.dir, "out/video.mp4"));
  const d = fr.slice(1).map((f, i) => mad(f, fr[i]!));
  const hits: string[] = [];
  for (let i = 1; i < d.length - 1; i++) {
    const nb = Math.max(d[i - 1]!, d[i + 1]!, 0.3);
    if (d[i]! > 3 * nb && d[i]! > 2.0) hits.push(`  frame ${i + 1} t ${r((i + 1) / film.FPS, 3)} diff ${r(d[i]!, 2)} neighbours ${r(nb, 2)}`);
  }
  log(`pops: ${hits.length}`);
  hits.forEach((h) => log(h));
  // one-frame flash: two big diffs side by side mask each other above; frame n differs from both
  // neighbours while n-1 and n+1 look alike
  const flashes: string[] = [];
  for (let n = 1; n < fr.length - 1; n++) {
    const m = Math.min(d[n - 1]!, d[n]!);
    const skip = mad(fr[n + 1]!, fr[n - 1]!);
    if (m > 2.0 && skip < 0.35 * m) flashes.push(`  frame ${n} t ${r(n / film.FPS, 3)} diff ${r(m, 2)} n-1 vs n+1 ${r(skip, 2)}`);
  }
  log(`one-frame flashes: ${flashes.length}`);
  flashes.forEach((f) => log(f));
}

// A loop must match in position AND velocity: last frame ~ frame 0, and the motion entering frame 0
// (last -> 0) ~ the motion leaving it (0 -> 1). Fix velocity by adding the spring tails of the previous cycle.
export async function loopCheck(film: Film, path?: string) {
  const fr = await framesGray(path ?? resolve(film.dir, "out/video.mp4"));
  const steps = fr.slice(1).map((f, i) => mad(f, fr[i]!)).sort((a, b) => a - b);
  const seam = mad(fr[fr.length - 1]!, fr[0]!);
  const mid = steps.length / 2;
  const med = (steps.length % 2 ? steps[Math.floor(mid)]! : (steps[mid - 1]! + steps[mid]!) / 2) || 0.3;
  log(`seam diff ${seam.toFixed(2)} (median frame step ${med.toFixed(2)}) -> ${seam <= 2 * med ? "OK" : "JUMP: fix positions at t=0/T"}`);
  const vin = mad(fr[fr.length - 1]!, fr[fr.length - 2]!);
  const vout = mad(fr[1]!, fr[0]!);
  log(`velocity in ${vin.toFixed(2)} / out ${vout.toFixed(2)} -> ${Math.abs(vin - vout) <= Math.max(1.0, 0.5 * Math.max(vin, vout)) ? "OK" : "SPEED BREAK at the seam"}`);
}

// One JPEG still for the dashboard cards: seek to t (output time), #stage scaled to <width> px wide.
// Canvas = SPEC W/H, else the given size; the viewport grows (never crops) when #stage is bigger.
export async function poster(film: Film, url: string, outFile: string, t: number, width: number, size?: [number, number]) {
  const W = film.spec && typeof film.spec.W === "number" ? film.W : (size?.[0] ?? film.W);
  const H = film.spec && typeof film.spec.H === "number" ? film.H : (size?.[1] ?? film.H);
  let browser: Browser | null = null;
  try {
    browser = await chromium.launch({ args: launchArgs(["--mute-audio"]) });
    const { page } = await openPage(url, W, H, { browser, readyTimeout: 60_000 });
    const rect = "(() => { const r = (document.getElementById('stage') || document.body).getBoundingClientRect(); return [r.x, r.y, r.width, r.height]; })()";
    let [x, y, w, h] = (await page.evaluate(rect)) as number[];
    if (!(w! > 0) || !(h! > 0)) [x, y, w, h] = [0, 0, W, H];
    // stage bigger than the shape we were told: grow the viewport, never crop
    if (x! + w! > W || y! + h! > H) await page.setViewportSize({ width: Math.trunc(x! + w! + 0.5), height: Math.trunc(y! + h! + 0.5) });
    await page.evaluate(`window.seek(${t})`);
    await page.evaluate("new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))");
    const cdp = await page.context().newCDPSession(page);
    const res = (await cdp.send("Page.captureScreenshot", { format: "jpeg", quality: 82, clip: { x: x!, y: y!, width: w!, height: h!, scale: width / w! } })) as { data: string };
    await Bun.write(outFile, Buffer.from(res.data, "base64"));
  } finally {
    await browser?.close().catch(() => {});
  }
}

