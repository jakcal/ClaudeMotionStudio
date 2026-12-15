import { Hono } from "hono";
import { existsSync, mkdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { extname, resolve, sep } from "node:path";
import { desc, eq } from "drizzle-orm";
import { db, schema } from "../db/client";
import { getSettings, updateSettings } from "../settings";
import { videoConfig } from "./config";
import { checkRepo } from "./ledger";
import { setRequestPart } from "./ledger";
import { addBrief, addRequest, cancelBrief, cancelRequest, getProject, listBriefs, listIdeas, listProjects, listRequests, madeToday, REQUEST_SCOPES, saveProject, setIdea, type VideoProject } from "./ledger";
import { deleteLanguage, langCodes, listLanguages, saveLanguage } from "./languages";
import { getVideo, listVideos, lockState, setVideoStatus, todayStats, upsertVideo, voiceFiles, type Video, type VideoStatus } from "./ledger";
import { startVideoRun, videoRun, videoRunning } from "./runner";
import { parseScripts } from "./scripts";
import { cpus } from "node:os";
import { autoWorkers, physicalCores } from "../../../pipeline/render/workers";
import { filmLength } from "../../../pipeline/render/film";
import { addMusic, deleteMusic, filmMusicGain, filmTrack, getMusic, listMusic, musicDir, trackFile, updateMusic } from "./music";
import { agentFiles, cueKinds, peaks, readEdits, readSpec, resetTimeline, saveTimeline, type Edits, type Hold, type Spec } from "./timeline";
import { enqueueRender, queueFor, queueState, renderingFilm } from "./render";
import { ASPECTS, isAspect, isLength, isPace, PACES, paceOf } from "./format";
import { peekStorage } from "./storage";
import { elevenKey, elevenModel, listVoices, subscription, tts } from "./eleven";
import { checkVfxIds } from "./vfx";
import { importMusic, mixkitBrowse, mixkitCategories } from "./sources";

export const video = new Hono();

const scriptsPath = (v: Video) => (v.scripts_md ? resolve(v.scripts_md) : resolve(videoConfig().scriptsOut, `${v.id}.md`));

// Ledger row + what is on disk, as the page shows it.
function enrich(v: Video) {
  const f = voiceFiles(v.id, videoConfig(), v.langs);
  const md = scriptsPath(v);
  return {
    ...v,
    missingVoice: v.langs.filter((l) => f[l] == null).map((l) => `${v.id}_${l}.mp3`),
    voices: Object.fromEntries(v.langs.map((l) => [l, f[l] != null])),
    films: Object.fromEntries(v.langs.map((l) => [l, existsSync(resolve(filmDir(v.id, l), "film.html"))])),
    // directed = a film has BRIEF.md; films without one came from the old one-template pass
    directed: v.langs.some((l) => existsSync(resolve(filmDir(v.id, l), "BRIEF.md"))),
    scriptsPath: md,
    hasScripts: existsSync(md),
  };
}

function tail(path: string, n: number) {
  try {
    return readFileSync(path, "utf8").trimEnd().split("\n").slice(-n);
  } catch {
    return [];
  }
}

video.get("/", (c) => {
  const s = getSettings();
  const cfg = videoConfig();
  const boot = db.select().from(schema.settings).where(eq(schema.settings.key, "_video_bootstrapped")).get();
  const lastRow = db.select().from(schema.runs).where(eq(schema.runs.stage, "video")).orderBy(desc(schema.runs.startedAt)).get();
  const rows = listVideos().map(enrich);
  const made = madeToday(cfg);
  return c.json({
    enabled: s.video_enabled,
    everyMin: s.video_every_min,
    model: s.video_model,
    langs: s.video_langs,
    paused: s.paused,
    bootstrapped: (boot?.value as string | undefined) ?? null,
    running: videoRunning(),
    runStartedAt: videoRunning() ? videoRun.startedAt : null,
    lastCheckAt: videoRun.lastCheckAt || null,
    nextCheckAt: s.video_enabled && videoRun.lastCheckAt ? videoRun.lastCheckAt + s.video_every_min * 60_000 : null,
    lastCheck: videoRun.lastCheck,
    lastRun: lastRow
      ? { at: lastRow.startedAt, ok: lastRow.ok, costUsd: lastRow.costUsd, durationMs: lastRow.durationMs, error: lastRow.error, result: videoRun.last?.runId === lastRow.id ? videoRun.last.result : (lastRow.error ?? (lastRow.durationMs == null ? "running" : "ok")) }
      : null,
    lock: lockState(cfg),
    stats: todayStats(cfg),
    log: tail(cfg.dailyLog, 14),
    paths: { inbox: cfg.voiceInbox, scripts: cfg.scriptsOut, ready: cfg.readyDir },
    projects: listProjects().map((p) => ({ id: p.id, name: p.name, prefix: p.prefix, enabled: p.enabled, perDay: p.perDay, langs: p.langs, hasBrief: !!p.brief.trim(), accent: p.brand.accent ?? null, hasLogo: !!p.brand.logo, made: made[p.id] ?? 0, length: p.length, pace: p.pace, aspect: p.aspect })),
    briefs: listBriefs({ limit: 30 }),
    languages: listLanguages(),
    ideas: listIdeas().filter((i) => i.status !== "dismissed").slice(0, 120),
    videos: rows,
  });
});

// Sidebar: projects with what needs the user, plus the agent state. Light, polled by every page.
video.get("/nav", (c) => {
  const s = getSettings();
  const made = madeToday(videoConfig());
  const vids = listVideos();
  const count = (pid: string, st: string[]) => vids.filter((v) => v.project_id === pid && st.includes(v.status)).length;
  const ideas = listIdeas().filter((i) => i.status === "proposed");
  return c.json({
    running: videoRunning(),
    runStartedAt: videoRunning() ? videoRun.startedAt : null,
    enabled: s.video_enabled,
    paused: s.paused,
    total: vids.length,
    storage: peekStorage(),
    projects: listProjects().map((p) => ({
      id: p.id,
      name: p.name,
      accent: p.brand.accent ?? null,
      enabled: p.enabled,
      perDay: p.perDay,
      made: made[p.id] ?? 0,
      videos: vids.filter((v) => v.project_id === p.id).length,
      needsVoice: count(p.id, ["waiting_voice"]),
      ready: count(p.id, ["ready_to_post"]),
      ideas: ideas.filter((i) => i.projectId === p.id).length,
    })),
  });
});

// Render queue (src/server/video/render.ts): what renders now, what waits, the last finished jobs.
video.get("/renders", (c) => c.json(queueState()));

// The agent may be touching this video's films: a render-only job, or an edit request on it.
const agentOn = (id: string) => {
  const run = videoRun as unknown as { task?: string; subject?: string };
  return videoRunning() && (run.task === "render" || run.subject === id || listRequests({ videoId: id, status: "pending" }).length > 0);
};

// Languages to render for a video whose voices are all in: everything not done yet (re-render resets them first).
const toRender = (v: Video) => v.langs.filter((l) => v.renders[l] !== "done" && v.renders[l] !== "agent");

// Render machine info for Settings > Rendering: what "auto" picks here.
video.get("/render-info", (c) => {
  const cores = physicalCores();
  return c.json({ physicalCores: cores, logicalCores: cpus().length, auto: autoWorkers(20 * 30, 30), setting: getSettings().render_workers });
});

// ---- music library (src/server/video/music.ts). Registered before /:id routes. ----
video.get("/music", (c) => {
  const vids = listVideos();
  const projects = listProjects();
  return c.json(
    listMusic().map((t) => ({
      ...t,
      videos: vids.filter((v) => v.music === t.id).length,
      defaultOf: projects.filter((p) => p.music === t.id).map((p) => p.name),
    })),
  );
});

video.post("/music", async (c) => {
  const body = await c.req.parseBody();
  const file = body.file;
  if (!(file instanceof File)) return c.json({ error: "no file" }, 400);
  if (!/\.(mp3|m4a|wav|aac|ogg)$/i.test(file.name)) return c.json({ error: "mp3, m4a, wav, aac or ogg" }, 400);
  if (file.size > 40 * 1024 * 1024) return c.json({ error: "over 40 MB" }, 400);
  const tmp = resolve(musicDir(), `.upload-${Date.now()}`);
  await Bun.write(tmp, file);
  try {
    const num = (k: string) => (typeof body[k] === "string" && body[k] !== "" ? Number(body[k]) : null);
    const t = await addMusic(tmp, {
      name: String(body.name || file.name.replace(/\.[a-z0-9]+$/i, "")),
      mood: typeof body.mood === "string" ? body.mood : "",
      bpm: num("bpm"),
      drop: num("drop"),
      source: typeof body.source === "string" && body.source ? body.source : "uploaded",
    });
    return c.json(t);
  } catch (e) {
    return c.json({ error: (e as Error).message }, 400);
  } finally {
    rmSync(tmp, { force: true });
  }
});

// Mixkit: categories, one page of a category, import a track (src/server/video/sources.ts).
video.get("/music/categories", async (c) => {
  try {
    return c.json(await mixkitCategories("music"));
  } catch (e) {
    return c.json({ error: (e as Error).message }, 502);
  }
});

video.get("/music/browse", async (c) => {
  try {
    const have = new Set(listMusic().map((t) => t.id));
    const items = await mixkitBrowse("music", c.req.query("category") ?? "", Number(c.req.query("page") ?? 1));
    return c.json(items.map((i) => ({ ...i, inLibrary: have.has(`mixkit-${i.id}`) })));
  } catch (e) {
    return c.json({ error: (e as Error).message }, 502);
  }
});

video.post("/music/import", async (c) => {
  type B = { id?: number; name?: string; mood?: string; author?: string | null };
  const b = await c.req.json<B>().catch(() => ({}) as B);
  try {
    return c.json(await importMusic({ id: Number(b.id), ...b }));
  } catch (e) {
    return c.json({ error: (e as Error).message }, 400);
  }
});

video.put("/music/:mid", async (c) => {
  const b = await c.req.json<{ name?: string; mood?: string; bpm?: number | null; drop?: number; source?: string | null; enabled?: boolean }>();
  try {
    return c.json(updateMusic(c.req.param("mid"), b));
  } catch (e) {
    return c.json({ error: (e as Error).message }, 400);
  }
});

video.delete("/music/:mid", (c) => {
  try {
    deleteMusic(c.req.param("mid"));
    return c.json({ ok: true });
  } catch (e) {
    return c.json({ error: `in use: ${(e as Error).message}` }, 409);
  }
});

video.get("/music/:mid/file", (c) => {
  const t = getMusic(c.req.param("mid"));
  if (!t || !existsSync(trackFile(t.id))) return c.json({ error: "not found" }, 404);
  return serveFile(trackFile(t.id), c.req.header("range"));
});

// ---- projects, studio prompts (briefs) and ideas. Registered before /:id routes. ----

video.get("/projects/:pid", (c) => {
  const p = getProject(c.req.param("pid"));
  if (!p) return c.json({ error: "not found" }, 404);
  const setup = listBriefs({ projectId: p.id }).find((b) => b.kind === "setup") ?? null;
  return c.json({ project: p, setup, running: videoRunning(), sourcesDir: resolve(videoConfig().home, "sources") });
});

video.get("/languages", (c) => c.json(listLanguages()));

// Link languages whose voice name matches an account voice exactly (e.g. the seeded "Badr - …" for Darija).
async function linkVoicesByName() {
  const unlinked = listLanguages().filter((l) => !l.voiceId && l.voice);
  if (!unlinked.length) return;
  const voices = await listVoices();
  for (const l of unlinked) {
    const m = voices.find((v) => v.name.trim().toLowerCase() === l.voice!.trim().toLowerCase());
    if (m) saveLanguage({ code: l.code, voiceId: m.id });
  }
}

video.get("/eleven", async (c) => {
  if (!elevenKey()) return c.json({ configured: false, model: elevenModel(), quota: null });
  await linkVoicesByName().catch(() => {});
  return c.json({ configured: true, model: elevenModel(), quota: await subscription() });
});

video.get("/eleven/voices", async (c) => {
  try {
    return c.json(await listVoices(c.req.query("refresh") === "1"));
  } catch (e) {
    return c.json({ error: (e as Error).message }, 502);
  }
});

video.put("/languages/:code", async (c) => {
  try {
    return c.json(saveLanguage({ ...(await c.req.json()), code: c.req.param("code") }));
  } catch (e) {
    return c.json({ error: (e as Error).message }, 400);
  }
});

video.delete("/languages/:code", (c) => {
  try {
    deleteLanguage(c.req.param("code"));
    return c.json({ ok: true });
  } catch (e) {
    return c.json({ error: (e as Error).message }, 409);
  }
});

video.post("/repos/check", async (c) => {
  const b = await c.req.json<{ urls?: string[] }>();
  const urls = [...new Set((b.urls ?? []).map((u) => u.trim()).filter(Boolean))].slice(0, 10);
  return c.json({ repos: await Promise.all(urls.map(checkRepo)) });
});

// New project set up by the agent: check the repos, create the row, queue a setup brief, start a run.
video.post("/projects/setup", async (c) => {
  const b = await c.req.json<{ name?: string; description?: string; repos?: string[]; site?: string; langs?: string[] }>();
  const description = b.description?.trim() ?? "";
  const urls = [...new Set((b.repos ?? []).map((u) => u.trim()).filter(Boolean))].slice(0, 10);
  if (!description && !urls.length) return c.json({ error: "describe the product or give at least one repo" }, 400);
  const repos = await Promise.all(urls.map(checkRepo));
  const ok = repos.filter((r) => r.ok);
  if (urls.length && !ok.length) return c.json({ error: "none of the repos is reachable from this Mac", repos }, 400);
  const slug = (v: string) => v.toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 30);
  const name = b.name?.trim() || ok[0]?.name || "New project";
  let id = slug(name) || "project";
  for (let n = 2; getProject(id); n++) id = `${slug(name).slice(0, 26)}-${n}`;
  const base = id.replace(/-/g, "").slice(0, 3).padEnd(2, "x");
  let prefix = base;
  for (let n = 2; listProjects().some((p) => p.prefix === prefix); n++) prefix = `${base.slice(0, 4)}${n}`;
  const langs = Array.isArray(b.langs) && b.langs.length ? langCodes().filter((l) => b.langs!.includes(l)) : ["en", "fr"];
  try {
    const project = saveProject({
      id,
      name,
      prefix,
      brief: "",
      sources: ok.map((r) => ({ name: r.name, url: r.url })),
      brand: b.site?.trim() ? { base_url: b.site.trim().replace(/\/$/, "") } : {},
      langs,
      perDay: 0,
      enabled: true,
    });
    const text = [
      description ? `What the user says about it:\n${description}` : "",
      ok.length ? `Repos:\n${ok.map((r) => `- ${r.name}: ${r.url}`).join("\n")}` : "",
      b.site?.trim() ? `Site: ${b.site.trim()}` : "",
      repos.some((r) => !r.ok) ? `Not reachable (skipped): ${repos.filter((r) => !r.ok).map((r) => r.url).join(", ")}` : "",
    ].filter(Boolean).join("\n\n");
    const brief = addBrief({ projectId: id, kind: "setup", text, count: 1, langs: null });
    const run = startVideoRun(`set up project ${name}`);
    return c.json({ project, brief, repos, run });
  } catch (e) {
    return c.json({ error: (e as Error).message, repos }, 400);
  }
});

video.post("/projects", async (c) => {
  const b = await c.req.json<Partial<VideoProject>>();
  try {
    if (!b.id || getProject(b.id)) throw new Error(b.id ? `project ${b.id} exists` : "id required");
    if (b.vfx != null) b.vfx = checkVfxIds(b.vfx);
    return c.json(saveProject({ langs: ["en", "fr"], perDay: 0, enabled: true, sources: [], brand: {}, brief: "", ...b, id: b.id }));
  } catch (e) {
    return c.json({ error: (e as Error).message }, 400);
  }
});

video.put("/projects/:pid", async (c) => {
  const b = await c.req.json<Partial<VideoProject>>();
  if (!getProject(c.req.param("pid"))) return c.json({ error: "not found" }, 404);
  try {
    const { id: _i, prefix: _p, createdAt: _c, updatedAt: _u, ...patch } = b;
    if (patch.vfx != null) patch.vfx = checkVfxIds(patch.vfx);
    return c.json(saveProject({ ...patch, id: c.req.param("pid") }));
  } catch (e) {
    return c.json({ error: (e as Error).message }, 400);
  }
});

video.post("/projects/:pid/logo", async (c) => {
  const p = getProject(c.req.param("pid"));
  if (!p) return c.json({ error: "not found" }, 404);
  const file = (await c.req.parseBody()).file;
  if (!(file instanceof File)) return c.json({ error: "no file" }, 400);
  const ext = extname(file.name).toLowerCase();
  if (![".svg", ".png", ".webp", ".jpg", ".jpeg"].includes(ext)) return c.json({ error: "svg, png, webp or jpg" }, 400);
  if (file.size > 5 * 1024 * 1024) return c.json({ error: "over 5 MB" }, 400);
  const dir = resolve(videoConfig().home, "projects", p.id);
  mkdirSync(dir, { recursive: true });
  await Bun.write(resolve(dir, `logo${ext}`), file);
  return c.json(saveProject({ id: p.id, brand: { ...p.brand, logo: `logo${ext}` } }));
});

video.get("/projects/:pid/logo", (c) => {
  const p = getProject(c.req.param("pid"));
  const name = p?.brand.logo;
  if (!p || !name) return c.json({ error: "no logo" }, 404);
  const own = resolve(videoConfig().home, "projects", p.id, name);
  const src = resolve(videoConfig().home, "sources", name);
  const path = !name.includes("/") && existsSync(own) ? own : existsSync(src) && src.startsWith(resolve(videoConfig().home, "sources") + sep) ? src : null;
  return path ? new Response(Bun.file(path), { headers: { "cache-control": "no-store" } }) : c.json({ error: "logo file not found" }, 404);
});

video.post("/briefs", async (c) => {
  const b = await c.req.json<{ projectId?: string; kind?: string; text?: string; count?: number; langs?: string[] | null; length?: string | null; pace?: string | null; aspect?: string | null; vfx?: string[] | null; runNow?: boolean }>();
  const text = b.text?.trim();
  if (!text) return c.json({ error: "describe the video" }, 400);
  if (text.length > 4000) return c.json({ error: "keep it under 4000 characters" }, 400);
  if (b.kind !== "make" && b.kind !== "brainstorm") return c.json({ error: "kind: make or brainstorm" }, 400);
  const p = getProject(b.projectId ?? "");
  if (!p) return c.json({ error: "pick a project" }, 400);
  if (!p.brief.trim()) return c.json({ error: `${p.name} has no brief yet: write one in its project settings first` }, 400);
  const count = Math.max(1, Math.min(b.kind === "make" ? 5 : 20, Math.round(b.count ?? (b.kind === "make" ? 1 : 6))));
  const langs = Array.isArray(b.langs) && b.langs.length ? langCodes().filter((l) => b.langs!.includes(l)) : null;
  if ((b.length != null && !isLength(b.length)) || (b.pace != null && !isPace(b.pace)) || (b.aspect != null && !isAspect(b.aspect))) return c.json({ error: "bad length, pace or shape" }, 400);
  let vfx: string[] = [];
  try {
    vfx = checkVfxIds(b.vfx);
  } catch (e) {
    return c.json({ error: (e as Error).message }, 400);
  }
  const brief = addBrief({ projectId: p.id, kind: b.kind, text, count, langs: langs?.length ? langs : null, length: b.length ?? null, pace: b.pace ?? null, aspect: b.aspect ?? null, vfx: vfx.length ? vfx : null });
  const run = b.runNow === false ? null : startVideoRun(`${b.kind} prompt for ${p.name}`);
  return c.json({ brief, run });
});

video.delete("/briefs/:bid", (c) => {
  cancelBrief(Number(c.req.param("bid")));
  return c.json({ ok: true });
});

video.post("/ideas/:iid", async (c) => {
  const b = await c.req.json<{ status?: string }>();
  if (b.status !== "approved" && b.status !== "dismissed" && b.status !== "proposed") return c.json({ error: "status: approved, dismissed or proposed" }, 400);
  try {
    const idea = setIdea(Number(c.req.param("iid")), b.status);
    const run = b.status === "approved" ? startVideoRun(`approved idea: ${idea.title.slice(0, 60)}`) : null;
    return c.json({ idea, run });
  } catch (e) {
    return c.json({ error: (e as Error).message }, 404);
  }
});

video.post("/settings", async (c) => {
  const b = await c.req.json<{ enabled?: boolean; everyMin?: number; langs?: string[]; model?: string }>();
  const patch: Parameters<typeof updateSettings>[0] = {};
  if (typeof b.enabled === "boolean") patch.video_enabled = b.enabled;
  if (typeof b.everyMin === "number") patch.video_every_min = Math.round(b.everyMin);
  if (b.model === "sonnet" || b.model === "opus") patch.video_model = b.model;
  if (Array.isArray(b.langs)) patch.video_langs = langCodes().filter((l) => b.langs!.includes(l));
  try {
    updateSettings(patch);
  } catch (e) {
    return c.json({ error: (e as Error).message }, 400);
  }
  return c.json({ ok: true });
});

video.post("/run", (c) => {
  const r = startVideoRun("run now (Video page)");
  return c.json(r, r.started ? 202 : 409);
});

video.get("/:id/scripts", (c) => {
  const v = getVideo(c.req.param("id"));
  if (!v) return c.json({ error: "not found" }, 404);
  const p = scriptsPath(v);
  if (!existsSync(p)) return c.json({ error: "no scripts file yet" }, 404);
  return c.text(readFileSync(p, "utf8"), 200, { "content-type": "text/markdown; charset=utf-8" });
});

const isLang = (l: string) => langCodes().includes(l);
const filmDir = (id: string, lang: string) => resolve(videoConfig().workDir, id, lang);
const MAX_VOICE_BYTES = 25 * 1024 * 1024;

// Render (all voices in) or re-render (after a hand edit or a bad render), through the render queue:
// the code re-times WARP to the voice and renders it, keeping the film as it is otherwise.
video.post("/:id/render", async (c) => {
  const v = getVideo(c.req.param("id"));
  if (!v) return c.json({ error: "not found" }, 404);
  const b = await c.req.json<{ lang?: string | null }>().catch(() => ({}) as { lang?: string | null });
  const langs = b.lang && isLang(b.lang) && v.langs.includes(b.lang) ? [b.lang] : v.langs;
  const f = voiceFiles(v.id, videoConfig(), v.langs);
  const missing = langs.filter((l) => f[l] == null);
  if (missing.length) return c.json({ error: `missing voice: ${missing.join(", ")}` }, 409);
  if (v.status === "posted") return c.json({ error: "already posted" }, 409);
  if (!["waiting_voice", "rendering", "ready_to_post", "failed"].includes(v.status)) return c.json({ error: `video is ${v.status}` }, 409);
  const noFilm = langs.filter((l) => !existsSync(resolve(filmDir(v.id, l), "film.html")));
  if (noFilm.length) return c.json({ error: `no film yet: ${noFilm.join(", ")}` }, 409);
  // pressing Render resets these languages (also ones handed to the agent) and queues them
  const renders = { ...v.renders };
  for (const l of langs) renders[l] = "pending";
  upsertVideo({ id: v.id, renders, attempts: 0 });
  if (v.status !== "waiting_voice") setVideoStatus(v.id, "rendering");
  const jobs = enqueueRender(v.id, langs, { reason: b.lang ? "Re-render button" : "Render button" });
  return c.json({ ok: true, jobs, queue: queueFor(v.id) });
});

const attach = (name: string) => ({ "content-disposition": `attachment; filename="${name}"`, "cache-control": "no-store" });

// Final mp4 / srt for one language: from the ready folder when packaged, else the film's out/.
function finalFile(v: Video, lang: string, ext: "mp4" | "srt") {
  const name = `${v.id}_${lang}.${ext}`;
  for (const dir of [v.ready_dir, resolve(filmDir(v.id, lang), "out"), filmDir(v.id, lang)]) {
    if (dir && existsSync(resolve(dir, name))) return { path: resolve(dir, name), name };
  }
  return null;
}

video.get("/:id/download/:lang/:kind", (c) => {
  const v = getVideo(c.req.param("id"));
  const lang = c.req.param("lang");
  const kind = c.req.param("kind");
  if (!v || !isLang(lang) || (kind !== "mp4" && kind !== "srt")) return c.json({ error: "not found" }, 404);
  const f = finalFile(v, lang, kind);
  if (!f) return c.json({ error: `no ${kind} yet` }, 404);
  return new Response(Bun.file(f.path), { headers: { ...attach(f.name), "content-type": kind === "mp4" ? "video/mp4" : "application/x-subrip" } });
});

// Zip streamed straight from the zip CLI.
function zipResponse(cwd: string, entries: string[], name: string, exclude: string[] = []) {
  const p = Bun.spawn(["zip", "-q", "-r", "-", ...entries, ...(exclude.length ? ["-x", ...exclude] : [])], { cwd, stdout: "pipe", stderr: "ignore" });
  return new Response(p.stdout, { headers: { ...attach(name), "content-type": "application/zip" } });
}

// Everything to post: all mp4s, srts and post.md (ready folder), else whatever finals exist.
video.get("/:id/package.zip", (c) => {
  const v = getVideo(c.req.param("id"));
  if (!v) return c.json({ error: "not found" }, 404);
  if (v.ready_dir && existsSync(v.ready_dir)) return zipResponse(v.ready_dir, ["."], `${v.id}.zip`);
  const files = v.langs.flatMap((l) => [finalFile(v, l, "mp4"), finalFile(v, l, "srt")]).filter((f): f is { path: string; name: string } => !!f);
  if (!files.length) return c.json({ error: "nothing rendered yet" }, 404);
  return zipResponse("/", files.map((f) => f.path.slice(1)), `${v.id}.zip`);
});

// Film source for hand edits (no renders / probes inside).
video.get("/:id/film-source/:lang", (c) => {
  const v = getVideo(c.req.param("id"));
  const lang = c.req.param("lang");
  if (!v || !isLang(lang) || !existsSync(resolve(filmDir(v.id, lang), "film.html"))) return c.json({ error: "not found" }, 404);
  // work files and backups stay out: renders, probes, draft frames, agent/timeline backups, contact sheets
  return zipResponse(filmDir(v.id, lang), ["."], `${v.id}_${lang}_film.zip`, [
    "out/*", "probe/*", "sub_*", "__pycache__/*", "*/__pycache__/*", "*.agent.*", "*.srt.agent", "film.prev.html", "*.chunk*", "contact*.png", "*/contact*.png", "*.tmp.*", ".DS_Store", "*/.DS_Store",
  ]);
});

// Upload an edited film.html (the previous one is kept as film.prev.html).
video.post("/:id/film/:lang", async (c) => {
  const v = getVideo(c.req.param("id"));
  const lang = c.req.param("lang");
  if (!v || !isLang(lang)) return c.json({ error: "not found" }, 404);
  if (v.status === "posted") return c.json({ error: "already posted" }, 409);
  const target = resolve(filmDir(v.id, lang), "film.html");
  if (!existsSync(target)) return c.json({ error: "no film yet" }, 404);
  const body = await c.req.parseBody();
  const file = body.file;
  if (!(file instanceof File)) return c.json({ error: "no file" }, 400);
  if (file.size > 2 * 1024 * 1024) return c.json({ error: "film.html over 2 MB" }, 400);
  const text = await file.text();
  if (!text.includes("window.seek")) return c.json({ error: "not a film: window.seek missing" }, 400);
  await Bun.write(resolve(filmDir(v.id, lang), "film.prev.html"), Bun.file(target));
  await Bun.write(target, text);
  return c.json({ ok: true });
});

// Edit request for the agent. Starts a run right away unless one is already going (it is picked up next).
video.post("/:id/requests", async (c) => {
  const b = await c.req.json<{ text?: string; lang?: string | null; scope?: string; voiceMode?: "part" | "full"; runNow?: boolean }>();
  const text = b.text?.trim();
  if (!text) return c.json({ error: "say what to change" }, 400);
  if (text.length > 2000) return c.json({ error: "keep it under 2000 characters" }, 400);
  const lang = b.lang && isLang(b.lang) ? b.lang : null;
  const scope = REQUEST_SCOPES.includes(b.scope as never) ? (b.scope as (typeof REQUEST_SCOPES)[number]) : "any";
  try {
    const r = addRequest({ videoId: c.req.param("id"), lang, scope, text, voiceMode: scope === "extend" ? (b.voiceMode ?? "part") : null });
    const run = b.runNow === false ? null : startVideoRun(`edit request on ${r.videoId}`);
    return c.json({ request: r, run });
  } catch (e) {
    return c.json({ error: (e as Error).message }, 404);
  }
});

// Part voice for an extend request: just the new lines, uploaded or generated. Saved next to the voices.
async function savePart(v: Video, rid: number, lang: string, data: ArrayBuffer | Blob) {
  const dir = resolve(videoConfig().voiceInbox, "parts");
  mkdirSync(dir, { recursive: true });
  const file = resolve(dir, `${v.id}_${lang}_part${rid}.mp3`);
  await Bun.write(file, data);
  const r = setRequestPart(rid, lang, file);
  return { ...r, run: r.complete ? startVideoRun(`voice part in for ${v.id}`) : null };
}

video.post("/:id/requests/:rid/part/:lang", async (c) => {
  const v = getVideo(c.req.param("id"));
  if (!v) return c.json({ error: "not found" }, 404);
  const file = (await c.req.parseBody()).file;
  if (!(file instanceof File)) return c.json({ error: "no file" }, 400);
  if (file.size > 25 * 1024 * 1024) return c.json({ error: "over 25 MB" }, 400);
  try {
    return c.json(await savePart(v, Number(c.req.param("rid")), c.req.param("lang"), file));
  } catch (e) {
    return c.json({ error: (e as Error).message }, 400);
  }
});

video.post("/:id/requests/:rid/part/:lang/generate", async (c) => {
  const v = getVideo(c.req.param("id"));
  const lang = c.req.param("lang");
  if (!v) return c.json({ error: "not found" }, 404);
  if (!elevenKey()) return c.json({ error: "ElevenLabs is not set up: add ELEVENLABS_API_KEY to .env" }, 400);
  const language = listLanguages().find((l) => l.code === lang);
  if (!language?.voiceId) return c.json({ error: `pick an ElevenLabs voice for ${language?.name ?? lang} on the Languages page` }, 400);
  const r = listRequests({ videoId: v.id }).find((x) => x.id === Number(c.req.param("rid")));
  const lines = r?.parts?.[lang]?.lines;
  if (!lines?.length) return c.json({ error: "this request is not waiting for that language" }, 409);
  try {
    const audio = await tts(language.voiceId, lines.join("\n"), { speed: PACES[paceOf(v.pace)].voiceSpeed });
    return c.json(await savePart(v, r!.id, lang, audio));
  } catch (e) {
    return c.json({ error: (e as Error).message }, 502);
  }
});

// Another shape of a video: a "reshape" request the agent turns into a sibling video (same script and voice).
video.post("/:id/reshape", async (c) => {
  const v = getVideo(c.req.param("id"));
  if (!v) return c.json({ error: "not found" }, 404);
  const b = await c.req.json<{ aspects?: string[] }>();
  const want = (b.aspects ?? []).filter(isAspect).filter((a) => a !== (v.aspect ?? "9:16"));
  if (!want.length) return c.json({ error: "pick a shape this video isn't in yet" }, 400);
  const have = new Set(listVideos().filter((x) => x.source_video === v.id || x.id === v.source_video).map((x) => x.aspect ?? "9:16"));
  const fresh = want.filter((a) => !have.has(a));
  if (!fresh.length) return c.json({ error: "those shapes exist already" }, 409);
  const text = `Make this video in ${fresh.map((a) => `${a} (${ASPECTS[a].w}×${ASPECTS[a].h}, ${ASPECTS[a].for})`).join(" and ")}: one new sibling video per shape, same script, voice and music, film recomposed for that shape.`;
  const r = addRequest({ videoId: v.id, lang: null, scope: "reshape", text });
  return c.json({ request: r, run: startVideoRun(`new shape for ${v.id}`) });
});

video.delete("/:id/requests/:rid", (c) => {
  cancelRequest(Number(c.req.param("rid")));
  return c.json({ ok: true });
});

// Last voice in (upload or generate): render now, even when paused (it is the user's action).
function queueAllVoices(id: string) {
  const v = getVideo(id);
  if (!v || v.status !== "waiting_voice") return null;
  if (!v.langs.every((l) => existsSync(resolve(filmDir(v.id, l), "film.html")))) return null;
  const langs = toRender(v);
  return langs.length ? enqueueRender(v.id, langs, { reason: "all voices in" }) : null;
}

// Generate one language's voice with ElevenLabs (on demand). Same file name and flow as an upload.
const generating = new Set<string>();
video.post("/:id/voice/:lang/generate", async (c) => {
  const v = getVideo(c.req.param("id"));
  const lang = c.req.param("lang");
  if (!v) return c.json({ error: "not found" }, 404);
  if (!isLang(lang) || !v.langs.includes(lang)) return c.json({ error: `lang must be one of ${v.langs.join(", ")}` }, 400);
  if (!["idea", "scripted", "waiting_voice", "failed"].includes(v.status)) return c.json({ error: `video is ${v.status}, voices are locked` }, 409);
  if (!elevenKey()) return c.json({ error: "ElevenLabs is not set up: add ELEVENLABS_API_KEY to .env and restart the studio" }, 400);
  const language = listLanguages().find((l) => l.code === lang)!;
  if (!language.voiceId) return c.json({ error: `pick an ElevenLabs voice for ${language.name} on the Languages page` }, 400);
  const md = scriptsPath(v);
  if (!existsSync(md)) return c.json({ error: "no scripts file yet" }, 409);
  const parsed = parseScripts(readFileSync(md, "utf8"), Object.fromEntries(listLanguages().map((l) => [l.code, l.label])));
  const lines = parsed.langs[lang]?.lines ?? [];
  if (!lines.length) return c.json({ error: `no ${language.name} script lines in the scripts file` }, 409);
  const key = `${v.id}_${lang}`;
  if (generating.has(key)) return c.json({ error: "already generating" }, 409);
  generating.add(key);
  try {
    const text = lines.join("\n");
    const audio = await tts(language.voiceId, text, { speed: PACES[paceOf(v.pace)].voiceSpeed });
    const cfg = videoConfig();
    mkdirSync(cfg.voiceInbox, { recursive: true });
    await Bun.write(resolve(cfg.voiceInbox, `${key}.mp3`), audio);
    const f = voiceFiles(v.id, cfg, v.langs);
    const complete = v.langs.every((l) => f[l] != null);
    const jobs = complete ? queueAllVoices(v.id) : null;
    return c.json({ ok: true, chars: text.length, complete, jobs, run: jobs?.length ? { started: true, reason: "render queued" } : null });
  } catch (e) {
    return c.json({ error: (e as Error).message }, 502);
  } finally {
    generating.delete(key);
  }
});

// Upload one voice file from the page: saved as VOICE_INBOX/{id}_{lang}.mp3, the agent picks it up on its next run.
video.post("/:id/voice/:lang", async (c) => {
  const v = getVideo(c.req.param("id"));
  const lang = c.req.param("lang");
  if (!v) return c.json({ error: "not found" }, 404);
  if (!isLang(lang) || !v.langs.includes(lang)) return c.json({ error: `lang must be one of ${v.langs.join(", ")}` }, 400);
  if (!["idea", "scripted", "waiting_voice", "failed"].includes(v.status)) return c.json({ error: `video is ${v.status}, voices are locked` }, 409);
  const body = await c.req.parseBody();
  const file = body.file;
  if (!(file instanceof File)) return c.json({ error: "no file" }, 400);
  if (file.size > MAX_VOICE_BYTES) return c.json({ error: "file over 25 MB" }, 400);
  if (extname(file.name).toLowerCase() !== ".mp3" && file.type !== "audio/mpeg") return c.json({ error: "mp3 only" }, 400);
  const cfg = videoConfig();
  mkdirSync(cfg.voiceInbox, { recursive: true });
  await Bun.write(resolve(cfg.voiceInbox, `${v.id}_${lang}.mp3`), file);
  // last missing voice in: render now instead of waiting for the next scheduled check
  const f = voiceFiles(v.id, cfg, v.langs);
  const complete = v.langs.every((l) => f[l] != null);
  const jobs = complete ? queueAllVoices(v.id) : null;
  return c.json({ ok: true, complete, jobs, run: jobs?.length ? { started: true, reason: "render queued" } : null });
});

video.get("/:id/voice/:lang", (c) => {
  const lang = c.req.param("lang");
  if (!isLang(lang) || !getVideo(c.req.param("id"))) return c.json({ error: "not found" }, 404);
  const p = resolve(videoConfig().voiceInbox, `${c.req.param("id")}_${lang}.mp3`);
  if (!existsSync(p)) return c.json({ error: "no voice yet" }, 404);
  return new Response(Bun.file(p), { headers: { "content-type": "audio/mpeg", "cache-control": "no-store" } });
});

// Film length in seconds (SPEC.T; render.py's T line in films made before the TypeScript renderer).
const filmSeconds = (id: string, lang: string): number | null => filmLength(filmDir(id, lang));

// One video with everything its page needs.
// ---- film timeline editor (src/server/video/timeline.ts) ----
function timelineCtx(id: string, lang: string) {
  const v = getVideo(id);
  if (!v || !v.langs.includes(lang)) return null;
  const dir = filmDir(v.id, lang);
  return existsSync(resolve(dir, "film.html")) ? { v, dir } : null;
}

video.get("/:id/timeline/:lang", async (c) => {
  const ctx = timelineCtx(c.req.param("id"), c.req.param("lang"));
  if (!ctx) return c.json({ error: "no film yet" }, 404);
  const { v, dir } = ctx;
  const lang = c.req.param("lang");
  const a = agentFiles(dir);
  const spec = readSpec(readFileSync(resolve(dir, "film.html"), "utf8"));
  const base = existsSync(a.html) ? readSpec(readFileSync(a.html, "utf8")) : spec;
  const md = scriptsPath(v);
  const parsed = existsSync(md) ? parseScripts(readFileSync(md, "utf8"), Object.fromEntries(listLanguages().map((l) => [l.code, l.label]))) : null;
  const voFile = existsSync(a.vo) ? a.vo : resolve(dir, "assets/vo.mp3");
  const wave = await peaks(voFile).catch(() => null);
  const q = queueFor(v.id)[lang] ?? null;
  const job = q ? { state: q.state, position: q.position, stage: q.stage, elapsedMs: q.elapsedMs, kind: q.kind, error: q.error } : null;
  const cur = queueState().current;
  const busy = cur ? `${cur.videoId} ${cur.lang}` : null;
  return c.json({
    editable: !!spec && v.status !== "posted",
    reason: !spec ? "This film was built before timelines: notes only until the agent rebuilds it." : v.status === "posted" ? "Posted videos are locked." : null,
    spec,
    base,
    edits: readEdits(dir),
    edited: existsSync(a.html),
    kinds: cueKinds(dir),
    lines: parsed?.langs[lang]?.lines ?? [],
    voice: wave ? { seconds: wave.seconds, peaks: wave.peaks } : null,
    hasVoice: existsSync(resolve(dir, "assets/vo.mp3")),
    music: { track: readEdits(dir).music?.track ?? filmTrack(dir), gain: filmMusicGain(dir), agentGain: filmMusicGain(dir, true) },
    agentRunning: agentOn(v.id),
    render: job,
    renderBusy: busy,
  });
});

video.put("/:id/timeline/:lang", async (c) => {
  const ctx = timelineCtx(c.req.param("id"), c.req.param("lang"));
  if (!ctx) return c.json({ error: "no film yet" }, 404);
  if (ctx.v.status === "posted") return c.json({ error: "posted videos are locked" }, 409);
  if (agentOn(ctx.v.id)) return c.json({ error: "the agent is working on this video: save when its run ends" }, 409);
  if (renderingFilm(ctx.v.id, c.req.param("lang"))) return c.json({ error: "this film is rendering: save when it ends" }, 409);
  const b = await c.req.json<{ spec?: Spec; holds?: Hold[]; music?: Edits["music"] }>();
  if (!b.spec) return c.json({ error: "no spec" }, 400);
  try {
    await saveTimeline(ctx.dir, b.spec, { holds: b.holds ?? [], music: b.music ?? null });
    return c.json({ ok: true });
  } catch (e) {
    return c.json({ error: (e as Error).message }, 400);
  }
});

video.post("/:id/timeline/:lang/reset", (c) => {
  const ctx = timelineCtx(c.req.param("id"), c.req.param("lang"));
  if (!ctx) return c.json({ error: "no film yet" }, 404);
  if (agentOn(ctx.v.id) || renderingFilm(ctx.v.id, c.req.param("lang"))) return c.json({ error: "busy: try when the run or render ends" }, 409);
  return c.json({ ok: resetTimeline(ctx.dir) });
});

// Render this language with pipeline/render.ts through the render queue: no agent run, keeps the timeline exactly.
video.post("/:id/timeline/:lang/render", (c) => {
  const ctx = timelineCtx(c.req.param("id"), c.req.param("lang"));
  if (!ctx) return c.json({ error: "no film yet" }, 404);
  const { v, dir } = ctx;
  const lang = c.req.param("lang");
  if (v.status === "posted") return c.json({ error: "posted videos are locked" }, 409);
  if (!existsSync(resolve(dir, "assets/vo.mp3"))) return c.json({ error: "no voice in this film yet" }, 409);
  if (agentOn(v.id)) return c.json({ error: "the agent is working on this video: render when its run ends" }, 409);
  const [job] = enqueueRender(v.id, [lang], { kind: "timeline", reason: "timeline Render button" });
  return c.json({ ok: true, job, queue: queueFor(v.id) });
});

video.get("/:id", (c) => {
  const v = getVideo(c.req.param("id"));
  if (!v) return c.json({ error: "not found" }, 404);
  const cfg = videoConfig();
  const f = voiceFiles(v.id, cfg, v.langs);
  const md = scriptsPath(v);
  const rq = queueFor(v.id);
  const langs = Object.fromEntries(
    v.langs.map((l) => {
      const mp4 = `out/${v.id}_${l}.mp4`;
      return [l, { dir: filmDir(v.id, l), voice: f[l] != null, film: existsSync(resolve(filmDir(v.id, l), "film.html")), seconds: filmSeconds(v.id, l), filmVoice: existsSync(resolve(filmDir(v.id, l), "assets/vo.mp3")), mp4: existsSync(resolve(filmDir(v.id, l), mp4)) ? mp4 : null, render: v.renders[l] ?? null, job: rq[l] ?? null }];
    }),
  );
  const raw = existsSync(md) ? readFileSync(md, "utf8") : null;
  const ids = listVideos().map((x) => x.id);
  const i = ids.indexOf(v.id);
  return c.json({
    video: enrich(v),
    // the same video in other shapes (siblings share a source)
    shapes: (() => {
      const root = v.source_video ?? v.id;
      return listVideos()
        .filter((x) => x.id === root || x.source_video === root)
        .map((x) => ({ id: x.id, aspect: x.aspect ?? "9:16", status: x.status }));
    })(),
    langs,
    scripts: raw,
    parsed: raw ? parseScripts(raw, Object.fromEntries(listLanguages().map((l) => [l.code, l.label]))) : null,
    scriptsPath: md,
    voiceInbox: cfg.voiceInbox,
    voiceNames: Object.fromEntries(listLanguages().map((l) => [l.code, l.voice])),
    elevenModel: cfg.raw.ELEVEN_MODEL ?? null,
    project: (() => { const p = getProject(v.project_id); return p ? { id: p.id, name: p.name, accent: p.brand.accent ?? null } : null; })(),
    requests: listRequests({ videoId: v.id }).reverse(),
    running: videoRunning(),
    newer: i > 0 ? ids[i - 1] : null,
    older: i >= 0 && i < ids.length - 1 ? ids[i + 1] : null,
  });
});

// A file with Range support (the browser seeks audio/video with it).
function serveFile(p: string, rangeHeader: string | undefined) {
  const file = Bun.file(p);
  const range = rangeHeader?.match(/bytes=(\d*)-(\d*)/);
  if (range) {
    const size = file.size;
    const start = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]));
    const end = range[1] && range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
    return new Response(file.slice(start, end + 1), {
      status: 206,
      headers: { "content-range": `bytes ${start}-${end}/${size}`, "accept-ranges": "bytes", "content-length": String(end - start + 1), "content-type": file.type, "cache-control": "no-store" },
    });
  }
  return new Response(file, { headers: { "accept-ranges": "bytes", "cache-control": "no-store" } });
}

// Live film preview: serves the film folder (film.html + assets) read-only, no path escapes.
video.get("/:id/film/:lang/*", (c) => {
  const id = c.req.param("id");
  const lang = c.req.param("lang");
  if (!isLang(lang) || !getVideo(id)) return c.json({ error: "not found" }, 404);
  const root = filmDir(id, lang);
  const rest = decodeURIComponent(c.req.path.split(`/film/${lang}/`)[1] ?? "") || "film.html";
  const p = resolve(root, rest);
  if (!p.startsWith(root + sep) || !existsSync(p) || !statSync(p).isFile()) return c.json({ error: "not found" }, 404);
  return serveFile(p, c.req.header("range"));
});

// Bulk archive: { ids }. Skips posted and rendering videos.
video.post("/archive", async (c) => {
  const b = await c.req.json<{ ids?: string[] }>().catch(() => ({}) as { ids?: string[] });
  const done: string[] = [];
  for (const id of Array.isArray(b.ids) ? b.ids : []) {
    const v = getVideo(String(id));
    if (!v || ["posted", "rendering", "archived"].includes(v.status)) continue;
    setVideoStatus(v.id, "archived", `archived from ${v.status}`);
    done.push(v.id);
  }
  return c.json({ ok: true, archived: done });
});

video.post("/:id/:action", (c) => {
  const v = getVideo(c.req.param("id"));
  if (!v) return c.json({ error: "not found" }, 404);
  const action = c.req.param("action");
  if (action === "posted") {
    if (v.status !== "ready_to_post") return c.json({ error: `video is ${v.status}` }, 409);
    return c.json(setVideoStatus(v.id, "posted"));
  }
  if (action === "skip") {
    if (v.status === "posted") return c.json({ error: "already posted" }, 409);
    return c.json(setVideoStatus(v.id, "failed", "skipped by user"));
  }
  if (action === "archive") {
    if (v.status === "archived") return c.json(v);
    if (v.status === "posted" || v.status === "rendering") return c.json({ error: `video is ${v.status}` }, 409);
    return c.json(setVideoStatus(v.id, "archived", `archived from ${v.status}`));
  }
  if (action === "unarchive") {
    if (v.status !== "archived") return c.json({ error: `video is ${v.status}` }, 409);
    const prev = /^archived from (\w+)$/.exec(v.fail_reason ?? "")?.[1];
    return c.json(setVideoStatus(v.id, prev && prev !== "archived" ? (prev as VideoStatus) : "waiting_voice"));
  }
  if (action === "retry") {
    if (v.status !== "failed") return c.json({ error: `video is ${v.status}` }, 409);
    // previous step: voices asked for -> render again (unfinished languages back to pending), else voice handoff, else idea
    const renders = Object.fromEntries(Object.entries(v.renders).map(([l, st]) => [l, st === "done" ? st : "pending"]));
    const prev = v.notified.voice ? "waiting_voice" : existsSync(scriptsPath(v)) ? "scripted" : "idea";
    upsertVideo({ id: v.id, attempts: 0, renders });
    return c.json(setVideoStatus(v.id, prev));
  }
  return c.json({ error: "bad action" }, 400);
});
