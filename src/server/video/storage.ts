import { appendFile, lstat, mkdir, readdir, readFile, realpath, rm } from "node:fs/promises";
import { existsSync } from "node:fs";
import { basename, dirname, relative, resolve, sep } from "node:path";
import { env } from "../env";
import { getSettings } from "../settings";
import { appUrl, sendNtfy } from "../notify";
import { videoConfig } from "./config";
import { alertOnce, listProjects, listRequests, listVideos, type Video } from "./ledger";
import { videoRunning } from "./runner";
import { renderJob } from "./timeline";

// Disk usage of the studio (data/video + DB + logs) and the cleanup engine.
// Cleanup is always plan first (dry run), then apply. Nothing outside data/video is ever removed.

export const CATEGORIES = {
  renders: { label: "Final renders", group: "finals", hint: "Finished mp4/srt in each film's out/" },
  ready: { label: "Ready packages", group: "finals", hint: "ready/{day}/{id}: what you post" },
  work: { label: "Work files", group: "work", hint: "Drafts, chunks, probe stills, frame dumps. Safe to delete: the agent regenerates them" },
  posters: { label: "Posters", group: "work", hint: "Card thumbnails in data/video/posters. Rebuilt on demand, always safe to delete" },
  transcripts: { label: "Run transcripts", group: "other", hint: "Agent run logs in data/video/runs. Pruned after 14 days, safe to delete" },
  voices: { label: "Voices", group: "voices", hint: "Recorded voices in the inbox. Precious" },
  stale_voices: { label: "Old voices", group: "voices", hint: "Replaced recordings in inbox/voice/stale" },
  voice_parts: { label: "Voice parts", group: "voices", hint: "Recordings of added sections" },
  film_sources: { label: "Film sources", group: "sources", hint: "film.html, assets, timeline backups" },
  sources: { label: "Source mirrors", group: "library", hint: "Git mirrors of project repos (re-clonable)" },
  music: { label: "Music library", group: "library", hint: "Tracks the agent picks from" },
  templates: { label: "Projects, templates & scripts", group: "library", hint: "Project folders, film templates, scripts" },
  db_logs: { label: "Database & logs", group: "other", hint: "studio.db and log files" },
  other: { label: "Other", group: "other", hint: "Everything else under data/video" },
} as const;
export type Category = keyof typeof CATEGORIES;

type Bytes = Partial<Record<Category, number>>;
// A unit = one removable thing: a file, or a whole directory of work files (probe/, sub_draft/, out/work/).
type Unit = { rel: string; dir: boolean; cat: Category; bytes: number; files: number; mtime: number; videoId: string | null; lang: string | null; keepDir?: boolean };

export type StorageReport = {
  at: number;
  ms: number;
  home: string;
  total: number;
  files: number;
  categories: { id: Category; label: string; group: string; hint: string; bytes: number; files: number }[];
  projects: { id: string; name: string; accent: string | null; bytes: number; videos: number }[];
  videos: { id: string; projectId: string | null; status: string | null; day: string | null; posted: boolean; hook: string; bytes: number; work: number; byCat: Bytes }[];
};

type Scan = { report: StorageReport; units: Unit[] };

const VID = /^[a-z0-9]{2,6}-\d{8}-\d+$/;
const add = (b: Bytes, c: Category, n: number) => (b[c] = (b[c] ?? 0) + n);

// Path under data/video -> category, video id, lang, and the removable unit it belongs to.
function classify(rel: string): { cat: Category; videoId: string | null; lang: string | null; unit: string; dir: boolean; keepDir?: boolean } {
  const p = rel.split("/");
  const name = p[p.length - 1]!;
  const file = { unit: rel, dir: false };
  if (name.startsWith(".upload-")) return { cat: "work", videoId: null, lang: null, ...file };
  if (p[0] === "films" && p.length >= 3) {
    const videoId = VID.test(p[1]!) ? p[1]! : null;
    if (p.length === 3) return { cat: "film_sources", videoId, lang: null, ...file };
    const lang = p[2]!;
    const r = p.slice(3);
    const at = (n: number) => ({ unit: p.slice(0, 3 + n).join("/"), dir: true });
    const base = { videoId, lang };
    if (r[0] === "out" && r[1] === "work" && r.length > 2) return { cat: "work", ...base, ...at(2), keepDir: true };
    if ((r[0] === "probe" || r[0] === "__pycache__" || r[0]!.startsWith("sub_")) && r.length > 1) return { cat: "work", ...base, ...at(1) };
    if (r[0] === "out" && r.length === 2 && (name === "draft.mp4" || /^contact.*\.png$/.test(name) || /^c\d+\.mp4$/.test(name) || name === "list.txt" || name === "audio.wav"))
      return { cat: "work", ...base, ...file };
    if (r.length === 1 && name === "film.prev.html") return { cat: "work", ...base, ...file };
    if (r[0] === "out") return { cat: "renders", ...base, ...file };
    return { cat: "film_sources", ...base, ...file };
  }
  if (p[0] === "ready" && p.length >= 4) return { cat: "ready", videoId: VID.test(p[2]!) ? p[2]! : null, lang: null, unit: p.slice(0, 3).join("/"), dir: true };
  if (p[0] === "inbox" && p[1] === "voice") {
    const id = name.match(/^([a-z0-9]{2,6}-\d{8}-\d+)_/)?.[1] ?? null;
    if (p[2] === "stale" && p.length > 3) return { cat: "stale_voices", videoId: id, lang: null, ...file };
    if (p[2] === "parts" && p.length > 3) return { cat: "voice_parts", videoId: id, lang: null, ...file };
    return { cat: "voices", videoId: id, lang: null, ...file };
  }
  if (p[0] === "inbox") return { cat: "voices", videoId: null, lang: null, ...file };
  if (p[0] === "runs" && p.length === 2 && /^\d+\.jsonl$/.test(name)) return { cat: "transcripts", videoId: null, lang: null, ...file };
  if (p[0] === "posters" && p.length === 2) {
    const m = name.match(/^([a-z0-9]{2,6}-\d{8}-\d+)_([a-z0-9-]+)\.jpg$/);
    return { cat: "posters", videoId: m?.[1] ?? null, lang: m?.[2] ?? null, ...file };
  }
  if (p[0] === "sources") return { cat: "sources", videoId: null, lang: null, ...file };
  if (p[0] === "music") return { cat: "music", videoId: null, lang: null, ...file };
  if (p[0] === "scripts") return { cat: "templates", videoId: name.replace(/\.md$/, "").match(VID)?.[0] ?? null, lang: null, ...file };
  if (p[0] === "templates" || p[0] === "projects") return { cat: "templates", videoId: null, lang: null, ...file };
  if (p.length === 1 && /\.log$/.test(name)) return { cat: "db_logs", videoId: null, lang: null, ...file };
  return { cat: "other", videoId: null, lang: null, ...file };
}

// Async walk, no symlink following (a link counts as its own small size).
async function walk(root: string, onFile: (rel: string, size: number, mtime: number) => void) {
  const stack = [root];
  let pending: Promise<void>[] = [];
  while (stack.length || pending.length) {
    while (stack.length) {
      const dir = stack.pop()!;
      pending.push(
        readdir(dir, { withFileTypes: true })
          .then(async (ents) => {
            for (const e of ents) {
              const full = resolve(dir, e.name);
              if (e.isDirectory()) stack.push(full);
              else {
                const st = await lstat(full).catch(() => null);
                if (st) onFile(relative(root, full).split(sep).join("/"), st.size, st.mtimeMs);
              }
            }
          })
          .catch(() => {}),
      );
      if (pending.length >= 16) break;
    }
    await Promise.all(pending);
    pending = [];
  }
}

async function scan(): Promise<Scan> {
  const t0 = Date.now();
  const home = videoConfig().home;
  const cats: Record<string, { bytes: number; files: number }> = {};
  const units = new Map<string, Unit>();
  const perVideo = new Map<string, Bytes>();
  let total = 0;
  let files = 0;
  const count = (cat: Category, size: number) => {
    cats[cat] ??= { bytes: 0, files: 0 };
    cats[cat].bytes += size;
    cats[cat].files++;
    total += size;
    files++;
  };
  if (existsSync(home))
    await walk(home, (rel, size, mtime) => {
      const c = classify(rel);
      count(c.cat, size);
      if (c.videoId) {
        const b = perVideo.get(c.videoId) ?? {};
        add(b, c.cat, size);
        perVideo.set(c.videoId, b);
      }
      const u = units.get(c.unit);
      if (u) {
        u.bytes += size;
        u.files++;
        u.mtime = Math.max(u.mtime, mtime);
      } else units.set(c.unit, { rel: c.unit, dir: c.dir, cat: c.cat, bytes: size, files: 1, mtime, videoId: c.videoId, lang: c.lang, keepDir: c.keepDir });
    });
  // the DB and the studio logs live next to data/video
  const dataDir = dirname(env.dbPath);
  const extra = [`${env.dbPath}`, `${env.dbPath}-wal`, `${env.dbPath}-shm`];
  try {
    for (const f of await readdir(dataDir)) if (/\.log$/.test(f)) extra.push(resolve(dataDir, f));
  } catch {}
  for (const f of new Set(extra)) {
    const st = await lstat(f).catch(() => null);
    if (st?.isFile() && !f.startsWith(home + sep)) count("db_logs", st.size);
  }

  const vids = new Map(listVideos().map((v) => [v.id, v]));
  const projects = listProjects();
  const byPrefix = (id: string) => projects.find((p) => id.startsWith(`${p.prefix}-`))?.id ?? null;
  const videos: StorageReport["videos"] = [...perVideo.entries()].map(([id, b]) => {
    const v = vids.get(id);
    return {
      id,
      projectId: v?.project_id ?? byPrefix(id),
      status: v?.status ?? null,
      day: v?.day ?? null,
      posted: v?.status === "posted",
      hook: v ? (v.hooks.en || Object.values(v.hooks)[0] || v.hook_en || "") : "",
      bytes: Object.values(b).reduce((a, n) => a + (n ?? 0), 0),
      work: b.work ?? 0,
      byCat: b,
    };
  });
  videos.sort((a, b) => b.bytes - a.bytes);

  // per project: its videos + its project/template folders + its source mirrors
  const projBytes = new Map<string, number>();
  const bump = (pid: string | null, n: number) => pid && projBytes.set(pid, (projBytes.get(pid) ?? 0) + n);
  for (const v of videos) bump(v.projectId, v.bytes);
  for (const u of units.values()) {
    const p = u.rel.split("/");
    if (p[0] === "projects" || p[0] === "templates") bump(projects.some((x) => x.id === p[1]) ? p[1]! : null, u.bytes);
    if (p[0] === "sources") bump(projects.find((x) => x.sources.some((s) => s.name === p[1]))?.id ?? null, u.bytes);
  }
  const report: StorageReport = {
    at: Date.now(),
    ms: Date.now() - t0,
    home,
    total,
    files,
    categories: (Object.keys(CATEGORIES) as Category[]).map((id) => ({ id, ...CATEGORIES[id], bytes: cats[id]?.bytes ?? 0, files: cats[id]?.files ?? 0 })),
    projects: projects
      .map((p) => ({ id: p.id, name: p.name, accent: p.brand.accent ?? null, bytes: projBytes.get(p.id) ?? 0, videos: videos.filter((v) => v.projectId === p.id).length }))
      .sort((a, b) => b.bytes - a.bytes),
    videos,
  };
  return { report, units: [...units.values()] };
}

let cache: Scan | null = null;
let inflight: Promise<Scan> | null = null;

export async function getScan(maxAgeMs = 60_000): Promise<Scan> {
  if (cache && Date.now() - cache.report.at < maxAgeMs) return cache;
  inflight ??= scan()
    .then((s) => (cache = s))
    .finally(() => (inflight = null));
  return inflight;
}

// For the sidebar: never waits; refreshes in the background when older than 5 min.
export function peekStorage() {
  if (!cache || Date.now() - cache.report.at > 5 * 60_000) void getScan(5 * 60_000).catch(() => {});
  if (!cache) return null;
  const cap = getSettings().storage_cap_gb;
  return { total: cache.report.total, capBytes: cap > 0 ? cap * GB : null, work: cache.report.categories.find((c) => c.id === "work")?.bytes ?? 0 };
}

export const GB = 1024 ** 3;

// ---- cleanup ----

export const TIERS = {
  1: "Work files (regenerable)",
  2: "Old voices and finished voice parts",
  3: "Renders of posted videos",
  4: "Files of one video",
} as const;
export type Tier = 1 | 2 | 3 | 4;

export type PlanItem = { rel: string; dir: boolean; bytes: number; files: number; videoId: string | null; cat: Category; keepDir?: boolean };
export type Plan = {
  id: string;
  at: number;
  scope: string;
  videoId: string | null;
  blocked: string | null;
  tiers: { tier: Tier; label: string; bytes: number; files: number; items: PlanItem[] }[];
  bytes: number;
  files: number;
};

// Statuses the agent may be working on: never touched automatically.
const ACTIVE = new Set(["idea", "scripted", "waiting_voice", "rendering"]);
const HOUR = 3600_000;
const DAY = 24 * HOUR;
// regenerable outside films/: posters are rebuilt when a card asks, transcripts are only for reading back
const POSTER_KEEP_MS = DAY;
const TRANSCRIPT_KEEP_MS = 3 * DAY;

export function busyReason(): string | null {
  if (videoRunning()) return "the agent is running";
  if (renderJob.current?.state === "running") return `a render is running (${renderJob.current.videoId} ${renderJob.current.lang})`;
  return null;
}

export type PlanInput =
  | { scope: "policy"; tiers?: Tier[] } // the auto-clean policy (tiers 1-3 per settings)
  | { scope: "video"; videoId: string; action: "work" | "renders" | "all" };

const item = (u: Unit): PlanItem => ({ rel: u.rel, dir: u.dir, bytes: u.bytes, files: u.files, videoId: u.videoId, cat: u.cat, keepDir: u.keepDir });

function readyHas(v: Video | undefined, units: Unit[], lang: string | null) {
  if (!v) return false;
  const name = lang ? `${v.id}_${lang}.mp4` : null;
  return units.some((u) => u.cat === "ready" && u.videoId === v.id && u.bytes > 0) && (!name || !v.ready_dir || existsSync(resolve(v.ready_dir, name)));
}

export function buildPlan(input: PlanInput, sc: Scan): Plan {
  const s = getSettings();
  const vids = new Map(listVideos().map((v) => [v.id, v]));
  const now = Date.now();
  const tiers = new Map<Tier, PlanItem[]>();
  const put = (t: Tier, u: Unit) => (tiers.get(t) ?? tiers.set(t, []).get(t)!).push(item(u));

  if (input.scope === "policy") {
    const want = new Set<Tier>(input.tiers ?? [1, 2, 3]);
    const reqs = new Map(listRequests().map((r) => [r.id, r]));
    for (const u of sc.units) {
      const v = u.videoId ? vids.get(u.videoId) : undefined;
      // 1: work files of videos nobody is working on (orphans only when untouched for 2 days)
      if (want.has(1) && u.cat === "work") {
        if (u.videoId == null && u.rel.split("/").pop()!.startsWith(".upload-")) {
          if (now - u.mtime > HOUR) put(1, u);
        } else if (v ? !ACTIVE.has(v.status) : now - u.mtime > 2 * DAY) put(1, u);
      }
      if (want.has(1) && u.cat === "posters" && now - u.mtime > POSTER_KEEP_MS) put(1, u);
      if (want.has(1) && u.cat === "transcripts" && now - u.mtime > TRANSCRIPT_KEEP_MS) put(1, u);
      // 2: old voices older than N days; parts of requests that are done, rejected or gone
      if (want.has(2) && u.cat === "stale_voices" && now - u.mtime > s.storage_keep_stale_days * DAY) put(2, u);
      if (want.has(2) && u.cat === "voice_parts" && now - u.mtime > HOUR) {
        const rid = Number(u.rel.match(/_part(\d+)\.mp3$/)?.[1]);
        const r = Number.isFinite(rid) ? reqs.get(rid) : undefined;
        if (!r || r.status === "done" || r.status === "rejected") put(2, u);
      }
      // 3: posted N+ days ago: film renders (only when the ready package holds a copy), optionally the package
      if (want.has(3) && v?.status === "posted" && now - Date.parse(v.updated_at) > s.storage_posted_days * DAY) {
        if (u.cat === "renders" && (s.storage_clean_ready || readyHas(v, sc.units, u.lang))) put(3, u);
        if (u.cat === "ready" && s.storage_clean_ready) put(3, u);
        if (u.cat === "work" && !want.has(1)) put(3, u);
      }
    }
  } else {
    const v = vids.get(input.videoId);
    const mine = sc.units.filter((u) => u.videoId === input.videoId);
    if (input.action === "work") for (const u of mine) if (u.cat === "work" || u.cat === "posters") put(1, u);
    if (input.action === "renders") {
      for (const u of mine) if (u.cat === "work") put(1, u);
      for (const u of mine) if (u.cat === "renders" && readyHas(v, sc.units, u.lang)) put(3, u);
    }
    if (input.action === "all") {
      // the whole film folder, its ready package, voices, old voices, parts and script file
      const seen = new Set<string>();
      for (const u of mine) {
        const p = u.rel.split("/");
        const rel = p[0] === "films" ? `films/${input.videoId}` : u.rel;
        const ex = seen.has(rel);
        seen.add(rel);
        if (ex) {
          const it = tiers.get(4)!.find((x) => x.rel === rel)!;
          it.bytes += u.bytes;
          it.files += u.files;
        } else put(4, { ...u, rel, dir: u.dir || p[0] === "films", keepDir: false });
      }
    }
  }

  const out = ([1, 2, 3, 4] as Tier[])
    .filter((t) => tiers.get(t)?.length)
    .map((t) => {
      const items = tiers.get(t)!.sort((a, b) => b.bytes - a.bytes);
      return { tier: t, label: TIERS[t], items, bytes: items.reduce((a, i) => a + i.bytes, 0), files: items.reduce((a, i) => a + i.files, 0) };
    });
  return {
    id: crypto.randomUUID(),
    at: now,
    scope: input.scope === "policy" ? "policy" : `video:${input.action}`,
    videoId: input.scope === "video" ? input.videoId : null,
    blocked: planBlocked(input, vids),
    tiers: out,
    bytes: out.reduce((a, t) => a + t.bytes, 0),
    files: out.reduce((a, t) => a + t.files, 0),
  };
}

function planBlocked(input: PlanInput, vids: Map<string, Video>): string | null {
  const busy = busyReason();
  if (busy) return `Not now: ${busy}. Try again when it ends.`;
  if (input.scope === "video") {
    const v = vids.get(input.videoId);
    if (v?.status === "rendering") return "This video is rendering.";
    if (input.action === "renders" && v?.status !== "posted") return "Only posted videos can drop their renders.";
  }
  return null;
}

// Real-path check: the target's parent must resolve inside data/video (a symlink is removed, never followed).
async function safeTarget(home: string, rel: string): Promise<string> {
  if (!rel || rel.startsWith("/") || rel.split("/").some((s) => s === ".." || s === "" || s === ".")) throw new Error(`bad path ${rel}`);
  const realHome = await realpath(home);
  const abs = resolve(home, rel);
  const parent = await realpath(dirname(abs));
  const target = resolve(parent, basename(abs));
  if (target === realHome || !(target + sep).startsWith(realHome + sep) || !(parent + sep).startsWith(realHome + sep)) throw new Error(`outside data/video: ${rel}`);
  return target;
}

// Never removed by a plan, whatever it says (except a typed "delete this video's files").
function protectedRel(rel: string, tier: Tier) {
  if (tier === 4) return !(/^films\/[^/]+$/.test(rel) || /^posters\/[^/]+\.jpg$/.test(rel) || /^ready\/[^/]+\/[^/]+$/.test(rel) || /^inbox\/voice\/(stale\/|parts\/)?[^/]+\.mp3$/.test(rel) || /^scripts\/[^/]+\.md$/.test(rel));
  const p = rel.split("/");
  const name = p[p.length - 1]!;
  if (name.startsWith(".upload-")) return false;
  if (p[0] === "films") return name === "film.html" || p.includes("assets") || /\.agent\./.test(name) || p.length < 4;
  if (p[0] === "ready") return tier !== 3;
  if (p[0] === "inbox") return !(p[2] === "stale" || p[2] === "parts");
  if (p[0] === "runs") return !(p.length === 2 && /^\d+\.jsonl$/.test(name));
  if (p[0] === "posters") return p.length !== 2;
  return true;
}

const plans = new Map<string, Plan>();

export async function makePlan(input: PlanInput) {
  const sc = await getScan(0);
  const plan = buildPlan(input, sc);
  plans.set(plan.id, plan);
  for (const [k, p] of plans) if (Date.now() - p.at > 30 * 60_000) plans.delete(k);
  return plan;
}

export type CleanResult = { ok: boolean; bytes: number; files: number; items: number; errors: string[]; skipped: number };

// Apply a previewed plan: re-plans from a fresh scan and removes only items in both (nothing the user didn't see,
// nothing that stopped being eligible since). `confirm` must equal the video id for "delete files of one video".
export async function applyPlan(planId: string, opts: { confirm?: string; trigger?: "manual" | "auto"; stopBelow?: number } = {}): Promise<CleanResult> {
  const seen = plans.get(planId);
  if (!seen) throw new Error("plan expired: preview again");
  if (seen.tiers.some((t) => t.tier === 4) && opts.confirm !== seen.videoId) throw new Error(`type ${seen.videoId} to confirm`);
  plans.delete(planId);
  const input: PlanInput = seen.scope === "policy" ? { scope: "policy", tiers: seen.tiers.map((t) => t.tier) } : { scope: "video", videoId: seen.videoId!, action: seen.scope.split(":")[1] as "work" };
  const fresh = buildPlan(input, await getScan(0));
  if (fresh.blocked) throw new Error(fresh.blocked);
  const allowed = new Set(seen.tiers.flatMap((t) => t.items.map((i) => `${t.tier}:${i.rel}`)));
  return execute(fresh, (t, i) => allowed.has(`${t}:${i.rel}`), opts.trigger ?? "manual", opts.stopBelow);
}

async function execute(plan: Plan, keep: (t: Tier, i: PlanItem) => boolean, trigger: string, stopBelow?: number): Promise<CleanResult> {
  const home = videoConfig().home;
  const res: CleanResult = { ok: true, bytes: 0, files: 0, items: 0, errors: [], skipped: 0 };
  const done: string[] = [];
  let total = cache?.report.total ?? 0;
  outer: for (const t of plan.tiers) {
    for (const i of t.items) {
      if (stopBelow != null && total <= stopBelow) break outer;
      if (!keep(t.tier, i) || protectedRel(i.rel, t.tier)) {
        res.skipped++;
        continue;
      }
      // re-check right before each delete: an agent run may have started meanwhile
      const busy = busyReason();
      if (busy) {
        res.errors.push(`stopped: ${busy}`);
        break outer;
      }
      try {
        const target = await safeTarget(home, i.rel);
        await rm(target, { recursive: i.dir, force: true });
        if (i.keepDir) await mkdir(target, { recursive: true });
        res.bytes += i.bytes;
        res.files += i.files;
        res.items++;
        total -= i.bytes;
        done.push(i.rel);
      } catch (e) {
        res.errors.push(`${i.rel}: ${(e as Error).message}`);
      }
    }
  }
  res.ok = !res.errors.length;
  cache = null;
  if (res.items || res.errors.length)
    await logCleanup({ at: new Date().toISOString(), trigger, scope: plan.scope, videoId: plan.videoId, tiers: plan.tiers.map((t) => t.tier), bytes: res.bytes, files: res.files, items: res.items, errors: res.errors.slice(0, 20), paths: done.slice(0, 200) });
  return res;
}

// ---- history (data/video/cleanup.log, JSON lines) ----

export type CleanupEntry = { at: string; trigger: string; scope: string; videoId: string | null; tiers: number[]; bytes: number; files: number; items: number; errors: string[]; paths: string[] };
const logPath = () => resolve(videoConfig().home, "cleanup.log");

async function logCleanup(e: CleanupEntry) {
  await mkdir(videoConfig().home, { recursive: true });
  await appendFile(logPath(), JSON.stringify(e) + "\n");
}

export async function cleanupHistory(n = 15): Promise<CleanupEntry[]> {
  try {
    return (await readFile(logPath(), "utf8"))
      .trimEnd()
      .split("\n")
      .slice(-n)
      .flatMap((l) => {
        try {
          return [JSON.parse(l) as CleanupEntry];
        } catch {
          return [];
        }
      })
      .reverse();
  } catch {
    return [];
  }
}

// ---- hourly cap check ----

export const storageCheck = { lastAt: 0, last: null as string | null };

export async function checkCap(): Promise<string> {
  const s = getSettings();
  storageCheck.lastAt = Date.now();
  if (!(s.storage_cap_gb > 0)) return (storageCheck.last = "no cap");
  const cap = s.storage_cap_gb * GB;
  let sc = await getScan(0);
  if (sc.report.total <= cap) return (storageCheck.last = "under the cap");
  if (s.storage_auto_clean) {
    const busy = busyReason();
    if (busy) return (storageCheck.last = `over the cap, cleanup waits: ${busy}`);
    const plan = buildPlan({ scope: "policy" }, sc);
    if (plan.bytes > 0) await execute(plan, () => true, "auto", cap);
    sc = await getScan(0);
    if (sc.report.total <= cap) return (storageCheck.last = `cleaned ${fmtBytes(plan.bytes)}: under the cap`);
  }
  if (alertOnce("storage:over_cap", 24)) {
    const top = [...sc.report.categories].sort((a, b) => b.bytes - a.bytes).slice(0, 3).map((c) => `${c.label} ${fmtBytes(c.bytes)}`).join(", ");
    await sendNtfy(s, {
      title: "Studio storage over the cap",
      message: `${fmtBytes(sc.report.total)} used of ${s.storage_cap_gb} GB${s.storage_auto_clean ? " after cleanup" : " (auto-clean is off)"}. Biggest: ${top}.`,
      click: `${appUrl(s)}/#/video/settings`,
      tags: ["floppy_disk"],
      priority: 3,
    });
  }
  return (storageCheck.last = "over the cap");
}

export function fmtBytes(n: number) {
  if (n >= GB) return `${(n / GB).toFixed(n >= 10 * GB ? 0 : 1)} GB`;
  if (n >= 1024 ** 2) return `${Math.round(n / 1024 ** 2)} MB`;
  return n > 0 ? `${Math.max(1, Math.round(n / 1024))} KB` : "0 KB";
}

let timer: ReturnType<typeof setInterval> | null = null;
let first: ReturnType<typeof setTimeout> | null = null;
export function startStorageLoop() {
  const run = () => void checkCap().catch((e) => console.error("[storage]", e));
  first = setTimeout(run, 2 * 60_000);
  timer = setInterval(run, HOUR);
}
export function stopStorageLoop() {
  if (first) clearTimeout(first);
  if (timer) clearInterval(timer);
}
