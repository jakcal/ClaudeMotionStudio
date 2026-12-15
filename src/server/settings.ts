import { z } from "zod";
import { db, schema } from "./db/client";

const model = z.enum(["sonnet", "opus"]);
const jobModels = z.object({
  // project setup: read the repos, write the brief
  setup: model,
  // propose ideas
  brainstorm: model,
  // copy-only edit requests and splicing a recorded voice part
  copy: model,
  // new films, film edits, new shapes, added sections, the daily quota
  film: model,
  // renders the studio's code could not time to the voice
  render: model,
});
export type JobModels = z.infer<typeof jobModels>;
export const JOB_MODEL_DEFAULTS: JobModels = { setup: "sonnet", brainstorm: "sonnet", copy: "sonnet", film: "opus", render: "sonnet" };

export const settingsSchema = z.object({
  // stops the scheduler (nothing new starts; a running agent finishes)
  paused: z.boolean(),
  // daily quota on/off. Off: the agent still makes what you ask for (prompts, ideas, edits, renders)
  video_enabled: z.boolean(),
  video_every_min: z.number().int().min(1).max(1440),
  // languages for new videos (each video keeps the list it was created with)
  video_langs: z.array(z.string().regex(/^[a-z]{2,3}(-[a-z0-9]{2,8})?$/)).min(1),
  // model for agent runs: auto = per job kind (video_models); sonnet / opus = every job on that model
  video_model: z.enum(["auto", "sonnet", "opus"]),
  // per job kind when video_model is auto (src/server/video/jobs.ts): films need Opus, the rest is fine on Sonnet
  video_models: jobModels,
  // Chromium capture workers per final render: 0 = auto (physical cores / 2, pipeline/render/workers.ts)
  render_workers: z.number().int().min(0).max(64),
  // model provider for agent runs (llm_providers id, docs/LLM_PROXY.md); 0 = the machine's Claude login
  agent_provider: z.number().int().min(0),

  // ntfy push (voice handoffs, ready videos, problems)
  notify_enabled: z.boolean(),
  ntfy_server: z.string().url(),
  ntfy_topic: z.string(),
  // base URL used in notification links (empty = LAN address)
  app_url: z.string(),

  // storage: cap in GB (0 = off); when over it and auto-clean is on, the hourly check removes regenerable files
  storage_cap_gb: z.number().min(0).max(100000),
  storage_auto_clean: z.boolean(),
  // old voices (inbox/voice/stale) kept this many days
  storage_keep_stale_days: z.number().int().min(0).max(3650),
  // posted videos older than this drop their film renders (the ready package stays)
  storage_posted_days: z.number().int().min(0).max(3650),
  // also remove the ready package of those posted videos
  storage_clean_ready: z.boolean(),
});

export type Settings = z.infer<typeof settingsSchema>;

const defaults: Settings = {
  paused: false,
  video_enabled: false,
  video_every_min: 15,
  video_langs: ["en"],
  video_model: "auto",
  render_workers: 0,
  agent_provider: 0,
  video_models: JOB_MODEL_DEFAULTS,
  notify_enabled: true,
  ntfy_server: "https://ntfy.sh",
  ntfy_topic: "",
  app_url: "",
  storage_cap_gb: 0,
  storage_auto_clean: false,
  storage_keep_stale_days: 14,
  storage_posted_days: 30,
  storage_clean_ready: false,
};

let cached: { at: number; value: Settings } | null = null;

export function getSettings(): Settings {
  if (cached && Date.now() - cached.at < 2000) return cached.value;
  const rows = db.select().from(schema.settings).all();
  const out: Record<string, unknown> = { ...defaults };
  const shape = settingsSchema.shape as Record<string, z.ZodType>;
  for (const r of rows) {
    if (!(r.key in shape)) continue;
    // drop one bad stored key instead of falling back to all defaults
    if (shape[r.key]!.safeParse(r.value).success) out[r.key] = r.value;
  }
  const value = settingsSchema.parse(out);
  cached = { at: Date.now(), value };
  return value;
}

export function updateSettings(patch: Partial<Settings>): Settings {
  const next = settingsSchema.parse({ ...getSettings(), ...patch });
  cached = null;
  db.transaction((tx) => {
    for (const key of Object.keys(patch)) {
      if (!(key in defaults)) continue;
      const v = next[key as keyof Settings];
      tx.insert(schema.settings).values({ key, value: v }).onConflictDoUpdate({ target: schema.settings.key, set: { value: v } }).run();
    }
  });
  cached = null;
  return next;
}

export function ensureNtfyTopic() {
  if (getSettings().ntfy_topic) return;
  updateSettings({ ntfy_topic: `studio-${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}` });
}
