import { asc, eq, sql } from "drizzle-orm";
import { db, schema } from "../db/client";

// Language registry for videos (Video page > Languages). Seeded with the three the pipeline started with.
export type VideoLanguage = typeof schema.videoLanguages.$inferSelect;

export const CODE = /^[a-z]{2,3}(-[a-z0-9]{2,8})?$/;

const SEED: Omit<VideoLanguage, "createdAt" | "voiceId">[] = [
  {
    code: "en",
    name: "English",
    label: "EN",
    rtl: false,
    wordsPerSec: 2.6,
    voice: "any ElevenLabs English voice (user picks)",
    guide: "Plain, warm, direct English. Short sentences. Numbers as digits on screen, as words in VO when they are prices.",
    sort: 10,
  },
  {
    code: "fr",
    name: "French",
    label: "FR",
    rtl: false,
    wordsPerSec: 2.5,
    voice: "any ElevenLabs French voice (user picks)",
    guide: "The French the project's audience actually speaks (its region and register, not generic marketing French). Vous form. No anglicisms the audience would not use.",
    sort: 20,
  },
  {
    code: "dar",
    name: "Darija",
    label: "DARIJA",
    rtl: false,
    wordsPerSec: 2.2,
    voice: "Badr - Warm Moroccan Darija Narrator",
    guide:
      "Real Casablanca Darija with natural French code-switching where people use it (stock, commande, facture, réservation, client). " +
      "Voice-over in Arabic script (ElevenLabs reads it best; Latin Darija gets mispronounced). Spell numbers out in Darija words. " +
      "Say the URL as letters + \"نقطة\" + TLD. On-screen text in Latin Darija (7, 3, 9 for ح ع ق), short. Add an English gloss table for the spoken lines.",
    sort: 30,
  },
];

export function ensureLanguages() {
  if (db.select().from(schema.videoLanguages).limit(1).all().length) return;
  const now = new Date().toISOString();
  for (const l of SEED) db.insert(schema.videoLanguages).values({ ...l, createdAt: now }).run();
}

export function listLanguages(): VideoLanguage[] {
  return db.select().from(schema.videoLanguages).orderBy(asc(schema.videoLanguages.sort), asc(schema.videoLanguages.code)).all();
}

export const langCodes = () => listLanguages().map((l) => l.code);

export function getLanguage(code: string) {
  return db.select().from(schema.videoLanguages).where(eq(schema.videoLanguages.code, code)).get() ?? null;
}

export function saveLanguage(input: Partial<VideoLanguage> & { code: string }): VideoLanguage {
  const code = input.code.trim().toLowerCase();
  if (!CODE.test(code)) throw new Error("code: 2-3 letters, optional -variant (ar, es, pt-br)");
  if (input.label != null && !/^[A-Za-z][A-Za-z0-9-]{0,15}$/.test(input.label)) throw new Error("heading: letters, digits, dashes (e.g. AR)");
  if (input.wordsPerSec != null && !(input.wordsPerSec > 0.5 && input.wordsPerSec < 6)) throw new Error("words per second: 0.5-6");
  const prev = getLanguage(code);
  const { createdAt: _c, ...rest } = input;
  if (prev) db.update(schema.videoLanguages).set({ ...rest, code }).where(eq(schema.videoLanguages.code, code)).run();
  else {
    if (!input.name?.trim()) throw new Error("name is required");
    db.insert(schema.videoLanguages)
      .values({ label: code.toUpperCase(), sort: 100, ...rest, code, name: input.name.trim(), createdAt: new Date().toISOString() } as typeof schema.videoLanguages.$inferInsert)
      .run();
  }
  return getLanguage(code)!;
}

// Only languages no project and no video uses can go.
export function deleteLanguage(code: string) {
  const inUse = db.all<{ n: number }>(sql`select count(*) as n from videos where langs like ${`%"${code}"%`}`)[0]?.n ?? 0;
  const projects = db.select().from(schema.videoProjects).all().filter((p) => p.langs.includes(code));
  if (inUse || projects.length) throw new Error(`in use by ${projects.length ? projects.map((p) => p.name).join(", ") : `${inUse} video(s)`}`);
  db.delete(schema.videoLanguages).where(eq(schema.videoLanguages.code, code)).run();
}
