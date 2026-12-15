import { readFileSync, statSync } from "node:fs";
import { isAbsolute, resolve } from "node:path";
import { homedir } from "node:os";
import { env } from "../env";

// The video agent's config lives in its prompt core (CONFIG ini block), so it is tuned in one place.
// The prompt is split per job (src/server/video/jobs.ts): core.md + the sections a job needs.
export const PROMPT_PATH = resolve(env.root, "prompts/video/core.md");

export type VideoConfig = {
  raw: Record<string, string>;
  home: string;
  voiceInbox: string;
  scriptsOut: string;
  readyDir: string;
  workDir: string;
  lockDir: string;
  dailyLog: string;
  videosPerDay: number;
  maxWaitingVoice: number;
  lockStaleHours: number;
  voiceReminderHours: number;
  timezone: string;
  voiceProvider: string;
  postingProvider: string;
};

let cached: { mtime: number; value: VideoConfig } | null = null;

const path = (v: string) => {
  const p = v.startsWith("~/") ? resolve(homedir(), v.slice(2)) : v;
  return isAbsolute(p) ? p : resolve(env.root, p);
};

export function parseIni(md: string): Record<string, string> {
  const block = md.match(/## CONFIG[\s\S]*?```ini\n([\s\S]*?)```/)?.[1] ?? "";
  const out: Record<string, string> = {};
  for (const line of block.split("\n")) {
    const m = line.match(/^([A-Z_]+)\s*=\s*(.*)$/);
    if (!m) continue;
    out[m[1]!] = m[2]!.replace(/\s+#.*$/, "").trim();
  }
  return out;
}

export function videoConfig(): VideoConfig {
  const mtime = statSync(PROMPT_PATH).mtimeMs;
  if (cached && cached.mtime === mtime) return cached.value;
  const raw = parseIni(readFileSync(PROMPT_PATH, "utf8"));
  const num = (k: string, d: number) => (Number.isFinite(Number(raw[k])) && raw[k] !== "" ? Number(raw[k]) : d);
  const value: VideoConfig = {
    raw,
    home: path(raw.VIDEO_HOME || "data/video"),
    voiceInbox: path(raw.VOICE_INBOX || "data/video/inbox/voice"),
    scriptsOut: path(raw.SCRIPTS_OUT || "data/video/scripts"),
    readyDir: path(raw.READY_DIR || "data/video/ready"),
    workDir: path(raw.WORK_DIR || "data/video/films"),
    lockDir: path(raw.LOCK_DIR || "data/video/run.lock"),
    dailyLog: path(raw.DAILY_LOG || "data/video/daily.log"),
    videosPerDay: num("MAX_VIDEOS_PER_DAY", num("VIDEOS_PER_DAY", 20)),
    maxWaitingVoice: num("MAX_WAITING_VOICE", 15),
    lockStaleHours: num("LOCK_STALE_HOURS", 2),
    voiceReminderHours: num("VOICE_REMINDER_HOURS", 6),
    timezone: raw.TIMEZONE || "Africa/Casablanca",
    voiceProvider: raw.VOICE_PROVIDER || "manual",
    postingProvider: raw.POSTING_PROVIDER || "none",
  };
  cached = { mtime, value };
  return value;
}

// YYYY-MM-DD in the video timezone.
export function videoDay(cfg = videoConfig(), d = new Date()) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: cfg.timezone, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
}
