// SFX library (data/video/sfx/{id}.mp3 + {id}.json + video_sfx rows). Films use a sound as a SPEC cue
// ["sfx:<id>", design s, gain]; the renderer (pipeline/render/sfx.ts) lands the sound's peak on the cue time.
// The DB row is the index the studio shows; {id}.json (peak, duration) is what the renderer reads.
import { copyFileSync, existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { asc, eq } from "drizzle-orm";
import { db, schema } from "../db/client";
import { videoConfig } from "./config";
import { measureSfx, SFX_ID } from "../../../pipeline/render/sfx";
import { allFilms, filmSfx } from "./films";

export type Sfx = typeof schema.videoSfx.$inferSelect;

export const sfxDir = () => {
  const d = resolve(videoConfig().home, "sfx");
  mkdirSync(d, { recursive: true });
  return d;
};
export const sfxFile = (id: string) => resolve(sfxDir(), `${id}.mp3`);
const sidecar = (id: string) => resolve(sfxDir(), `${id}.json`);
const MIXKIT = (n: number) => `Mixkit #${n} (Mixkit free licence, mixkit.co/license/#sfxFree)`;
export const mixkitUrl = (n: number) => `https://assets.mixkit.co/active_storage/sfx/${n}/${n}-preview.mp3`;

// Mixkit sound effects listed in the motion-design skill (vendor/motion-design SKILL.md §4) plus a few
// picked for UI films. Seeded when their files are in data/video/sfx (scripts/video/sfx-seed.ts downloads them).
export const SFX_SEED: { id: string; mixkit: number; name: string; tags: string }[] = [
  { id: "click", mixkit: 1125, name: "Mouse click", tags: "ui, tap, click, button" },
  { id: "key", mixkit: 2568, name: "Keystroke", tags: "ui, typing, key, keyboard" },
  { id: "soft-tick", mixkit: 1117, name: "Soft tick", tags: "ui, tick, select, subtle" },
  { id: "check", mixkit: 1113, name: "Check", tags: "ui, confirm, check, done" },
  { id: "toggle", mixkit: 1120, name: "Toggle", tags: "ui, switch, toggle" },
  { id: "toast", mixkit: 2573, name: "Toast / confirmation", tags: "ui, notification, toast, confirm" },
  { id: "pop", mixkit: 2364, name: "Pop", tags: "ui, pop, appear, bubble" },
  { id: "bubble", mixkit: 2357, name: "Bubble click", tags: "ui, pop, bubble, message" },
  { id: "soap", mixkit: 2925, name: "Soap bubble", tags: "pop, soft, appear" },
  { id: "whoosh", mixkit: 1490, name: "Whoosh", tags: "transition, whoosh, reveal, swipe" },
  { id: "rise", mixkit: 1489, name: "Rise", tags: "transition, riser, build-up, reveal" },
  { id: "flip", mixkit: 1485, name: "Flip", tags: "transition, flip, card, page" },
  { id: "impact", mixkit: 1143, name: "Impact", tags: "impact, drop, hit, cinematic" },
  { id: "shutter", mixkit: 1430, name: "Camera shutter", tags: "camera, snap, shutter, scan" },
  { id: "lens", mixkit: 1433, name: "Lens / focus", tags: "camera, zoom, focus" },
  { id: "sparkle", mixkit: 3083, name: "Sparkle", tags: "magic, sparkle, reveal, success" },
  { id: "success", mixkit: 2865, name: "Success chime", tags: "success, win, done, result" },
  { id: "coins", mixkit: 866, name: "Clinking coins", tags: "money, sale, payment, cash" },
  { id: "message", mixkit: 933, name: "Message pop", tags: "notification, message, chat" },
  { id: "notify", mixkit: 2867, name: "Dry pop-up notification", tags: "notification, alert, toast" },
  { id: "swoosh", mixkit: 1471, name: "Short swoosh", tags: "transition, swoosh, swipe, fast" },
  { id: "correct", mixkit: 2358, name: "Correct answer tone", tags: "success, confirm, correct, ding" },
];

const round = (x: number, d = 3) => Math.round(x * 10 ** d) / 10 ** d;
// default cue gain: the sound's peak at about 0.25 (the films' synthesized cues sit at 0.1-0.45 of full scale)
const gainFor = (amp: number) => round(Math.min(0.8, Math.max(0.05, amp > 0 ? 0.25 / amp : 0.3)), 2);

function writeSidecar(s: Pick<Sfx, "id" | "peak" | "duration">) {
  writeFileSync(sidecar(s.id), JSON.stringify({ peak: s.peak, duration: s.duration }) + "\n");
}

export const listSfx = () => db.select().from(schema.videoSfx).orderBy(asc(schema.videoSfx.createdAt), asc(schema.videoSfx.id)).all();
export const getSfx = (id: string) => db.select().from(schema.videoSfx).where(eq(schema.videoSfx.id, id)).get() ?? null;

export async function ensureSfx() {
  const have = new Set(listSfx().map((s) => s.id));
  for (const s of SFX_SEED) {
    if (have.has(s.id) || !existsSync(sfxFile(s.id))) continue;
    const m = await measureSfx(sfxFile(s.id));
    const row = { id: s.id, name: s.name, tags: s.tags, duration: round(m.duration), peak: m.peak, gain: gainFor(m.amp), source: MIXKIT(s.mixkit), enabled: true, createdAt: new Date().toISOString() };
    db.insert(schema.videoSfx).values(row).onConflictDoNothing().run();
    if (!existsSync(sidecar(s.id))) writeSidecar(row);
  }
}

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40);

export async function addSfx(src: string, meta: { id?: string; name: string; tags?: string; peak?: number | null; gain?: number | null; source?: string | null }) {
  const id = slug(meta.id || meta.name);
  if (!SFX_ID.test(id)) throw new Error("give the sound a name");
  if (getSfx(id)) throw new Error(`a sound called ${id} exists`);
  copyFileSync(src, sfxFile(id));
  let m: Awaited<ReturnType<typeof measureSfx>>;
  try {
    m = await measureSfx(sfxFile(id));
  } catch {
    m = { duration: 0, peak: 0, amp: 0 };
  }
  if (!m.duration) {
    rmSync(sfxFile(id), { force: true });
    throw new Error("not an audio file ffmpeg can read");
  }
  if (m.duration > 12) {
    rmSync(sfxFile(id), { force: true });
    throw new Error(`${m.duration.toFixed(1)} s is long for a sound effect (max 12 s): trim it first`);
  }
  const peak = meta.peak != null && meta.peak >= 0 && meta.peak <= m.duration ? round(meta.peak) : m.peak;
  const row = {
    id,
    name: meta.name.trim(),
    tags: meta.tags?.trim() ?? "",
    duration: round(m.duration),
    peak,
    gain: meta.gain != null && meta.gain > 0 && meta.gain <= 1.5 ? round(meta.gain, 2) : gainFor(m.amp),
    source: meta.source ?? null,
    enabled: true,
    createdAt: new Date().toISOString(),
  };
  db.insert(schema.videoSfx).values(row).run();
  writeSidecar(row);
  return getSfx(id)!;
}

export function updateSfx(id: string, patch: Partial<Pick<Sfx, "name" | "tags" | "peak" | "gain" | "source" | "enabled">>) {
  const s = getSfx(id);
  if (!s) throw new Error("no such sound");
  if (patch.peak != null && !(patch.peak >= 0 && patch.peak <= s.duration)) throw new Error(`peak: 0-${s.duration} s`);
  if (patch.gain != null && !(patch.gain > 0 && patch.gain <= 1.5)) throw new Error("gain: 0-1.5");
  if (patch.name != null && !patch.name.trim()) throw new Error("name");
  db.update(schema.videoSfx).set(patch).where(eq(schema.videoSfx.id, id)).run();
  const next = getSfx(id)!;
  if (patch.peak != null) writeSidecar(next);
  return next;
}

// Films that play each library sound: {id: ["video_id/lang", ...]}
export function sfxUsage(): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const f of allFilms()) for (const id of filmSfx(f)) (out[id] ??= []).push(`${f.videoId}/${f.lang}`);
  return out;
}

export function deleteSfx(id: string) {
  const used = sfxUsage()[id] ?? [];
  if (used.length) throw new Error(`${used.length} film${used.length > 1 ? "s use" : " uses"} it (${used.slice(0, 4).join(", ")}${used.length > 4 ? "…" : ""}): turn it off instead`);
  db.delete(schema.videoSfx).where(eq(schema.videoSfx.id, id)).run();
  rmSync(sfxFile(id), { force: true });
  rmSync(sidecar(id), { force: true });
}

// Download the seed sounds that are missing (Mixkit previews), then add them to the library.
export async function seedSfx(log: (m: string) => void = () => {}) {
  let added = 0;
  const failed: string[] = [];
  for (const s of SFX_SEED) {
    if (existsSync(sfxFile(s.id))) continue;
    try {
      const res = await fetch(mixkitUrl(s.mixkit), { headers: { "user-agent": "Mozilla/5.0" }, signal: AbortSignal.timeout(20_000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const buf = new Uint8Array(await res.arrayBuffer());
      if (buf.length < 1000 || buf.length > 3_000_000) throw new Error(`${buf.length} bytes`);
      writeFileSync(sfxFile(s.id), buf);
      added++;
      log(`${s.id} <- Mixkit #${s.mixkit}`);
    } catch (e) {
      failed.push(s.id);
      log(`${s.id}: ${(e as Error).message}`);
    }
  }
  await ensureSfx();
  return { added, failed };
}
