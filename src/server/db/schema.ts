import { sqliteTable, text, integer, real, index } from "drizzle-orm/sqlite-core";
import type { ModelMap, Prices, ProviderKind } from "../llm/types";

// One row per video agent run (claude -p), shown on the studio page.
export const runs = sqliteTable(
  "runs",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    stage: text("stage").notNull(),
    model: text("model").notNull(),
    startedAt: integer("started_at").notNull(),
    durationMs: integer("duration_ms"),
    exitCode: integer("exit_code"),
    ok: integer("ok", { mode: "boolean" }).notNull().default(false),
    costUsd: real("cost_usd"),
    inputTokens: integer("input_tokens"),
    outputTokens: integer("output_tokens"),
    cacheReadTokens: integer("cache_read_tokens"),
    cacheWriteTokens: integer("cache_write_tokens"),
    numTurns: integer("num_turns"),
    toolsUsed: text("tools_used", { mode: "json" }).$type<string[]>(),
    error: text("error"),
    // one job per run (runner.ts pickJob): setup | request | make | brainstorm | render | reminder | quota
    task: text("task"),
    // what the job is about: brief id, request id, video id or project id
    subject: text("subject"),
  },
  (t) => [index("runs_started").on(t.startedAt)],
);

export const settings = sqliteTable("settings", {
  key: text("key").primaryKey(),
  value: text("value", { mode: "json" }).notNull(),
});

// Video agent ledger (prompts/video/core.md, section B). Timestamps are ISO strings.
export const videos = sqliteTable(
  "videos",
  {
    id: text("id").primaryKey(),
    projectId: text("project_id").notNull(),
    day: text("day").notNull(),
    pillar: integer("pillar").notNull(),
    mode: text("mode").notNull(),
    feature: text("feature").notNull(),
    businessType: text("business_type"),
    angle: text("angle").notNull(),
    hookEn: text("hook_en").notNull(),
    hookFr: text("hook_fr").notNull(),
    hookDar: text("hook_dar").notNull(),
    // {lang code: hook} for every language of the video (hook_en/fr/dar kept for the first three)
    hooks: text("hooks").notNull().default("{}"),
    status: text("status").notNull(),
    failReason: text("fail_reason"),
    attempts: integer("attempts").notNull().default(0),
    scriptsMd: text("scripts_md"),
    workDir: text("work_dir"),
    readyDir: text("ready_dir"),
    // languages this video is made in (JSON array, subset of en/fr/dar), from video_langs at creation
    langs: text("langs").notNull().default('["en","fr","dar"]'),
    // format (src/server/video/format.ts): set at creation from the prompt, idea or project
    length: text("length"),
    pace: text("pace"),
    // music track (video_music.id) the film uses
    music: text("music"),
    // shape (src/server/video/format.ts ASPECTS); null = 9:16
    aspect: text("aspect"),
    // set when this video is another shape of an existing one (same script and voice)
    sourceVideo: text("source_video"),
    renders: text("renders").notNull().default("{}"),
    voiceRemindedAt: text("voice_reminded_at"),
    notified: text("notified").notNull().default("{}"),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (t) => [index("videos_day").on(t.day), index("videos_status").on(t.status)],
);

export const videoAlerts = sqliteTable("video_alerts", {
  key: text("key").primaryKey(),
  sentAt: text("sent_at").notNull(),
});

// Edit requests from the studio: the agent applies them first, then writes back a note.
export const videoRequests = sqliteTable(
  "video_requests",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    videoId: text("video_id").notNull(),
    // null = all of the video's languages
    lang: text("lang"),
    // what may change: film (visuals only), script (words: voice must be re-recorded), any
    scope: text("scope").notNull().default("any"),
    text: text("text").notNull(),
    status: text("status").notNull().default("pending"), // pending | waiting_voice | done | rejected
    note: text("note"),
    // extend requests: "part" = the user records only the new lines (spliced in), "full" = re-record the whole voice
    voiceMode: text("voice_mode"),
    // extend + part: {lang: {lines: string[], file: string | null}} written by the agent, files uploaded by the user
    parts: text("parts", { mode: "json" }).$type<Record<string, { lines: string[]; file: string | null }>>(),
    createdAt: text("created_at").notNull(),
    doneAt: text("done_at"),
  },
  (t) => [index("video_requests_video").on(t.videoId), index("video_requests_status").on(t.status)],
);

// Video projects: each has its own brief (facts, audience, rules), sources, brand, languages and quota.
export const videoProjects = sqliteTable("video_projects", {
  id: text("id").primaryKey(), // slug
  name: text("name").notNull(),
  prefix: text("prefix").notNull().unique(), // video ids: {prefix}-YYYYMMDD-NN
  brief: text("brief").notNull().default(""), // markdown, the single source of truth for this project
  sources: text("sources", { mode: "json" }).$type<{ name: string; url: string }[]>().notNull().default([]),
  brand: text("brand", { mode: "json" }).$type<VideoBrand>().notNull().default({}),
  langs: text("langs", { mode: "json" }).$type<string[]>().notNull().default(["en", "fr", "dar"]),
  perDay: integer("per_day").notNull().default(0), // 0 = only on request
  // default format for this project's videos (src/server/video/format.ts)
  length: text("length").notNull().default("standard"),
  pace: text("pace").notNull().default("balanced"),
  // default music track (video_music.id); null = the agent picks per video
  music: text("music"),
  // default shape for new videos
  aspect: text("aspect").notNull().default("9:16"),
  // VFX catalog effects pinned for this project's films (pipeline/vfx ids)
  vfx: text("vfx", { mode: "json" }).$type<string[]>().notNull().default([]),
  enabled: integer("enabled", { mode: "boolean" }).notNull().default(true),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
});

export type VideoBrand = {
  base_url?: string;
  landing?: Partial<Record<"en" | "fr" | "dar", string>>;
  utm_campaign?: string;
  whatsapp_url?: string;
  accent?: string;
  accent2?: string;
  ground?: string;
  ink?: string;
  font?: string;
  logo?: string; // file name under data/video/projects/{id}/ or a path in a source repo
};

// Prompts from the studio: "make" = make exactly this video now, "brainstorm" = propose ideas to pick from.
export const videoBriefs = sqliteTable("video_briefs", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  projectId: text("project_id").notNull(),
  kind: text("kind").notNull(), // make | brainstorm
  text: text("text").notNull(),
  count: integer("count").notNull().default(1), // ideas to propose (brainstorm) or videos to make
  langs: text("langs", { mode: "json" }).$type<string[]>(), // null = the project's languages
  length: text("length"), // null = the project's
  pace: text("pace"),
  aspect: text("aspect"),
  // VFX catalog effects this prompt asks for (pipeline/vfx ids); null = none pinned
  vfx: text("vfx", { mode: "json" }).$type<string[]>(),
  status: text("status").notNull().default("pending"), // pending | done | rejected
  note: text("note"),
  createdAt: text("created_at").notNull(),
  doneAt: text("done_at"),
});

// Ideas the agent proposed (brainstorm) waiting for a yes/no, and what became of them.
export const videoIdeas = sqliteTable(
  "video_ideas",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    projectId: text("project_id").notNull(),
    briefId: integer("brief_id"),
    title: text("title").notNull(),
    hook: text("hook"),
    angle: text("angle"),
    pillar: integer("pillar"),
    why: text("why"),
    status: text("status").notNull().default("proposed"), // proposed | approved | dismissed | made
    videoId: text("video_id"),
    // format the video should use: from its brainstorm prompt, null = the project's
    length: text("length"),
    pace: text("pace"),
    aspect: text("aspect"),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (t) => [index("video_ideas_status").on(t.status)],
);

// Languages a video can be made in. The agent writes each script following `guide`; the studio parses `label` headings.
export const videoLanguages = sqliteTable("video_languages", {
  code: text("code").primaryKey(), // en, fr, dar, ar, es, pt-br… (voice files: {video_id}_{code}.mp3)
  name: text("name").notNull(), // English, Darija…
  label: text("label").notNull(), // heading in the scripts .md: EN, DARIJA…
  rtl: integer("rtl", { mode: "boolean" }).notNull().default(false),
  wordsPerSec: real("words_per_sec").notNull().default(2.5),
  voice: text("voice"), // ElevenLabs voice to use (name, shown to the user)
  voiceId: text("voice_id"), // ElevenLabs voice id for on-demand generation
  guide: text("guide").notNull().default(""), // how to write it: dialect, script, code-switching, numbers, URL, on-screen text
  sort: integer("sort").notNull().default(100),
  createdAt: text("created_at").notNull(),
});

// Music library: tracks the agent (or the user, on the timeline) picks per video. Files in data/video/music/.
export const videoMusic = sqliteTable("video_music", {
  id: text("id").primaryKey(), // slug, also the file name: {id}.mp3
  name: text("name").notNull(),
  mood: text("mood").notNull().default(""), // comma tags: upbeat, calm, piano, hip-hop…
  bpm: real("bpm"),
  drop: real("drop").notNull().default(0), // seconds into the track where the drop / main hit lands
  duration: real("duration").notNull().default(0),
  source: text("source"), // where it came from + licence
  enabled: integer("enabled", { mode: "boolean" }).notNull().default(true),
  createdAt: text("created_at").notNull(),
});

// SFX library: recorded sound effects films use as SPEC cues ["sfx:<id>", design s, gain]. Files in data/video/sfx/.
export const videoSfx = sqliteTable("video_sfx", {
  id: text("id").primaryKey(), // slug, also the file name: {id}.mp3, and the cue kind sfx:{id}
  name: text("name").notNull(),
  tags: text("tags").notNull().default(""), // comma tags: ui, tap, typing, transition, impact…
  duration: real("duration").notNull().default(0),
  peak: real("peak").notNull().default(0), // seconds into the file where the hit is: the cue time lands here
  gain: real("gain").notNull().default(0.3), // default cue gain when the agent or the timeline adds it
  source: text("source"), // where it came from + licence
  enabled: integer("enabled", { mode: "boolean" }).notNull().default(true),
  createdAt: text("created_at").notNull(),
});

// Render queue (src/server/video/render.ts): code renders (voices in, re-render) and timeline renders, one at a time.
export const renderJobs = sqliteTable(
  "render_jobs",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    videoId: text("video_id").notNull(),
    lang: text("lang").notNull(),
    // code = re-time to the voice + render + package; timeline = render the film exactly as it is (timeline editor)
    kind: text("kind").notNull().default("code"),
    reason: text("reason"),
    state: text("state").notNull().default("queued"), // queued | running | done | failed | agent (handed to the agent)
    error: text("error"),
    // short log: stage timings and the last lines of final.sh
    log: text("log"),
    createdAt: integer("created_at").notNull(),
    startedAt: integer("started_at"),
    endedAt: integer("ended_at"),
  },
  (t) => [index("render_jobs_state").on(t.state), index("render_jobs_video").on(t.videoId)],
);

// Model providers for the agent (docs/LLM_PROXY.md): the proxy at /llm forwards the CLI's requests to the active one.
// api_key never leaves the server (not to the browser, the agent's env or transcripts).
export const llmProviders = sqliteTable("llm_providers", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  name: text("name").notNull(),
  kind: text("kind").$type<ProviderKind>().notNull(), // anthropic | openai
  baseUrl: text("base_url").notNull(),
  apiKey: text("api_key").notNull().default(""),
  models: text("models", { mode: "json" }).$type<ModelMap>().notNull(),
  authHeader: text("auth_header").$type<"x-api-key" | "bearer">().notNull().default("x-api-key"),
  passBeta: integer("pass_beta", { mode: "boolean" }).notNull().default(false),
  maxTokensField: text("max_tokens_field").$type<"max_tokens" | "max_completion_tokens">().notNull().default("max_tokens"),
  maxOutputTokens: integer("max_output_tokens"),
  headers: text("headers", { mode: "json" }).$type<Record<string, string>>().notNull().default({}),
  prices: text("prices", { mode: "json" }).$type<Prices>(), // $ per million tokens, null = unknown
  createdAt: integer("created_at").notNull(),
  updatedAt: integer("updated_at").notNull(),
});
