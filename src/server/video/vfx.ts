// VFX catalog (pipeline/vfx/<id>/: effect.js, meta.json, preview.html; in the repo) + drafts the agent proposes
// (VIDEO_HOME/vfx-drafts/<id>/, approved on the Effects page into pipeline/vfx/). Films inline the effects they use
// (`bun pipeline/render.ts <film> vfx-inline`) and record them in SPEC.vfx; SPEC.hookFx / SPEC.hookForm record the
// hook treatment. Usage and rotation are read from the films on disk.
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { env } from "../env";
import { videoConfig } from "./config";
import { spawnEnv } from "./bin";
import { allFilms, filmVfx, type FilmSpec } from "./films";
import { listVideos } from "./ledger";
import { effectDirs, ID_RE, lintEffect, lintMeta, listEffects, readMeta, VFX_DIR, type VfxMeta } from "../../../pipeline/render/vfx";

export { VFX_DIR };
export const HOOK_FORMS = ["question", "number", "claim", "demo", "pov", "list", "before-after", "command", "story"] as const;

export const draftsDir = () => {
  const d = resolve(videoConfig().home, "vfx-drafts");
  mkdirSync(d, { recursive: true });
  return d;
};
const postersDir = () => {
  const d = resolve(videoConfig().home, "vfx-posters");
  mkdirSync(d, { recursive: true });
  return d;
};

export type Draft = VfxMeta & { draft: { film: string | null; proposedAt: string; problems: string[] } };

export function catalog(): VfxMeta[] {
  return listEffects();
}
export const catalogIds = () => new Set(effectDirs());

export function listDrafts(): Draft[] {
  const out: Draft[] = [];
  for (const id of effectDirs(draftsDir())) {
    try {
      const m = readMeta(resolve(draftsDir(), id)) as Draft;
      out.push({ ...m, draft: m.draft ?? { film: null, proposedAt: "", problems: [] } });
    } catch {}
  }
  return out;
}

// Pinned ids must exist in the catalog.
export function checkVfxIds(ids: unknown): string[] {
  if (ids == null) return [];
  if (!Array.isArray(ids) || ids.some((x) => typeof x !== "string")) throw new Error("vfx: a list of effect ids");
  const have = catalogIds();
  const bad = (ids as string[]).filter((x) => !have.has(x));
  if (bad.length) throw new Error(`vfx: no effect ${bad.join(", ")} in the catalog`);
  return [...new Set(ids as string[])];
}

// ---- usage and rotation ----
type FilmRow = FilmSpec & { projectId: string | null; createdAt: string };

function filmsWithProject(): FilmRow[] {
  const vids = new Map(listVideos().map((v) => [v.id, v]));
  return allFilms().map((f) => ({ ...f, projectId: vids.get(f.videoId)?.project_id ?? null, createdAt: vids.get(f.videoId)?.created_at ?? "" }));
}

// {effect id: {films, videos, projects: {project id: videos}}}
export function vfxUsage() {
  const out: Record<string, { films: number; videos: Set<string>; projects: Record<string, Set<string>> }> = {};
  for (const f of filmsWithProject()) {
    for (const id of filmVfx(f)) {
      const u = (out[id] ??= { films: 0, videos: new Set(), projects: {} });
      u.films++;
      u.videos.add(f.videoId);
      if (f.projectId) (u.projects[f.projectId] ??= new Set()).add(f.videoId);
    }
  }
  return Object.fromEntries(Object.entries(out).map(([id, u]) => [id, { films: u.films, videos: u.videos.size, projects: Object.fromEntries(Object.entries(u.projects).map(([p, s]) => [p, s.size])) }]));
}

export type Treatment = { video: string; lang: string; createdAt: string; layout: string | null; hookFx: string | null; hookForm: string | null; vfx: string[] };

// One row per video (its first language with a SPEC), newest first: the treatments rotation compares.
export function recentTreatments(projectId: string, limit = 5, exceptVideo?: string): Treatment[] {
  const layouts = new Set(catalog().filter((m) => m.type === "layout").map((m) => m.id));
  const seen = new Set<string>();
  const rows = filmsWithProject()
    .filter((f) => f.projectId === projectId && f.videoId !== exceptVideo && f.spec)
    .sort((a, b) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : a.videoId < b.videoId ? 1 : -1));
  const out: Treatment[] = [];
  for (const f of rows) {
    if (seen.has(f.videoId)) continue;
    seen.add(f.videoId);
    const vfx = filmVfx(f);
    const s = f.spec!;
    out.push({
      video: f.videoId,
      lang: f.lang,
      createdAt: f.createdAt,
      layout: vfx.find((x) => layouts.has(x)) ?? null,
      hookFx: typeof s.hookFx === "string" ? s.hookFx : null,
      hookForm: typeof s.hookForm === "string" ? s.hookForm : null,
      vfx,
    });
    if (out.length >= limit) break;
  }
  return out;
}

// Rotation rules for a film about to ship (E.1): returns problems (empty = ok).
export function rotationProblems(projectId: string, videoId: string, spec: Record<string, unknown>): string[] {
  const errs: string[] = [];
  const cat = catalog();
  const ids = new Set(cat.map((m) => m.id));
  const layouts = new Set(cat.filter((m) => m.type === "layout").map((m) => m.id));
  const vfx = Array.isArray(spec.vfx) ? (spec.vfx as unknown[]).filter((x): x is string => typeof x === "string") : [];
  if (!vfx.length) errs.push("SPEC.vfx is empty: pick effects from the catalog (ledger.ts vfx)");
  const layout = vfx.find((x) => layouts.has(x)) ?? null;
  if (!layout) errs.push("no layout template in SPEC.vfx (one layout-* effect per film)");
  const hookFx = typeof spec.hookFx === "string" ? spec.hookFx : null;
  const hookForm = typeof spec.hookForm === "string" ? spec.hookForm : null;
  if (!hookFx) errs.push("SPEC.hookFx missing (the effect that carries the hook)");
  else if (!vfx.includes(hookFx) && !ids.has(hookFx)) errs.push(`SPEC.hookFx "${hookFx}" is not an effect in SPEC.vfx`);
  if (!hookForm || !(HOOK_FORMS as readonly string[]).includes(hookForm)) errs.push(`SPEC.hookForm one of ${HOOK_FORMS.join(", ")}`);
  const prev = recentTreatments(projectId, 4, videoId);
  const last = prev[0];
  if (last) {
    if (layout && last.layout === layout) errs.push(`layout ${layout} = the previous film's (${last.video}): use another layout template`);
    if (hookFx && last.hookFx === hookFx) errs.push(`hook effect ${hookFx} = the previous film's (${last.video})`);
    if (hookForm && last.hookForm === hookForm) errs.push(`hook form "${hookForm}" = the previous film's (${last.video})`);
  }
  if (hookForm === "question" && prev.some((p) => p.hookForm === "question")) errs.push(`a question hook is already in the project's last ${prev.length} films: use another hook form`);
  return errs;
}

// ---- drafts (agent proposals) ----
function lintDir(dir: string, id: string): string[] {
  const errs: string[] = [];
  for (const f of ["effect.js", "meta.json"]) if (!existsSync(resolve(dir, f))) errs.push(`missing ${f}`);
  if (errs.length) return errs;
  try {
    errs.push(...lintMeta(id, readMeta(dir)));
  } catch (e) {
    errs.push(`meta.json: ${(e as Error).message}`);
  }
  errs.push(...lintEffect(id, readFileSync(resolve(dir, "effect.js"), "utf8")));
  return errs;
}

// `ledger.ts vfx-propose <film dir> <id>`: <film>/vfx/<id>/{effect.js, meta.json, preview.html?} -> a draft.
export function proposeDraft(film: string, id: string) {
  if (!ID_RE.test(id)) throw new Error("id: lowercase letters, digits and dashes");
  if (catalogIds().has(id)) throw new Error(`the catalog already has ${id}: pick a new id`);
  const src = resolve(film, "vfx", id);
  if (!existsSync(src)) throw new Error(`write the effect first: ${src}/{effect.js, meta.json, preview.html}`);
  const errs = lintDir(src, id);
  if (errs.length) throw new Error(errs.join("\n"));
  const dest = resolve(draftsDir(), id);
  rmSync(dest, { recursive: true, force: true });
  mkdirSync(dest, { recursive: true });
  for (const f of ["effect.js", "meta.json", "preview.html"]) if (existsSync(resolve(src, f))) cpSync(resolve(src, f), resolve(dest, f));
  const meta = readMeta(dest) as Draft;
  meta.draft = { film: film.replace(`${env.root}/`, ""), proposedAt: new Date().toISOString(), problems: existsSync(resolve(dest, "preview.html")) ? [] : ["no preview.html: write one before approving"] };
  writeFileSync(resolve(dest, "meta.json"), JSON.stringify(meta, null, 2) + "\n");
  return meta;
}

async function runCheck(args: string[]) {
  const p = Bun.spawn([process.execPath, resolve(env.root, "pipeline/render.ts"), "vfx", ...args], { cwd: env.root, env: spawnEnv(), stdout: "pipe", stderr: "pipe" });
  const [out, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
  return { code, text: `${out}${err}`.trim() };
}

// Approve: the full check (Chromium, determinism), then into the catalog (pipeline/vfx/<id>: commit it).
export async function approveDraft(id: string) {
  const src = resolve(draftsDir(), id);
  if (!ID_RE.test(id) || !existsSync(src)) throw new Error("no such draft");
  if (catalogIds().has(id)) throw new Error(`the catalog already has ${id}`);
  const r = await runCheck(["check", id, "--dir", draftsDir()]);
  if (r.code !== 0) throw new Error(r.text.split("\n").filter((l) => l.startsWith("FAIL")).join("\n") || r.text.slice(-400));
  const dest = resolve(VFX_DIR, id);
  mkdirSync(dest, { recursive: true });
  const meta = readMeta(src) as Partial<Draft>;
  const film = meta.draft?.film;
  delete meta.draft;
  if (!meta.source) meta.source = film ? `Written by the agent for ${film}` : "Written by the agent";
  writeFileSync(resolve(dest, "meta.json"), JSON.stringify(meta, null, 2) + "\n");
  for (const f of ["effect.js", "preview.html"]) cpSync(resolve(src, f), resolve(dest, f));
  rmSync(src, { recursive: true, force: true });
  return readMeta(dest);
}

export function discardDraft(id: string) {
  if (!ID_RE.test(id)) throw new Error("bad id");
  rmSync(resolve(draftsDir(), id), { recursive: true, force: true });
}

// ---- posters (one JPEG per effect from its preview, Chromium; cached by the files' mtime) ----
let posterChain: Promise<unknown> = Promise.resolve();
export function posterFor(id: string, draft = false): Promise<string | null> {
  const root = draft ? draftsDir() : VFX_DIR;
  const dir = resolve(root, id);
  if (!ID_RE.test(id) || !existsSync(resolve(dir, "preview.html"))) return Promise.resolve(null);
  const stamp = Math.max(...["effect.js", "meta.json", "preview.html"].map((f) => (existsSync(resolve(dir, f)) ? statSync(resolve(dir, f)).mtimeMs : 0)));
  const out = resolve(postersDir(), `${draft ? "draft-" : ""}${id}-${Math.round(stamp)}.jpg`);
  if (existsSync(out)) return Promise.resolve(out);
  const job = posterChain.then(async () => {
    if (existsSync(out)) return out;
    for (const f of readdirSync(postersDir())) if (f.startsWith(`${draft ? "draft-" : ""}${id}-`)) rmSync(resolve(postersDir(), f), { force: true });
    const r = await runCheck(["poster", id, out, "480", ...(draft ? ["--dir", root] : [])]);
    return r.code === 0 && existsSync(out) ? out : null;
  });
  posterChain = job.catch(() => null);
  return job;
}
