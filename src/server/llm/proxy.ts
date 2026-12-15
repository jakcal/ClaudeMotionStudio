// Model proxy at /llm (docs/LLM_PROXY.md). The agent CLI speaks the Anthropic Messages API with a per-run token;
// this forwards to the run's provider with the real key: Anthropic-compatible as is, OpenAI-compatible translated.
// Never logs keys, tokens or prompt text.
import { Hono, type Context } from "hono";
import type { Server } from "bun";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { env } from "../env";
import { clientIp, isLoopback } from "../auth";
import { getProvider, modelFor } from "./providers";
import { anthropicError, mapUpstreamError } from "./errors";
import { estimateTokens, fromOpenAIResponse, toOpenAIRequest } from "./openai";
import { openAIStreamToAnthropic } from "./openaiStream";
import { zeroUsage, type AnthropicErrorBody, type Provider, type SessionTally, type Usage } from "./types";

// headers must arrive within this; then the body streams with no total timeout
const HEADERS_TIMEOUT_STREAM_MS = 60_000;
// non-stream completions send headers only when done: give them longer
const HEADERS_TIMEOUT_FULL_MS = 600_000;

// ---- sessions (one per agent run, in memory) ----
type Session = { token: string; digest: Buffer; provider: Provider; tally: SessionTally };
const sessions = new Map<number, Session>();
const digest = (s: string) => createHash("sha256").update(s).digest();

export function openSession(runId: number, providerId: number): { token: string; baseUrl: string } {
  const provider = getProvider(providerId);
  if (!provider) throw new Error(`model provider ${providerId} not found`);
  const token = randomBytes(32).toString("hex");
  sessions.set(runId, {
    token,
    digest: digest(token),
    provider,
    tally: { runId, providerId, usage: zeroUsage(), requests: 0, errors: 0, costUsd: provider.prices ? 0 : null, models: [] },
  });
  return { token, baseUrl: `http://127.0.0.1:${env.port}/llm` };
}

const copyTally = (t: SessionTally): SessionTally => ({ ...t, usage: { ...t.usage }, models: [...t.models] });

export function sessionTally(runId: number): SessionTally | null {
  const s = sessions.get(runId);
  return s ? copyTally(s.tally) : null;
}

export function closeSession(runId: number): SessionTally | null {
  const s = sessions.get(runId);
  if (!s) return null;
  sessions.delete(runId);
  return copyTally(s.tally);
}

function sessionFor(token: string | undefined): Session | null {
  if (!token) return null;
  const d = digest(token);
  let found: Session | null = null;
  for (const s of sessions.values()) if (timingSafeEqual(d, s.digest)) found = s;
  return found;
}

// Env for the CLI: overlay + inherited keys to delete (so the machine's login or a stray key is never used)
export function agentEnv(session: { token: string; baseUrl: string }): { env: Record<string, string>; stripEnv: string[] } {
  return {
    env: {
      ANTHROPIC_BASE_URL: session.baseUrl,
      ANTHROPIC_AUTH_TOKEN: session.token,
      CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
      DISABLE_TELEMETRY: "1",
      DISABLE_ERROR_REPORTING: "1",
    },
    stripEnv: [
      "ANTHROPIC_API_KEY",
      "CLAUDE_CODE_OAUTH_TOKEN",
      "ANTHROPIC_MODEL",
      "ANTHROPIC_SMALL_FAST_MODEL",
      "ANTHROPIC_DEFAULT_OPUS_MODEL",
      "ANTHROPIC_DEFAULT_SONNET_MODEL",
      "ANTHROPIC_DEFAULT_HAIKU_MODEL",
      "ANTHROPIC_CUSTOM_HEADERS",
      "ANTHROPIC_BETAS",
      "CLAUDE_CODE_USE_BEDROCK",
      "CLAUDE_CODE_USE_VERTEX",
      "CLAUDE_CODE_USE_FOUNDRY",
      "ANTHROPIC_BEDROCK_BASE_URL",
      "ANTHROPIC_VERTEX_BASE_URL",
      "ANTHROPIC_VERTEX_PROJECT_ID",
      "AWS_BEARER_TOKEN_BEDROCK",
    ],
  };
}

// ---- tally ----
function normUsage(u: any): Usage {
  const n = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : 0);
  return {
    input_tokens: n(u?.input_tokens),
    output_tokens: n(u?.output_tokens),
    cache_read_input_tokens: n(u?.cache_read_input_tokens),
    cache_creation_input_tokens: n(u?.cache_creation_input_tokens),
  };
}

type Outcome = { model: string; status: number; usage: Usage | null; ms: number };

function record(s: Session, o: Outcome) {
  const t = s.tally;
  t.requests++;
  if (o.status >= 400 && o.status !== 499) t.errors++;
  if (!t.models.includes(o.model)) t.models.push(o.model);
  if (!o.usage) return;
  const u = o.usage;
  t.usage.input_tokens += u.input_tokens;
  t.usage.output_tokens += u.output_tokens;
  t.usage.cache_read_input_tokens += u.cache_read_input_tokens;
  t.usage.cache_creation_input_tokens += u.cache_creation_input_tokens;
  const p = s.provider.prices;
  if (p && t.costUsd !== null)
    t.costUsd +=
      (u.input_tokens * p.input + u.output_tokens * p.output + u.cache_read_input_tokens * p.cacheRead + u.cache_creation_input_tokens * p.cacheWrite) / 1e6;
}

function logLine(label: string, path: string, o: Outcome) {
  const u = o.usage;
  const tok = u ? ` in=${u.input_tokens} out=${u.output_tokens} cr=${u.cache_read_input_tokens} cw=${u.cache_creation_input_tokens}` : "";
  console.log(`llm ${label} ${path} ${o.model} ${o.status === 499 ? "aborted" : o.status} ${o.ms}ms${tok}`);
}

// ---- upstream ----
const errResponse = (e: { status: number; body: AnthropicErrorBody }, extra?: Record<string, string>) =>
  new Response(JSON.stringify(e.body), { status: e.status, headers: { "content-type": "application/json", ...extra } });

class ClientGone extends Error {}

// fetch with a headers timeout; the client's abort (or a run kill) cancels the upstream request, also mid-stream
async function upstream(url: string, init: { headers: Record<string, string>; body: string }, signal: AbortSignal, headersMs: number) {
  const ctl = new AbortController();
  let timedOut = false;
  const onAbort = () => ctl.abort();
  if (signal.aborted) throw new ClientGone();
  signal.addEventListener("abort", onAbort, { once: true });
  const timer = setTimeout(() => ((timedOut = true), ctl.abort()), headersMs);
  try {
    return await fetch(url, { method: "POST", headers: init.headers, body: init.body, signal: ctl.signal, redirect: "error" });
  } catch (e) {
    if (signal.aborted) throw new ClientGone();
    throw new Error(timedOut ? `no response from the provider within ${Math.round(headersMs / 1000)} s` : `provider unreachable: ${(e as Error).message}`);
  } finally {
    clearTimeout(timer);
  }
}

function baseHeaders(p: Provider): Record<string, string> {
  const h: Record<string, string> = {};
  for (const [k, v] of Object.entries(p.headers)) h[k.toLowerCase()] = v;
  h["content-type"] = "application/json";
  return h;
}

// Anthropic SSE we forward: read usage from message_start / message_delta without holding the bytes back
function usageTap(onUsage: (u: Usage, final: boolean) => void): TransformStream<Uint8Array, Uint8Array> {
  const dec = new TextDecoder();
  let buf = "";
  const usage = zeroUsage();
  const take = (u: any) => {
    if (!u || typeof u !== "object") return;
    for (const k of Object.keys(usage) as (keyof Usage)[]) if (typeof u[k] === "number") usage[k] = u[k];
  };
  const scan = (block: string) => {
    if (!block.includes('"message_')) return;
    const data = block
      .split("\n")
      .filter((l) => l.startsWith("data:"))
      .map((l) => l.slice(5).trimStart())
      .join("\n");
    try {
      const ev = JSON.parse(data);
      if (ev.type === "message_start") take(ev.message?.usage);
      else if (ev.type === "message_delta") take(ev.usage); // cumulative counts
      else return;
      onUsage({ ...usage }, false);
    } catch {}
  };
  return new TransformStream({
    transform(chunk, ctl) {
      ctl.enqueue(chunk);
      buf += dec.decode(chunk, { stream: true }).replace(/\r\n/g, "\n");
      let i: number;
      while ((i = buf.indexOf("\n\n")) >= 0) {
        scan(buf.slice(0, i));
        buf = buf.slice(i + 2);
      }
    },
    flush() {
      if (buf.trim()) scan(buf);
      onUsage({ ...usage }, true);
    },
  });
}

type CallOpts = {
  header: (k: string) => string | undefined;
  // client abort (or the test timeout)
  signal: AbortSignal;
  label: string;
  onDone?: (o: Outcome) => void;
};

// One Messages API call through provider p. Shared by the /llm routes and testProvider.
export async function handleMessages(p: Provider, path: "messages" | "count_tokens", body: any, o: CallOpts): Promise<Response> {
  const t0 = Date.now();
  const model = modelFor(p, String(body?.model ?? ""));
  let done = false;
  const finish = (status: number, usage: Usage | null) => {
    if (done) return;
    done = true;
    const out = { model, status, usage, ms: Date.now() - t0 };
    logLine(o.label, path, out);
    if (path === "messages") o.onDone?.(out);
  };
  const fail = (e: { status: number; body: AnthropicErrorBody }, extra?: Record<string, string>) => (finish(e.status, null), errResponse(e, extra));
  const stream = path === "messages" && body?.stream === true;

  try {
    if (p.kind === "openai" && path === "count_tokens") {
      finish(200, null);
      return Response.json({ input_tokens: estimateTokens(body) });
    }

    let res: Response;
    if (p.kind === "anthropic") {
      const out = { ...body, model };
      if (path === "messages" && p.maxOutputTokens && typeof out.max_tokens === "number" && out.max_tokens > p.maxOutputTokens) {
        out.max_tokens = p.maxOutputTokens;
        const th = out.thinking;
        if (th?.type === "enabled" && typeof th.budget_tokens === "number" && th.budget_tokens >= out.max_tokens)
          out.thinking = out.max_tokens > 1024 ? { ...th, budget_tokens: out.max_tokens - 1 } : undefined;
      }
      const h = baseHeaders(p);
      h["anthropic-version"] = o.header("anthropic-version") || "2023-06-01";
      const beta = o.header("anthropic-beta");
      if (p.passBeta && beta) h["anthropic-beta"] = beta;
      if (p.apiKey) {
        if (p.authHeader === "bearer") h.authorization = `Bearer ${p.apiKey}`;
        else h["x-api-key"] = p.apiKey;
      }
      const url = `${p.baseUrl}/v1/messages${path === "count_tokens" ? "/count_tokens" : ""}`;
      res = await upstream(url, { headers: h, body: JSON.stringify(out) }, o.signal, stream ? HEADERS_TIMEOUT_STREAM_MS : HEADERS_TIMEOUT_FULL_MS);
    } else {
      const req = toOpenAIRequest(body, { model, maxTokensField: p.maxTokensField, maxOutputTokens: p.maxOutputTokens, stream });
      const h = baseHeaders(p);
      if (p.apiKey) h.authorization = `Bearer ${p.apiKey}`;
      res = await upstream(`${p.baseUrl}/chat/completions`, { headers: h, body: JSON.stringify(req) }, o.signal, stream ? HEADERS_TIMEOUT_STREAM_MS : HEADERS_TIMEOUT_FULL_MS);
    }

    if (!res.ok) {
      const text = await res.text().catch(() => "");
      const ra = res.headers.get("retry-after");
      return fail(mapUpstreamError(res.status, text), ra ? { "retry-after": ra } : undefined);
    }

    if (p.kind === "anthropic") {
      const ct = res.headers.get("content-type") ?? "application/json";
      if (stream && res.body && ct.includes("text/event-stream")) {
        let last: Usage | null = null;
        const tap = usageTap((u, final) => ((last = u), final && finish(res.status, u)));
        // client gone mid-stream: keep what message_start / deltas reported
        o.signal.addEventListener("abort", () => finish(499, last), { once: true });
        return new Response(res.body.pipeThrough(tap), { status: res.status, headers: { "content-type": ct, "cache-control": "no-cache" } });
      }
      const text = await res.text();
      let usage: Usage | null = null;
      if (path === "messages") {
        try {
          usage = normUsage(JSON.parse(text).usage);
        } catch {}
      }
      finish(res.status, usage);
      return new Response(text, { status: res.status, headers: { "content-type": ct } });
    }

    // openai kind
    if (stream) {
      if (!res.body) return fail(anthropicError(502, "provider sent an empty stream"));
      o.signal.addEventListener("abort", () => finish(499, null), { once: true });
      const out = openAIStreamToAnthropic(res.body, { model, onDone: (u) => finish(200, normUsage(u)) });
      return new Response(out, { status: 200, headers: { "content-type": "text/event-stream", "cache-control": "no-cache" } });
    }
    const text = await res.text();
    let json: any;
    try {
      json = JSON.parse(text);
    } catch {
      return fail(anthropicError(502, "provider sent a response that is not JSON"));
    }
    // some gateways (OpenRouter) report errors with a 200
    if (json?.error && !json?.choices) {
      const code = Number(json.error?.code);
      return fail(mapUpstreamError(code >= 400 && code <= 599 ? code : 502, text));
    }
    const msg = fromOpenAIResponse(json, model);
    finish(200, normUsage(msg?.usage));
    return Response.json(msg);
  } catch (e) {
    if (e instanceof ClientGone || o.signal.aborted) {
      finish(499, null);
      return new Response(null, { status: 499 });
    }
    // network failure / timeout: overloaded, so the CLI retries
    return fail(anthropicError(529, (e as Error).message));
  }
}

// ---- routes ----
type Vars = { session: Session };
export const proxy = new Hono<{ Variables: Vars }>();

const deny = (c: Context, message: string) => c.json(anthropicError(401, message).body, 401);

proxy.use("*", async (c, next) => {
  const server = c.env as Server<unknown> | undefined;
  // Bun.serve idleTimeout (60 s) would cut slow non-stream completions
  if (typeof server?.timeout === "function") server.timeout(c.req.raw, 0);
  const socketIp = server?.requestIP?.(c.req.raw)?.address ?? "";
  if (!isLoopback(clientIp(socketIp, (k) => c.req.header(k)))) return deny(c, "The model proxy only answers on this machine.");
  const bearer = c.req.header("authorization")?.match(/^Bearer\s+(.+)$/i)?.[1]?.trim();
  const s = sessionFor(bearer) ?? sessionFor(c.req.header("x-api-key")?.trim());
  if (!s) return deny(c, "Invalid or expired run token.");
  c.set("session", s);
  await next();
});

async function messages(c: Context<{ Variables: Vars }>, path: "messages" | "count_tokens") {
  const s = c.get("session");
  let body: any;
  try {
    body = await c.req.json();
  } catch {
    return c.json(anthropicError(400, "Request body is not JSON.").body, 400);
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) return c.json(anthropicError(400, "Request body must be an object.").body, 400);
  return handleMessages(s.provider, path, body, {
    header: (k) => c.req.header(k),
    signal: c.req.raw.signal,
    label: `run=${s.tally.runId}`,
    onDone: (o) => record(s, o),
  });
}

proxy.post("/v1/messages", (c) => messages(c, "messages"));
proxy.post("/v1/messages/count_tokens", (c) => messages(c, "count_tokens"));

proxy.get("/v1/models", (c) => {
  const p = c.get("session").provider;
  const ids = [...new Set([p.models.opus, p.models.sonnet, p.models.haiku].filter(Boolean))];
  const created = new Date(p.createdAt).toISOString();
  return c.json({
    data: ids.map((id) => ({ type: "model", id, display_name: id, created_at: created })),
    has_more: false,
    first_id: ids[0] ?? null,
    last_id: ids.at(-1) ?? null,
  });
});

proxy.all("*", (c) => c.json(anthropicError(404, "Not found.").body, 404));

// ---- provider test (Settings): same code path as runs, no session ----
export async function testProvider(p: Provider): Promise<{ ok: boolean; latencyMs: number; text: string | null; toolCall: boolean; model: string; error: string | null }> {
  const t0 = Date.now();
  const model = modelFor(p, "claude-sonnet");
  const body = {
    model: "claude-sonnet",
    max_tokens: 200,
    messages: [{ role: "user", content: "What is the weather in Paris right now? Use the tool." }],
    tools: [
      {
        name: "get_weather",
        description: "Current weather for a city.",
        input_schema: { type: "object", properties: { city: { type: "string" } }, required: ["city"] },
      },
    ],
    tool_choice: { type: "any" },
  };
  const signal = AbortSignal.timeout(30_000);
  try {
    const res = await handleMessages(p, "messages", body, { header: () => undefined, signal, label: "test", onDone: () => {} });
    const latencyMs = Date.now() - t0;
    if (res.status === 499) return { ok: false, latencyMs, text: null, toolCall: false, model, error: "No answer within 30 s." };
    const json: any = await res.json().catch(() => null);
    if (!res.ok) return { ok: false, latencyMs, text: null, toolCall: false, model, error: `${res.status}: ${json?.error?.message ?? "error"}` };
    const content: any[] = Array.isArray(json?.content) ? json.content : [];
    const text = content.filter((b) => b?.type === "text").map((b) => b.text).join("").trim() || null;
    const toolCall = content.some((b) => b?.type === "tool_use" && b.name === "get_weather");
    return {
      ok: toolCall,
      latencyMs,
      text,
      toolCall,
      model,
      error: toolCall ? null : "The model answered but did not call the tool: agent runs need tool calls.",
    };
  } catch (e) {
    return { ok: false, latencyMs: Date.now() - t0, text: null, toolCall: false, model, error: (e as Error).message };
  }
}
