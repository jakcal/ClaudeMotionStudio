import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { desc, eq, sql } from "drizzle-orm";
import { db, schema } from "../db/client";
import { getSettings } from "../settings";
import { videoConfig, videoDay } from "./config";
import { langCodes } from "./languages";
import { checkFormat, type Aspect, type Length, type Pace } from "./format";

export const STATUSES = ["idea", "scripted", "waiting_voice", "rendering", "ready_to_post", "posted", "failed", "archived"] as const;
export type VideoStatus = (typeof STATUSES)[number];
// Language codes come from the registry (languages.ts); these three are the seed and the legacy hook columns.
export const LANGS = ["en", "fr", "dar"] as const;
export type Lang = string;
const known = () => langCodes();

type Row = typeof schema.videos.$inferSelect;

// Ledger rows as the agent sees them: the snake_case columns from the prompt, renders/notified as objects.
export type Video = {
  id: string;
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
  scripts_md: string | null;
  work_dir: string | null;
  ready_dir: string | null;
  langs: Lang[];
  length: Length | null;
  pace: Pace | null;
  music: string | null;
  aspect: Aspect | null;
  source_video: string | null;
  renders: Record<string, string>;
  voice_reminded_at: string | null;
  notified: Record<string, string>;
  created_at: string;
  updated_at: string;
};

const COLS: Record<keyof Video, keyof Row> = {
  id: "id",
  project_id: "projectId",
  day: "day",
  pillar: "pillar",
  mode: "mode",
  feature: "feature",
  business_type: "businessType",
  angle: "angle",
  hook_en: "hookEn",
  hook_fr: "hookFr",
  hook_dar: "hookDar",
  hooks: "hooks",
  status: "status",
  fail_reason: "failReason",
  attempts: "attempts",
  scripts_md: "scriptsMd",
  work_dir: "workDir",
  ready_dir: "readyDir",
  langs: "langs",
  length: "length",
  pace: "pace",
  music: "music",
  aspect: "aspect",
  source_video: "sourceVideo",
  renders: "renders",
  voice_reminded_at: "voiceRemindedAt",
  notified: "notified",
  created_at: "createdAt",
  updated_at: "updatedAt",
};

const obj = (s: string | null | undefined): Record<string, string> => {
  try {
    const v = JSON.parse(s || "{}");
    return v && typeof v === "object" && !Array.isArray(v) ? v : {};
  } catch {
    return {};
  }
};

export function parseLangs(s: string | null | undefined): Lang[] {
  try {
    const v = JSON.parse(s || "[]");
    const l = Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && x.length > 0) : [];
    return l.length ? l : [...LANGS];
  } catch {
    return [...LANGS];
  }
}

export function toVideo(r: Row): Video {
  const out = {} as Record<string, unknown>;
  for (const [k, c] of Object.entries(COLS)) out[k] = r[c];
  out.renders = obj(r.renders);
  out.notified = obj(r.notified);
  out.langs = parseLangs(r.langs);
  // every language's hook in one place: hooks JSON, with the legacy columns filling gaps
  const hooks = obj(r.hooks);
  for (const [l, h] of [["en", r.hookEn], ["fr", r.hookFr], ["dar", r.hookDar]] as const) if (h && !hooks[l]) hooks[l] = h;
  out.hooks = hooks;
  return out as Video;
}

export const nowIso = () => new Date().toISOString();

export function listVideos(f: { status?: string; day?: string; sinceDay?: string } = {}): Video[] {
  const where = [
    f.status ? sql`${schema.videos.status} = ${f.status}` : null,
    f.day ? sql`${schema.videos.day} = ${f.day}` : null,
    f.sinceDay ? sql`${schema.videos.day} >= ${f.sinceDay}` : null,
  ].filter(Boolean);
  const q = db.select().from(schema.videos);
  const rows = (where.length ? q.where(sql.join(where as ReturnType<typeof sql>[], sql` and `)) : q).orderBy(desc(schema.videos.createdAt), desc(schema.videos.id)).all();
  return rows.map(toVideo);
}

export function getVideo(id: string): Video | null {
  const r = db.select().from(schema.videos).where(eq(schema.videos.id, id)).get();
  return r ? toVideo(r) : null;
}

// Insert or merge by id. Unknown keys are an error so typos never vanish silently.
export function upsertVideo(input: Record<string, unknown>): Video {
  if (typeof input.id !== "string" || !input.id) throw new Error("upsert needs an id");
  if (input.status != null && !STATUSES.includes(input.status as VideoStatus)) throw new Error(`bad status: ${input.status}`);
  checkFormat(input);
  const set: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(input)) {
    const col = COLS[k as keyof Video] ?? (Object.values(COLS).includes(k as keyof Row) ? (k as keyof Row) : null);
    if (!col) throw new Error(`unknown column: ${k}`);
    if (col === "createdAt" || col === "updatedAt") continue;
    if (col === "langs") {
      const arr = Array.isArray(v) ? v : typeof v === "string" ? (v.startsWith("[") ? JSON.parse(v) : v.split(",")) : null;
      const codes = known();
      if (!arr || !arr.length || arr.some((x: string) => !codes.includes(x))) throw new Error(`langs must be a non-empty subset of the languages: ${codes.join(",")}`);
      set[col] = JSON.stringify(codes.filter((x) => arr.includes(x)));
      continue;
    }
    set[col] = (col === "renders" || col === "notified" || col === "hooks") && v != null && typeof v === "object" ? JSON.stringify(v) : v;
  }
  const now = nowIso();
  set.updatedAt = now;
  const prev = getVideo(input.id);
  if (prev) db.update(schema.videos).set(set).where(eq(schema.videos.id, input.id)).run();
  else {
    if (!set.projectId) throw new Error("projectId is required for a new video");
    const project = getProject(String(set.projectId));
    if (!project) throw new Error(`no project ${set.projectId}`);
    // legacy hook columns are NOT NULL: fill them from hooks (or '') so any language set can be inserted
    const hooks = obj(typeof set.hooks === "string" ? set.hooks : "{}");
    const first = Object.values(hooks)[0] ?? "";
    db.insert(schema.videos)
      .values({
        projectId: project.id,
        langs: JSON.stringify(project.langs.length ? project.langs : getSettings().video_langs),
        hookEn: hooks.en ?? first,
        hookFr: hooks.fr ?? "",
        hookDar: hooks.dar ?? "",
        length: project.length,
        pace: project.pace,
        aspect: project.aspect,
        ...set,
        createdAt: now,
      } as typeof schema.videos.$inferInsert)
      .run();
  }
  return getVideo(input.id)!;
}

export function setVideoStatus(id: string, status: VideoStatus, reason?: string | null, extra: Partial<Row> = {}): Video {
  if (!STATUSES.includes(status)) throw new Error(`bad status: ${status}`);
  if (!getVideo(id)) throw new Error(`no video ${id}`);
  db.update(schema.videos)
    .set({ ...extra, status, failReason: reason ?? null,updatedAt: nowIso() })
    .where(eq(schema.videos.id, id))
    .run();
  return getVideo(id)!;
}

// true = new (recorded now), false = already sent in the last 24 h.
export function alertOnce(key: string, hours = 24): boolean {
  const prev = db.select().from(schema.videoAlerts).where(eq(schema.videoAlerts.key, key)).get();
  if (prev && Date.now() - Date.parse(prev.sentAt) < hours * 3600_000) return false;
  const sentAt = nowIso();
  db.insert(schema.videoAlerts).values({ key, sentAt }).onConflictDoUpdate({ target: schema.videoAlerts.key, set: { sentAt } }).run();
  return true;
}

export function alertFresh(key: string, hours = 24) {
  const prev = db.select().from(schema.videoAlerts).where(eq(schema.videoAlerts.key, key)).get();
  return !!prev && Date.now() - Date.parse(prev.sentAt) < hours * 3600_000;
}

// Voice files in the inbox for one video: lang -> mtime (ms) or null, for the given languages (default all).
export function voiceFiles(id: string, cfg = videoConfig(), langs: readonly Lang[] = known()) {
  const out = {} as Partial<Record<Lang, number | null>>;
  for (const l of langs) {
    const p = resolve(cfg.voiceInbox, `${id}_${l}.mp3`);
    out[l] = existsSync(p) ? statSync(p).mtimeMs : null;
  }
  return out;
}

export function inboxFiles(cfg = videoConfig()): string[] {
  try {
    return readdirSync(cfg.voiceInbox).filter((f) => !f.startsWith("."));
  } catch {
    return [];
  }
}

export function lockState(cfg = videoConfig()) {
  if (!existsSync(cfg.lockDir)) return { held: false as const };
  let info = "";
  try {
    info = readFileSync(resolve(cfg.lockDir, "info"), "utf8").trim();
  } catch {}
  const startedAt = info.match(/\d{4}-\d{2}-\d{2}T[\d:.]+Z?/)?.[0] ?? null;
  const at = startedAt ? Date.parse(startedAt) : statSync(cfg.lockDir).mtimeMs;
  // a lock whose process is gone (crash, server restart) is free right away, not after LOCK_STALE_HOURS
  const pid = Number(info.split(/\s+/)[0]);
  let dead = false;
  if (pid > 0) {
    try {
      process.kill(pid, 0);
    } catch {
      dead = true;
    }
  }
  return { held: true as const, info, since: at, dead, stale: dead || Date.now() - at > cfg.lockStaleHours * 3600_000 };
}

export function todayStats(cfg = videoConfig()) {
  const today = videoDay(cfg);
  const all = db
    .select({ status: schema.videos.status, day: schema.videos.day, n: sql<number>`count(*)` })
    .from(schema.videos)
    .groupBy(schema.videos.status, schema.videos.day)
    .all();
  const n = (pred: (r: (typeof all)[number]) => boolean) => all.filter(pred).reduce((a, r) => a + r.n, 0);
  return {
    today,
    made: n((r) => r.day === today && !["idea", "failed", "archived"].includes(r.status)),
    quota: Math.min(cfg.videosPerDay, listProjects({ enabled: true }).reduce((a, p) => a + p.perDay, 0)),
    waitingVoice: n((r) => r.status === "waiting_voice"),
    rendering: n((r) => r.status === "rendering"),
    ready: n((r) => r.status === "ready_to_post"),
    failed: n((r) => r.day === today && r.status === "failed"),
    stuck: n((r) => r.status === "idea" || r.status === "scripted"),
  };
}

// Edit requests (Video page -> agent).
export type VideoRequest = typeof schema.videoRequests.$inferSelect;
export const REQUEST_SCOPES = ["any", "film", "script", "extend", "reshape"] as const;

export function addRequest(r: { videoId: string; lang: Lang | null; scope: (typeof REQUEST_SCOPES)[number]; text: string; voiceMode?: "part" | "full" | null }): VideoRequest {
  if (!getVideo(r.videoId)) throw new Error(`no video ${r.videoId}`);
  if (r.scope === "extend" && r.voiceMode !== "part" && r.voiceMode !== "full") throw new Error("extend requests need a voice mode: part or full");
  const [row] = db.insert(schema.videoRequests).values({ ...r, status: "pending", createdAt: nowIso() }).returning().all();
  return row!;
}

export function listRequests(f: { videoId?: string; status?: string } = {}): VideoRequest[] {
  const where = [
    f.videoId ? sql`${schema.videoRequests.videoId} = ${f.videoId}` : null,
    f.status ? sql`${schema.videoRequests.status} = ${f.status}` : null,
  ].filter(Boolean) as ReturnType<typeof sql>[];
  const q = db.select().from(schema.videoRequests);
  return (where.length ? q.where(sql.join(where, sql` and `)) : q).orderBy(schema.videoRequests.id).all();
}

export function finishRequest(id: number, status: "done" | "rejected", note: string | null) {
  const r = db.select().from(schema.videoRequests).where(eq(schema.videoRequests.id, id)).get();
  if (!r) throw new Error(`no request ${id}`);
  db.update(schema.videoRequests).set({ status, note, doneAt: nowIso() }).where(eq(schema.videoRequests.id, id)).run();
  return db.select().from(schema.videoRequests).where(eq(schema.videoRequests.id, id)).get()!;
}

const getRequest = (id: number) => db.select().from(schema.videoRequests).where(eq(schema.videoRequests.id, id)).get() ?? null;

// Extend + part voice: the agent wrote the new lines per language and waits for the user's recording of just them.
export function waitRequest(id: number, lines: Record<string, string[]>, note: string | null) {
  const r = getRequest(id);
  if (!r) throw new Error(`no request ${id}`);
  const codes = known();
  const parts: Record<string, { lines: string[]; file: string | null }> = {};
  for (const [l, ls] of Object.entries(lines)) {
    if (!codes.includes(l)) throw new Error(`unknown language ${l}`);
    if (!Array.isArray(ls) || !ls.length) throw new Error(`no lines for ${l}`);
    parts[l] = { lines: ls.map(String), file: null };
  }
  if (!Object.keys(parts).length) throw new Error("give the new lines per language");
  db.update(schema.videoRequests).set({ status: "waiting_voice", parts, note }).where(eq(schema.videoRequests.id, id)).run();
  return getRequest(id)!;
}

// A part recording arrived. When every language has one, the request goes back to the agent.
export function setRequestPart(id: number, lang: string, file: string) {
  const r = getRequest(id);
  if (!r?.parts?.[lang]) throw new Error("this request is not waiting for that language");
  const parts = { ...r.parts, [lang]: { ...r.parts[lang]!, file } };
  const all = Object.values(parts).every((p) => p.file);
  db.update(schema.videoRequests).set({ parts, ...(all ? { status: "pending" } : {}) }).where(eq(schema.videoRequests.id, id)).run();
  return { request: getRequest(id)!, complete: all };
}

export function cancelRequest(id: number) {
  db.delete(schema.videoRequests).where(sql`${schema.videoRequests.id} = ${id} and ${schema.videoRequests.status} = 'pending'`).run();
}

// Projects (prompts/video/core.md section P).
export type VideoProject = typeof schema.videoProjects.$inferSelect;

export function listProjects(f: { enabled?: boolean } = {}): VideoProject[] {
  const rows = db.select().from(schema.videoProjects).orderBy(schema.videoProjects.createdAt).all();
  return f.enabled == null ? rows : rows.filter((p) => p.enabled === f.enabled);
}

export function getProject(id: string): VideoProject | null {
  return db.select().from(schema.videoProjects).where(eq(schema.videoProjects.id, id)).get() ?? null;
}

const SLUG = /^[a-z0-9][a-z0-9-]{0,30}$/;
const PREFIX = /^[a-z0-9]{2,6}$/;

export function saveProject(input: Partial<VideoProject> & { id: string }): VideoProject {
  if (!SLUG.test(input.id)) throw new Error("id: lowercase letters, digits and dashes");
  if (input.prefix != null && !PREFIX.test(input.prefix)) throw new Error("prefix: 2-6 lowercase letters or digits");
  if (input.langs != null && (!input.langs.length || input.langs.some((l) => !known().includes(l)))) throw new Error(`langs: a non-empty subset of ${known().join(", ")}`);
  if (input.perDay != null && (input.perDay < 0 || input.perDay > 50)) throw new Error("per day: 0-50");
  checkFormat(input);
  if (input.sources != null) for (const s of input.sources) if (!SLUG.test(s.name) && !/^[A-Za-z0-9._-]+$/.test(s.name)) throw new Error(`source name ${s.name}`);
  const now = nowIso();
  const prev = getProject(input.id);
  const { createdAt: _c, updatedAt: _u, ...rest } = input;
  if (prev) db.update(schema.videoProjects).set({ ...rest, updatedAt: now }).where(eq(schema.videoProjects.id, input.id)).run();
  else {
    if (!input.name || !input.prefix) throw new Error("name and prefix are required");
    db.insert(schema.videoProjects).values({ ...rest, name: input.name, prefix: input.prefix, createdAt: now, updatedAt: now } as typeof schema.videoProjects.$inferInsert).run();
  }
  return getProject(input.id)!;
}

// Briefs: prompts from the studio ("make" this now / "brainstorm" ideas).
export type VideoBrief = typeof schema.videoBriefs.$inferSelect;

export function addBrief(b: { projectId: string; kind: "make" | "brainstorm" | "setup"; text: string; count: number; langs: Lang[] | null; length?: Length | null; pace?: Pace | null; aspect?: Aspect | null; vfx?: string[] | null }): VideoBrief {
  if (!getProject(b.projectId)) throw new Error(`no project ${b.projectId}`);
  checkFormat(b);
  const [row] = db.insert(schema.videoBriefs).values({ ...b, status: "pending", createdAt: nowIso() }).returning().all();
  return row!;
}

export function listBriefs(f: { status?: string; projectId?: string; limit?: number } = {}): VideoBrief[] {
  let rows = db.select().from(schema.videoBriefs).orderBy(desc(schema.videoBriefs.id)).limit(f.limit ?? 200).all();
  if (f.status) rows = rows.filter((r) => r.status === f.status);
  if (f.projectId) rows = rows.filter((r) => r.projectId === f.projectId);
  return rows;
}

export function finishBrief(id: number, status: "done" | "rejected", note: string | null) {
  if (!db.select().from(schema.videoBriefs).where(eq(schema.videoBriefs.id, id)).get()) throw new Error(`no brief ${id}`);
  db.update(schema.videoBriefs).set({ status, note, doneAt: nowIso() }).where(eq(schema.videoBriefs.id, id)).run();
  return db.select().from(schema.videoBriefs).where(eq(schema.videoBriefs.id, id)).get()!;
}

export function cancelBrief(id: number) {
  db.delete(schema.videoBriefs).where(sql`${schema.videoBriefs.id} = ${id} and ${schema.videoBriefs.status} = 'pending'`).run();
}

// Ideas proposed by a brainstorm, approved / dismissed on the Video page.
export type VideoIdea = typeof schema.videoIdeas.$inferSelect;
export const IDEA_STATUSES = ["proposed", "approved", "dismissed", "made"] as const;

export function addIdea(i: { projectId: string; briefId?: number | null; title: string; hook?: string | null; angle?: string | null; pillar?: number | null; why?: string | null; length?: Length | null; pace?: Pace | null; aspect?: Aspect | null }): VideoIdea {
  if (!getProject(i.projectId)) throw new Error(`no project ${i.projectId}`);
  if (!i.title?.trim()) throw new Error("idea needs a title");
  checkFormat(i);
  // the brainstorm prompt's format carries over to its ideas
  const brief = i.briefId != null ? db.select().from(schema.videoBriefs).where(eq(schema.videoBriefs.id, i.briefId)).get() : null;
  const now = nowIso();
  const [row] = db
    .insert(schema.videoIdeas)
    .values({ ...i, length: i.length ?? brief?.length ?? null, pace: i.pace ?? brief?.pace ?? null, aspect: i.aspect ?? brief?.aspect ?? null, status: "proposed", createdAt: now, updatedAt: now })
    .returning()
    .all();
  return row!;
}

export function listIdeas(f: { status?: string; projectId?: string } = {}): VideoIdea[] {
  let rows = db.select().from(schema.videoIdeas).orderBy(desc(schema.videoIdeas.id)).limit(300).all();
  if (f.status) rows = rows.filter((r) => r.status === f.status);
  if (f.projectId) rows = rows.filter((r) => r.projectId === f.projectId);
  return rows;
}

export function setIdea(id: number, status: (typeof IDEA_STATUSES)[number], videoId?: string | null) {
  if (!IDEA_STATUSES.includes(status)) throw new Error(`bad idea status ${status}`);
  if (!db.select().from(schema.videoIdeas).where(eq(schema.videoIdeas.id, id)).get()) throw new Error(`no idea ${id}`);
  db.update(schema.videoIdeas).set({ status, ...(videoId !== undefined ? { videoId } : {}), updatedAt: nowIso() }).where(eq(schema.videoIdeas.id, id)).run();
  return db.select().from(schema.videoIdeas).where(eq(schema.videoIdeas.id, id)).get()!;
}

// Videos made today per project (quota rule: not idea / failed).
export function madeToday(cfg = videoConfig()) {
  const today = videoDay(cfg);
  const rows = db.all<{ project_id: string; n: number }>(sql`select project_id, count(*) as n from videos where day = ${today} and status not in ('idea','failed','archived') group by project_id`);
  return Object.fromEntries(rows.map((r) => [r.project_id, r.n])) as Record<string, number>;
}

// Can this machine read the repo? git ls-remote with the local credentials, never prompting.
export async function checkRepo(url: string): Promise<{ url: string; ok: boolean; error?: string; name: string }> {
  const name = url.replace(/\.git$/, "").split("/").filter(Boolean).pop()?.replace(/[^A-Za-z0-9._-]/g, "") ?? "repo";
  if (!/^(https:\/\/|git@)[^\s]+$/.test(url)) return { url, ok: false, error: "not a git URL", name };
  const p = Bun.spawn(["git", "ls-remote", "--heads", url], { stdout: "ignore", stderr: "pipe", env: { ...process.env, GIT_TERMINAL_PROMPT: "0", GIT_SSH_COMMAND: "ssh -o BatchMode=yes" } });
  const timer = setTimeout(() => p.kill(), 20_000);
  const code = await p.exited;
  clearTimeout(timer);
  if (code === 0) return { url, ok: true, name };
  const err = (await new Response(p.stderr).text()).trim().split("\n").pop() ?? "";
  return { url, ok: false, name, error: /not found|could not read|Authentication|denied/i.test(err) ? "not found or no access from this Mac" : err.slice(0, 160) || "unreachable" };
}
