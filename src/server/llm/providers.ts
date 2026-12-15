// Model providers for the agent (docs/LLM_PROXY.md). Stored in llm_providers; the key never leaves the server.
import { z } from "zod";
import { eq } from "drizzle-orm";
import { db, schema } from "../db/client";
import { getSettings } from "../settings";
import type { ModelMap, Preset, Provider, ProviderKind, ProviderPublic } from "./types";

const t = schema.llmProviders;

function httpUrl(s: string) {
  try {
    const u = new URL(s);
    return (u.protocol === "http:" || u.protocol === "https:") && !!u.hostname;
  } catch {
    return false;
  }
}

const modelId = z.string().trim().max(200);
const price = z.number().min(0).max(100000);

// Field rules without defaults: a patch (partial) must not fill missing fields with defaults
const fields = {
  name: z.string().trim().min(1).max(80),
  kind: z.enum(["anthropic", "openai"]),
  baseUrl: z
    .string()
    .trim()
    .refine(httpUrl, "baseUrl must be an http(s) URL")
    .transform((s) => s.replace(/\/+$/, "")),
  apiKey: z.string().trim().max(4096),
  models: z.object({ opus: modelId, sonnet: modelId, haiku: modelId }),
  authHeader: z.enum(["x-api-key", "bearer"]),
  passBeta: z.boolean(),
  maxTokensField: z.enum(["max_tokens", "max_completion_tokens"]),
  maxOutputTokens: z.number().int().min(1).max(10_000_000).nullable(),
  headers: z.record(
    z.string().regex(/^[A-Za-z0-9!#$%&'*+.^_`|~-]+$/, "bad header name"),
    z.string().max(4096).refine((v) => !/[\r\n\0]/.test(v), "bad header value"),
  ),
  prices: z.object({ input: price, output: price, cacheRead: price, cacheWrite: price }).nullable(),
};

const full = z.object(fields).superRefine((p, ctx) => {
  // an OpenAI-compatible server knows nothing of Claude ids: it needs at least one model to map to
  if (p.kind === "openai" && !p.models.sonnet && !p.models.opus)
    ctx.addIssue({ code: "custom", path: ["models"], message: "set at least the sonnet or opus model" });
});

const DEFAULTS = {
  apiKey: "",
  models: { opus: "", sonnet: "", haiku: "" },
  authHeader: "x-api-key" as const,
  passBeta: false,
  maxTokensField: "max_tokens" as const,
  maxOutputTokens: null,
  headers: {},
  prices: null,
};

// POST body: name, kind, baseUrl required; the rest defaults
export const providerInputSchema = z.object({
  ...fields,
  apiKey: fields.apiKey.optional(),
  models: z.object({ opus: modelId.optional(), sonnet: modelId.optional(), haiku: modelId.optional() }).optional(),
  authHeader: fields.authHeader.optional(),
  passBeta: fields.passBeta.optional(),
  maxTokensField: fields.maxTokensField.optional(),
  maxOutputTokens: fields.maxOutputTokens.optional(),
  headers: fields.headers.optional(),
  prices: fields.prices.optional(),
});
export type ProviderInputRaw = z.input<typeof providerInputSchema>;

// PUT body: any subset; apiKey "" or missing = keep the stored key
// clearKey: true = remove the stored key (keyless local servers)
export const providerPatchSchema = providerInputSchema.partial().extend({ clearKey: z.boolean().optional() });
export type ProviderPatch = z.input<typeof providerPatchSchema>;

const fill = (m?: Partial<ModelMap>): ModelMap => ({ opus: m?.opus ?? "", sonnet: m?.sonnet ?? "", haiku: m?.haiku ?? "" });

export function listProviders(): Provider[] {
  return db.select().from(t).orderBy(t.id).all();
}

export function getProvider(id: number): Provider | null {
  if (!Number.isInteger(id) || id <= 0) return null;
  return db.select().from(t).where(eq(t.id, id)).get() ?? null;
}

export function createProvider(input: ProviderInputRaw): Provider {
  const p = full.parse({ ...DEFAULTS, ...strip(input), models: fill(input.models) });
  const now = Date.now();
  return db.insert(t).values({ ...p, createdAt: now, updatedAt: now }).returning().get();
}

export function updateProvider(id: number, patch: ProviderPatch): Provider {
  const old = getProvider(id);
  if (!old) throw new Error(`provider ${id} not found`);
  const { id: _id, createdAt: _c, updatedAt: _u, ...base } = old;
  const rest = strip(patch);
  if (patch.clearKey) rest.apiKey = "";
  else if (!rest.apiKey) delete rest.apiKey;
  const p = full.parse({ ...base, ...rest, models: patch.models ? { ...old.models, ...dropUndefined(patch.models) } : old.models });
  return db.update(t).set({ ...p, updatedAt: Date.now() }).where(eq(t.id, id)).returning().get()!;
}

export function deleteProvider(id: number) {
  db.delete(t).where(eq(t.id, id)).run();
}

export function toPublic(p: Provider): ProviderPublic {
  const { apiKey, ...rest } = p;
  const keyHint = !apiKey ? "" : apiKey.length <= 10 ? "…" : `${apiKey.slice(0, 3)}…${apiKey.slice(-4)}`;
  return { ...rest, hasKey: !!apiKey, keyHint };
}

// 0 = the machine's Claude login
export function activeProvider(): Provider | null {
  const id = getSettings().agent_provider;
  return id ? getProvider(id) : null;
}

export function familyOf(requested: string): keyof ModelMap {
  const r = requested.toLowerCase();
  return r.includes("opus") ? "opus" : r.includes("haiku") ? "haiku" : "sonnet";
}

// Claude id the CLI asked for -> provider model. Empty entry: sonnet, then opus; none set (anthropic kind) = as asked.
export function modelFor(p: Provider, requested: string): string {
  return p.models[familyOf(requested)] || p.models.sonnet || p.models.opus || requested;
}

const preset = (id: string, name: string, kind: ProviderKind, baseUrl: string, o: Partial<Preset> = {}): Preset => ({
  id,
  name,
  kind,
  baseUrl,
  authHeader: "bearer",
  passBeta: false,
  maxTokensField: "max_tokens",
  ...o,
});

export const PRESETS: Preset[] = [
  preset("anthropic", "Anthropic", "anthropic", "https://api.anthropic.com", { authHeader: "x-api-key", passBeta: true }),
  preset("openai", "OpenAI", "openai", "https://api.openai.com/v1", { maxTokensField: "max_completion_tokens" }),
  preset("openrouter", "OpenRouter", "openai", "https://openrouter.ai/api/v1"),
  preset("deepseek", "DeepSeek", "openai", "https://api.deepseek.com"),
  preset("groq", "Groq", "openai", "https://api.groq.com/openai/v1"),
  preset("together", "Together", "openai", "https://api.together.xyz/v1"),
  preset("ollama", "Ollama", "openai", "http://127.0.0.1:11434/v1", { note: "Local server, no key needed." }),
  preset("lmstudio", "LM Studio", "openai", "http://127.0.0.1:1234/v1", { note: "Local server, no key needed." }),
  preset("custom", "Custom", "openai", ""),
];

function dropUndefined<T extends object>(o: T): Partial<T> {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as Partial<T>;
}

// unknown keys out (id, createdAt…), undefined out so they do not override
function strip(o: object): Record<string, unknown> {
  const keys = Object.keys(fields);
  return Object.fromEntries(Object.entries(dropUndefined(o)).filter(([k]) => keys.includes(k) && k !== "models"));
}
