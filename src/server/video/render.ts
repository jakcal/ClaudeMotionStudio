// Render queue: every final render runs here, in code, one at a time (no agent, no cost).
// code     = copy the voice in, re-time the film to it (retime.ts), write the .srt, render (pipeline/render.ts final), package when every language is done.
// timeline = render the film exactly as the timeline editor left it (no re-timing).
// A language that can't be mapped cleanly is handed to the agent: renders[lang] = "agent" (see agentRenderWork).
// Jobs are rows in render_jobs, so a restart re-queues the one that was running.
import { appendFileSync, copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { and, asc, desc, eq, inArray } from "drizzle-orm";
import { db, schema } from "../db/client";
import { getSettings } from "../settings";
import { appUrl, sendNtfy } from "../notify";
import { env } from "../env";
import { spawnEnv } from "./bin";
import { videoConfig, videoDay } from "./config";
import { alertOnce, getProject, getVideo, listVideos, setVideoStatus, upsertVideo, voiceFiles, type Video } from "./ledger";
import { listLanguages } from "./languages";
import { parseScripts } from "./scripts";
import { agentFiles, readSpec, renderJob, resetTimeline, writeSpec } from "./timeline";
import { duration, lineFit, measure, pickPauses, retimeSpec, srt, type Speech } from "./retime";
import { loadFilm } from "../../../pipeline/render/film";
import { videoRun, videoRunning } from "./runner";
import { killTree as killOrphans, snapshot } from "./agentStream";

export type JobRow = typeof schema.renderJobs.$inferSelect;
type Kind = "code" | "timeline";
type Outcome = { state: "done" | "failed" | "agent"; error?: string };

const TIMEOUT_MS = 20 * 60_000;
const filmDir = (id: string, lang: string) => resolve(videoConfig().workDir, id, lang);
const inboxVoice = (id: string, lang: string) => resolve(videoConfig().voiceInbox, `${id}_${lang}.mp3`);
const scriptsPath = (v: Video) => (v.scripts_md ? resolve(v.scripts_md) : resolve(videoConfig().scriptsOut, `${v.id}.md`));
const r2 = (x: number) => Math.round(x * 100) / 100;

// What runs now (also mirrored into timeline.ts renderJob.current for older readers).
export const renderQueue = {
  current: null as null | { id: number; videoId: string; lang: string; kind: Kind; stage: string; startedAt: number },
  child: null as null | { pid: number },
};

let log: string[] = [];
const note = (line: string) => {
  log.push(line);
  console.log(`[render] ${line}`);
};
const stage = (s: string) => {
  if (renderQueue.current) renderQueue.current.stage = s;
};

// ---- queue ----

const jobs = () => db.select().from(schema.renderJobs);

// Boot: a job left running by a restart goes back to the queue.
export function initRenderQueue() {
  db.update(schema.renderJobs).set({ state: "queued", startedAt: null }).where(eq(schema.renderJobs.state, "running")).run();
}

// Add jobs (one per language), skipping a language that already has one queued or running of that kind.
export function enqueueRender(videoId: string, langs: string[], opts: { kind?: Kind; reason?: string } = {}): JobRow[] {
  const kind = opts.kind ?? "code";
  const open = jobs()
    .where(and(eq(schema.renderJobs.videoId, videoId), eq(schema.renderJobs.kind, kind), inArray(schema.renderJobs.state, ["queued", "running"])))
    .all();
  const out: JobRow[] = [];
  for (const lang of langs) {
    const has = open.find((j) => j.lang === lang);
    if (has) {
      out.push(has);
      continue;
    }
    out.push(db.insert(schema.renderJobs).values({ videoId, lang, kind, reason: opts.reason ?? null, state: "queued", createdAt: Date.now() }).returning().all()[0]!);
  }
  queueMicrotask(kickRenders);
  return out;
}

// The agent's render-only job owns Chromium; a final render from anyone else (agent, a killed server's leftovers) too.
export const RENDER_PROC = "render\\.ts .+ (final|chunk|full)( |$)";
function blocked(): string | null {
  if (videoRunning() && (videoRun as unknown as { task?: string }).task === "render") return "the agent is rendering";
  const p = Bun.spawnSync(["pgrep", "-f", RENDER_PROC], { stdout: "pipe" });
  if (p.exitCode === 0 && p.stdout.toString().trim()) return "another render is running";
  return null;
}

let pumping = false;
export let queueBlocked: string | null = null;

export function kickRenders() {
  if (pumping) return;
  pumping = true;
  void (async () => {
    try {
      for (;;) {
        const next = jobs().where(eq(schema.renderJobs.state, "queued")).orderBy(asc(schema.renderJobs.id)).limit(1).all()[0];
        if (!next) break;
        queueBlocked = blocked();
        if (queueBlocked) break;
        await runJob(next);
      }
    } catch (e) {
      console.error("[render] queue", e);
    } finally {
      pumping = false;
    }
  })();
}

// Scheduler tick (loop.ts, every 30 s): find what needs rendering, then run the queue.
// The scan respects paused; jobs already queued (user actions) run anyway.
export function renderTick() {
  if (!getSettings().paused) {
    const cfg = videoConfig();
    for (const v of listVideos({ status: "waiting_voice" })) {
      if (!v.langs.every((l) => existsSync(resolve(filmDir(v.id, l), "film.html")))) continue;
      const f = voiceFiles(v.id, cfg, v.langs);
      if (!v.langs.every((l) => f[l] != null)) continue;
      const todo = v.langs.filter((l) => v.renders[l] !== "done" && v.renders[l] !== "agent");
      if (todo.length) enqueueRender(v.id, todo, { reason: "all voices in" });
    }
    for (const v of listVideos({ status: "rendering" })) {
      const f = voiceFiles(v.id, cfg, v.langs);
      const todo = v.langs.filter((l) => !["done", "agent", "failed"].includes(v.renders[l] ?? "") && f[l] != null);
      if (todo.length) enqueueRender(v.id, todo, { reason: "pending render" });
    }
  }
  // every language done (by code or by the agent): package
  for (const v of listVideos({ status: "rendering" })) if (v.langs.every((l) => v.renders[l] === "done") && !isOpen(v.id)) void packageVideo(v.id).catch((e) => console.error("[render] package", e));
  kickRenders();
}

export const isOpen = (videoId: string) => jobs().where(and(eq(schema.renderJobs.videoId, videoId), inArray(schema.renderJobs.state, ["queued", "running"]))).all().length > 0;

// For the scheduler: the oldest video with languages the code could not render.
export function agentRenderWork(): { videoId: string; langs: string[]; reason: string } | null {
  const v = listVideos({ status: "rendering" })
    .filter((x) => x.langs.some((l) => x.renders[l] === "agent"))
    .sort((a, b) => a.created_at.localeCompare(b.created_at))[0];
  if (!v) return null;
  const langs = v.langs.filter((l) => v.renders[l] === "agent");
  const last = jobs()
    .where(and(eq(schema.renderJobs.videoId, v.id), eq(schema.renderJobs.state, "agent")))
    .orderBy(desc(schema.renderJobs.id))
    .all()
    .filter((j) => langs.includes(j.lang));
  // latest reason per language, languages with the same reason grouped
  const by = new Map<string, string[]>();
  for (const l of langs) {
    const e = last.find((j) => j.lang === l)?.error ?? "marked for the agent";
    by.set(e, [...(by.get(e) ?? []), l]);
  }
  const reason = [...by].map(([e, ls]) => `${ls.join(", ")}: ${e}`).join("; ");
  return { videoId: v.id, langs, reason };
}

// Page state: what runs (with stage and elapsed), what waits, the last finished jobs.
export function queueState() {
  const queued = jobs().where(eq(schema.renderJobs.state, "queued")).orderBy(asc(schema.renderJobs.id)).all();
  const cur = renderQueue.current;
  return {
    current: cur ? { ...cur, elapsedMs: Date.now() - cur.startedAt } : null,
    queued: queued.map((j, i) => ({ id: j.id, videoId: j.videoId, lang: j.lang, kind: j.kind, reason: j.reason, createdAt: j.createdAt, position: i + 1 + (cur ? 1 : 0) })),
    blocked: queued.length && !cur ? queueBlocked : null,
    recent: jobs().where(inArray(schema.renderJobs.state, ["done", "failed", "agent"])).orderBy(desc(schema.renderJobs.id)).limit(20).all().map(({ log: _l, ...j }) => j),
  };
}

export type LangRender = { id: number; kind: string; state: string; position: number | null; stage: string | null; elapsedMs: number | null; error: string | null; reason: string | null; endedAt: number | null };

// Latest job per language of one video, for its page.
export function queueFor(videoId: string): Record<string, LangRender> {
  const st = queueState();
  const rows = jobs().where(eq(schema.renderJobs.videoId, videoId)).orderBy(desc(schema.renderJobs.id)).limit(60).all();
  // per language: the running job, else the next queued one, else the latest finished one
  const rank = (j: JobRow) => (j.state === "running" ? 0 : j.state === "queued" ? 1 : 2);
  rows.sort((a, b) => rank(a) - rank(b) || (rank(a) === 1 ? a.id - b.id : b.id - a.id));
  const out: Record<string, LangRender> = {};
  for (const j of rows) {
    if (out[j.lang]) continue;
    const running = st.current?.id === j.id;
    out[j.lang] = {
      id: j.id,
      kind: j.kind,
      state: j.state,
      position: st.queued.find((q) => q.id === j.id)?.position ?? null,
      stage: running ? st.current!.stage : null,
      elapsedMs: running ? st.current!.elapsedMs : j.startedAt && j.endedAt ? j.endedAt - j.startedAt : null,
      error: j.error,
      reason: j.reason,
      endedAt: j.endedAt,
    };
  }
  return out;
}

export function renderingFilm(videoId: string, lang: string) {
  const c = renderQueue.current;
  return !!c && c.videoId === videoId && c.lang === lang;
}

// ---- one job ----

async function runJob(job: JobRow) {
  const startedAt = Date.now();
  log = [`${new Date(startedAt).toISOString()} ${job.kind} render ${job.videoId} ${job.lang} (${job.reason ?? "queued"})`];
  db.update(schema.renderJobs).set({ state: "running", startedAt, error: null }).where(eq(schema.renderJobs.id, job.id)).run();
  if (!roundStart.has(job.videoId)) roundStart.set(job.videoId, startedAt);
  renderQueue.current = { id: job.id, videoId: job.videoId, lang: job.lang, kind: job.kind as Kind, stage: "starting", startedAt };
  renderJob.current = { videoId: job.videoId, lang: job.lang, state: "running", startedAt };
  let out: Outcome = { state: "failed", error: "render crashed" };
  try {
    try {
      out = job.kind === "timeline" ? await timelineJob(job) : await codeJob(job);
    } catch (e) {
      out = { state: "failed", error: (e as Error).message.slice(0, 400) };
      // a throw mid-job (bad voice file, missing file) must not leave the language "pending": it would re-queue forever
      if (job.kind === "code") {
        try {
          if (getVideo(job.videoId)) {
            setRender(job.videoId, job.lang, "failed");
            await failVideo(job.videoId, `render ${job.lang}: ${out.error}`);
          }
        } catch (e2) {
          console.error("[render] fail path", e2);
        }
      }
    }
    const endedAt = Date.now();
    note(`${out.state}${out.error ? `: ${out.error}` : ""} in ${Math.round((endedAt - startedAt) / 1000)} s`);
    db.update(schema.renderJobs)
      .set({ state: out.state, error: out.error ?? null, log: log.join("\n").slice(-8000), endedAt })
      .where(eq(schema.renderJobs.id, job.id))
      .run();
    renderJob.current = { videoId: job.videoId, lang: job.lang, state: out.state === "done" ? "done" : "failed", startedAt, endedAt, error: out.error };
  } finally {
    renderQueue.current = null;
  }
}

// The timeline editor's render: the film as it is, then refresh the ready folder if there is one.
async function timelineJob(job: JobRow): Promise<Outcome> {
  const v = getVideo(job.videoId);
  if (!v) return { state: "failed", error: "video not found" };
  if (v.status === "posted") return { state: "failed", error: "posted videos are locked" };
  const dir = filmDir(v.id, job.lang);
  if (!existsSync(resolve(dir, "assets/vo.mp3"))) return { state: "failed", error: "no voice in this film yet" };
  const r = await finalRender(dir, `${v.id}_${job.lang}`, "timeline");
  if (!r.ok) return { state: "failed", error: r.error };
  const cur = getVideo(v.id)!;
  const name = `${v.id}_${job.lang}`;
  if (cur.ready_dir && existsSync(cur.ready_dir)) {
    for (const [src, ext] of [[resolve(dir, "out", `${name}.mp4`), "mp4"], [resolve(dir, `${name}.srt`), "srt"]] as const) {
      if (existsSync(src)) copyFileSync(src, resolve(cur.ready_dir, `${name}.${ext}`));
    }
    note(`copied to ${cur.ready_dir}`);
  }
  const renders = { ...cur.renders, [job.lang]: "done" };
  upsertVideo({ id: v.id, renders });
  if (cur.status === "rendering" && cur.langs.every((l) => renders[l] === "done") && !isOpenOther(v.id, job.id)) await packageVideo(v.id);
  return { state: "done" };
}

const isOpenOther = (videoId: string, id: number) =>
  jobs().where(and(eq(schema.renderJobs.videoId, videoId), inArray(schema.renderJobs.state, ["queued", "running"]))).all().some((j) => j.id !== id);

function setRender(id: string, lang: string, state: string) {
  const v = getVideo(id)!;
  upsertVideo({ id, renders: { ...v.renders, [lang]: state } });
}

async function codeJob(job: JobRow): Promise<Outcome> {
  const v = getVideo(job.videoId);
  if (!v) return { state: "failed", error: "video not found" };
  const lang = job.lang;
  if (!v.langs.includes(lang)) return { state: "failed", error: `${lang} is not one of this video's languages` };
  if (!["waiting_voice", "rendering", "ready_to_post"].includes(v.status)) return { state: "failed", error: `video is ${v.status}` };
  if (!existsSync(inboxVoice(v.id, lang))) return { state: "failed", error: `no voice file ${v.id}_${lang}.mp3` };
  if (v.status !== "rendering") setVideoStatus(v.id, "rendering");
  setRender(v.id, lang, "pending");

  stage("timing");
  const prep = await prepare(v, lang);
  if ("agent" in prep) {
    setRender(v.id, lang, "agent");
    note(`handed to the agent: ${prep.agent}`);
    return { state: "agent", error: prep.agent };
  }

  const dir = filmDir(v.id, lang);
  let r = await finalRender(dir, `${v.id}_${lang}`, "code");
  if (!r.ok) {
    note(`render failed (${r.error}), retrying once`);
    r = await finalRender(dir, `${v.id}_${lang}`, "code (retry)");
  }
  if (!r.ok) {
    await failVideo(v.id, `render ${lang}: ${r.error}`);
    setRender(v.id, lang, "failed");
    return { state: "failed", error: r.error };
  }
  setRender(v.id, lang, "done");
  const cur = getVideo(v.id)!;
  if (cur.status === "rendering" && cur.langs.every((l) => cur.renders[l] === "done") && !isOpenOther(v.id, job.id)) await packageVideo(v.id);
  return { state: "done" };
}

async function sameFile(a: string, b: string) {
  if (!existsSync(a) || !existsSync(b) || statSync(a).size !== statSync(b).size) return false;
  const h = (p: string) => new Bun.CryptoHasher("sha1").update(readFileSync(p)).digest("hex");
  return h(a) === h(b);
}

// When the current render round of a video started (daily log timing).
const roundStart = new Map<string, number>();

// Everything before the render: timeline rule, checks, voice in, re-time, .srt. { agent } = can't map it cleanly.
async function prepare(v: Video, lang: string): Promise<{ ok: true } | { agent: string }> {
  const dir = filmDir(v.id, lang);
  const html0 = resolve(dir, "film.html");
  if (!existsSync(html0)) return { agent: "no film.html" };
  const voice = inboxVoice(v.id, lang);

  // The user re-timed this film on the timeline: same recording = render it as it is; new recording = reset.
  const a = agentFiles(dir);
  if (existsSync(a.edits)) {
    if (await sameFile(voice, a.vo)) {
      note("timeline edits kept: same voice recording, rendered as it is (no re-timing)");
      return { ok: true };
    }
    resetTimeline(dir);
    for (const f of [a.edits, a.html, a.vo]) rmSync(f, { force: true });
    for (const f of readdirSync(dir)) if (f.endsWith(".srt.agent")) rmSync(resolve(dir, f), { force: true });
    note("new voice recording: the user's timeline edits were reset (timeline.json, film.agent.html, vo.agent.mp3, *.srt.agent removed)");
  }

  const html = readFileSync(html0, "utf8");
  const spec = readSpec(html);
  if (!spec) return { agent: "film.html has no SPEC block" };
  const scenes = spec.lines;
  if (!Array.isArray(scenes) || !scenes.length || scenes.some((x) => typeof x !== "number")) return { agent: "SPEC has no lines (scene starts)" };
  if (!/SPEC\.T\b/.test(html) || !/SPEC\.WARP\b/.test(html)) return { agent: "film.html does not read T and WARP from SPEC" };
  const md = scriptsPath(v);
  if (!existsSync(md)) return { agent: "no scripts file" };
  const lines = parseScripts(readFileSync(md, "utf8"), Object.fromEntries(listLanguages().map((l) => [l.code, l.label]))).langs[lang]?.lines ?? [];
  const n = lines.length;
  if (!n) return { agent: `no ${lang} lines in the scripts file` };
  if (scenes.length !== n && scenes.length !== n + 1) return { agent: `SPEC has ${scenes.length} scene starts for ${n} spoken lines` };

  // where the voice the film is timed to stopped talking (keeps the end card's hold)
  const old = resolve(dir, "assets/vo.mp3");
  let oldEnd: number | null = null;
  if (existsSync(old)) {
    try {
      const o = await measure(old);
      if (o.dur <= spec.T + 1) oldEnd = o.end;
    } catch {}
  }
  copyFileSync(voice, old);
  note(`voice ${v.id}_${lang}.mp3 -> assets/vo.mp3 (${r2(await duration(old))} s)`);

  let s: Speech = await measure(old);
  let picked = pickPauses(s, lines);
  if (!picked) {
    const s2 = await measure(old, -30, 0.1);
    note(`${s.pauses.length} pauses at -35 dB / 0.15 s, ${s2.pauses.length} at -30 dB / 0.1 s`);
    s = s2;
    picked = pickPauses(s, lines);
  }
  if (!picked) return { agent: `${s.pauses.length} pauses in the voice for ${n} lines (needs ${n - 1})` };
  const bad = lineFit(s, picked, lines);
  if (bad) return { agent: bad };

  let rt;
  try {
    rt = retimeSpec(spec, n, s, picked, oldEnd);
  } catch (e) {
    return { agent: (e as Error).message };
  }
  writeFileSync(resolve(dir, "film.prev.html"), html);
  writeFileSync(html0, writeSpec(html, rt.spec));
  writeFileSync(resolve(dir, `${v.id}_${lang}.srt`), srt(lines, rt.spans));
  note(`lines at ${rt.spans.map((x) => r2(x.start)).join(", ")} (speech ends ${r2(s.end)} s, ${rt.note})`);
  note(`T ${spec.T} -> ${rt.spec.T}`);
  note(`WARP before ${JSON.stringify(spec.WARP)}`);
  note(`WARP after  ${JSON.stringify(rt.spec.WARP)}`);
  return { ok: true };
}

// Kill the renderer and its Chromium / ffmpeg children.
function killTree(pid: number) {
  const kids = Bun.spawnSync(["pgrep", "-P", String(pid)], { stdout: "pipe" }).stdout.toString().split(/\s+/).filter(Boolean).map(Number);
  for (const k of kids) killTree(k);
  try {
    process.kill(pid, "SIGKILL");
  } catch {}
}

export function stopRenders() {
  if (renderQueue.child) killTree(renderQueue.child.pid);
  renderQueue.child = null;
}
// the job row stays "running": the next boot puts it back in the queue
process.on("exit", stopRenders);

// The final render (pipeline/render.ts <film> final <name>). ok = exit 0 and the video and audio streams end within 0.1 s of each other.
async function finalRender(dir: string, name: string, what: string): Promise<{ ok: true } | { ok: false; error: string }> {
  stage("audio");
  mkdirSync(resolve(dir, "out/work"), { recursive: true });
  const t0 = Date.now();
  const p = Bun.spawn([process.execPath, resolve(env.root, "pipeline/render.ts"), dir, "final", name], { cwd: dir, env: spawnEnv(), stdout: "pipe", stderr: "pipe" });
  renderQueue.child = { pid: p.pid };
  // remember the renderer's children while they hang under it: after it exits they are orphans we can't trace
  const seen = new Map<number, number>();
  const snap = setInterval(() => {
    snapshot(p.pid, seen);
  }, 5000);
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    killTree(p.pid);
  }, TIMEOUT_MS);
  const outLines: string[] = [];
  let frames = 0;
  let total = 0;
  try {
    const f = loadFilm(dir);
    total = Math.round(f.T * f.FPS);
  } catch {}
  const readOut = (async () => {
    const dec = new TextDecoder();
    let buf = "";
    for await (const chunk of p.stdout) {
      buf += dec.decode(chunk, { stream: true });
      let i: number;
      while ((i = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, i).trim();
        buf = buf.slice(i + 1);
        if (!line) continue;
        outLines.push(line);
        if (/^audio ->|^stage audio/.test(line)) stage("frames");
        else if (/^frame \d+\/\d+/.test(line)) {
          frames++;
          // each chunk prints every 60th frame
          if (total) stage(`frames ${Math.min(99, Math.round((Math.max(0, frames - 3) * 60 * 100) / total))}%`);
        } else if (/^video ->|^stage chunks/.test(line)) stage("encode");
      }
    }
    if (buf.trim()) outLines.push(buf.trim());
  })();
  const errText = new Response(p.stderr).text().catch(() => "");
  const code = await p.exited;
  clearInterval(snap);
  // a leftover child can hold stdout/stderr open after the renderer exits: wait 10 s at most, then kill what is left
  const drained = await Promise.race([Promise.all([errText, readOut]).then(() => true), Bun.sleep(10_000).then(() => false)]);
  if (!drained) {
    note("the renderer exited but its output stayed open: killing leftover render processes");
    killOrphans(p.pid, seen);
  }
  const err = drained ? await errText : "";
  clearTimeout(timer);
  renderQueue.child = null;
  const secs = Math.round((Date.now() - t0) / 1000);
  const stdout = outLines.filter((l) => !/^frame \d+\/\d+/.test(l)).join("\n");
  try {
    writeFileSync(resolve(dir, "out/final.log"), `${new Date().toISOString()} studio ${what} render exit ${code} in ${secs} s\n--- stdout\n${stdout}\n--- stderr\n${err}`);
  } catch {}
  note(`render ${what}: exit ${code} in ${secs} s`);
  for (const l of stdout.split("\n").slice(-8)) if (l) note(`  ${l}`);
  if (timedOut) return { ok: false, error: `timeout after ${TIMEOUT_MS / 60000} min` };
  if (code !== 0) return { ok: false, error: (err.trim().split("\n").slice(-3).join(" ") || stdout.split("\n").slice(-2).join(" ") || `exit ${code}`).slice(0, 400) };
  const dur = (k: string) => Number(stdout.match(new RegExp(`codec_type=${k}\\|duration=([\\d.]+)`))?.[1]);
  const vd = dur("video");
  const ad = dur("audio");
  if (!(vd > 0) || !(ad > 0)) return { ok: false, error: "the renderer printed no video/audio durations" };
  if (Math.abs(vd - ad) > 0.1) return { ok: false, error: `video ${vd} s vs audio ${ad} s` };
  if (!existsSync(resolve(dir, "out", `${name}.mp4`))) return { ok: false, error: `out/${name}.mp4 missing` };
  note(`streams: video ${vd} s, audio ${ad} s`);
  return { ok: true };
}

// ---- package (prompt section H) ----

// "## Captions, hashtags, UTM links ..." section of the scripts file, heading included, verbatim.
function captions(md: string) {
  const ls = md.split("\n");
  const i = ls.findIndex((l) => /^## Captions/i.test(l));
  if (i < 0) return null;
  let j = ls.findIndex((l, k) => k > i && /^#{1,2} /.test(l));
  if (j < 0) j = ls.length;
  return `${ls.slice(i, j).join("\n")}\n`;
}

export async function packageVideo(id: string) {
  const v = getVideo(id);
  if (!v) return;
  const t0 = Date.now();
  const cfg = videoConfig();
  const dir = v.ready_dir && existsSync(v.ready_dir) ? v.ready_dir : resolve(cfg.readyDir, videoDay(cfg), v.id);
  mkdirSync(dir, { recursive: true });
  for (const l of v.langs) {
    const name = `${v.id}_${l}`;
    const mp4 = resolve(filmDir(v.id, l), "out", `${name}.mp4`);
    if (!existsSync(mp4)) return failVideo(v.id, `package: ${name}.mp4 missing`);
    copyFileSync(mp4, resolve(dir, `${name}.mp4`));
    const s = resolve(filmDir(v.id, l), `${name}.srt`);
    if (existsSync(s)) copyFileSync(s, resolve(dir, `${name}.srt`));
  }
  const project = getProject(v.project_id);
  const md = existsSync(scriptsPath(v)) ? readFileSync(scriptsPath(v), "utf8") : "";
  writeFileSync(resolve(dir, "post.md"), `# ${v.id} · ${project?.name ?? v.project_id} · post\n\n${captions(md) ?? "No captions section in the scripts file.\n"}`);
  setVideoStatus(v.id, "ready_to_post", null, { readyDir: dir });
  const firstAt = roundStart.get(v.id) ?? t0;
  roundStart.delete(v.id);
  try {
    appendFileSync(cfg.dailyLog, `${new Date().toISOString()} studio rendered ${v.id} (${v.langs.join(",")}) in ${Math.round((Date.now() - firstAt) / 1000)}s\n`);
  } catch {}
  note(`packaged in ${dir}`);
  const cur = getVideo(v.id)!;
  if (!cur.notified.ready) {
    upsertVideo({ id: v.id, notified: { ...cur.notified, ready: new Date().toISOString() } });
    const s = getSettings();
    await sendNtfy(s, {
      title: `✅ Ready to post · ${v.id}`,
      message: `${project?.name ?? v.project_id}: ready to post. Download it on the studio page.`,
      click: `${appUrl(s)}/#/video/${encodeURIComponent(v.id)}`,
      priority: 3,
      tags: ["white_check_mark"],
    });
  }
}

async function failVideo(id: string, reason: string) {
  setVideoStatus(id, "failed", reason.slice(0, 300));
  for (const j of jobs().where(and(eq(schema.renderJobs.videoId, id), eq(schema.renderJobs.state, "queued"))).all()) {
    db.update(schema.renderJobs).set({ state: "failed", error: "video failed", endedAt: Date.now() }).where(eq(schema.renderJobs.id, j.id)).run();
  }
  if (!alertOnce(`video:failed:${id}`)) return;
  const s = getSettings();
  await sendNtfy(s, { title: `❌ Render failed · ${id}`, message: reason.slice(0, 300), click: `${appUrl(s)}/#/video/${encodeURIComponent(id)}`, priority: 4, tags: ["x"] });
}
