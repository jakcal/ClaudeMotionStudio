// Model proxy against mock upstreams (no network). Temp DB: never data/studio.db.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const dir = mkdtempSync(join(tmpdir(), "llm-proxy-test-"));
process.env.DB_PATH = join(dir, "test.db");

const { migrate } = await import("drizzle-orm/bun-sqlite/migrator");
const { db } = await import("../db/client");
const { env } = await import("../env");
migrate(db, { migrationsFolder: resolve(env.root, "drizzle") });
const { Hono } = await import("hono");
const P = await import("./providers");
const X = await import("./proxy");
const { llmRoutes } = await import("./routes");
const { getSettings, updateSettings } = await import("../settings");

type Seen = { path: string; headers: Record<string, string>; body: any };
const seen: Seen[] = [];
const last = () => seen[seen.length - 1]!;

const sse = (events: [string | null, any][]) =>
  events.map(([ev, data]) => `${ev ? `event: ${ev}\n` : ""}data: ${typeof data === "string" ? data : JSON.stringify(data)}\n\n`).join("");

const upstream = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  async fetch(req) {
    const url = new URL(req.url);
    const body = await req.json().catch(() => null);
    seen.push({ path: url.pathname, headers: Object.fromEntries(req.headers), body });
    const model = String(body?.model ?? "");
    if (model.includes("ratelimited"))
      return new Response(JSON.stringify({ error: { message: "slow down", type: "rate_limit", code: "rate_limit_exceeded" } }), {
        status: 429,
        headers: { "content-type": "application/json", "retry-after": "7" },
      });

    if (url.pathname === "/anth/v1/messages/count_tokens") return Response.json({ input_tokens: 42 });
    if (url.pathname === "/anth/v1/messages") {
      if (body.stream) {
        const text = sse([
          ["message_start", { type: "message_start", message: { id: "m1", type: "message", role: "assistant", model, content: [], usage: { input_tokens: 100, output_tokens: 1, cache_read_input_tokens: 50, cache_creation_input_tokens: 10 } } }],
          ["content_block_start", { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } }],
          ["content_block_delta", { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "Hi" } }],
          ["content_block_stop", { type: "content_block_stop", index: 0 }],
          ["message_delta", { type: "message_delta", delta: { stop_reason: "end_turn" }, usage: { output_tokens: 25 } }],
          ["message_stop", { type: "message_stop" }],
        ]);
        // split mid-event to exercise the SSE parser
        const enc = new TextEncoder();
        const half = Math.floor(text.length / 2);
        return new Response(
          new ReadableStream({
            start(c) {
              c.enqueue(enc.encode(text.slice(0, half)));
              c.enqueue(enc.encode(text.slice(half)));
              c.close();
            },
          }),
          { headers: { "content-type": "text/event-stream" } },
        );
      }
      return Response.json({
        id: "m1",
        type: "message",
        role: "assistant",
        model,
        content: [{ type: "text", text: "Hello" }],
        stop_reason: "end_turn",
        stop_sequence: null,
        usage: { input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
      });
    }

    if (url.pathname === "/oai/v1/chat/completions") {
      const tools = Array.isArray(body.tools) && body.tools.length > 0;
      if (body.stream) {
        const chunks: any[] = tools
          ? [
              { choices: [{ index: 0, delta: { role: "assistant", tool_calls: [{ index: 0, id: "call_1", type: "function", function: { name: "get_weather", arguments: "" } }] } }] },
              { choices: [{ index: 0, delta: { tool_calls: [{ index: 0, function: { arguments: '{"city":"Par' } }] } }] },
              { choices: [{ index: 0, delta: { tool_calls: [{ index: 0, function: { arguments: 'is"}' } }] } }] },
              { choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }] },
            ]
          : [
              { choices: [{ index: 0, delta: { role: "assistant", content: "Bon" } }] },
              { choices: [{ index: 0, delta: { content: "jour" } }] },
              { choices: [{ index: 0, delta: {}, finish_reason: "stop" }] },
            ];
        chunks.push({ choices: [], usage: { prompt_tokens: 30, completion_tokens: 7 } });
        return new Response(sse([...chunks.map((c) => [null, c] as [null, any]), [null, "[DONE]"]]), { headers: { "content-type": "text/event-stream" } });
      }
      const message = tools
        ? { role: "assistant", content: null, tool_calls: [{ id: "call_1", type: "function", function: { name: "get_weather", arguments: '{"city":"Paris"}' } }] }
        : { role: "assistant", content: "Bonjour" };
      return Response.json({
        id: "c1",
        object: "chat.completion",
        model,
        choices: [{ index: 0, message, finish_reason: tools ? "tool_calls" : "stop" }],
        usage: { prompt_tokens: 20, completion_tokens: 3 },
      });
    }
    return new Response("nope", { status: 404 });
  },
});

const app = new Hono();
app.route("/llm", X.proxy);
app.route("/api/llm", llmRoutes);
const server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: app.fetch });
const base = `http://127.0.0.1:${server.port}`;
const up = `http://127.0.0.1:${upstream.port}`;

let anth: Awaited<ReturnType<typeof P.createProvider>>;
let oai: Awaited<ReturnType<typeof P.createProvider>>;

beforeAll(() => {
  anth = P.createProvider({
    name: "Mock Anthropic",
    kind: "anthropic",
    baseUrl: `${up}/anth/`,
    apiKey: "sk-ant-secret-1234",
    models: { opus: "big-model", sonnet: "mid-model", haiku: "" },
    passBeta: false,
    maxOutputTokens: 1000,
    headers: { "X-Extra": "yes" },
    prices: { input: 3, output: 15, cacheRead: 0.3, cacheWrite: 3.75 },
  });
  oai = P.createProvider({
    name: "Mock OpenAI",
    kind: "openai",
    baseUrl: `${up}/oai/v1`,
    apiKey: "sk-oai-secret-5678",
    models: { opus: "", sonnet: "gpt-mid", haiku: "gpt-small" },
  });
});

afterAll(() => {
  server.stop(true);
  upstream.stop(true);
  rmSync(dir, { recursive: true, force: true });
});

function call(path: string, token: string | null, body?: any, headers: Record<string, string> = {}) {
  return fetch(`${base}/llm${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

const msg = (o: any = {}) => ({ model: "claude-sonnet-4-5", max_tokens: 64000, messages: [{ role: "user", content: "hi" }], ...o });
const weatherTool = { name: "get_weather", description: "w", input_schema: { type: "object", properties: { city: { type: "string" } } } };

describe("providers", () => {
  test("validation and defaults", () => {
    expect(anth.baseUrl).toBe(`${up}/anth`);
    expect(() => P.createProvider({ name: "x", kind: "openai", baseUrl: "ftp://a" })).toThrow();
    expect(() => P.createProvider({ name: "", kind: "anthropic", baseUrl: "https://a.b" })).toThrow();
    // openai needs a model to map to
    expect(() => P.createProvider({ name: "x", kind: "openai", baseUrl: "https://a.b/v1" })).toThrow();
  });

  test("modelFor maps families with fallbacks", () => {
    expect(P.modelFor(anth, "claude-opus-4-1")).toBe("big-model");
    expect(P.modelFor(anth, "claude-haiku-4-5")).toBe("mid-model");
    expect(P.modelFor(anth, "whatever")).toBe("mid-model");
    expect(P.modelFor(oai, "claude-opus-4-1")).toBe("gpt-mid");
    expect(P.modelFor(oai, "claude-3-5-haiku")).toBe("gpt-small");
  });

  test("toPublic hides the key; update keeps it unless cleared", () => {
    const pub = P.toPublic(anth) as any;
    expect(pub.apiKey).toBeUndefined();
    expect(pub.keyHint).toBe("sk-…1234");
    const p = P.createProvider({ name: "tmp", kind: "anthropic", baseUrl: "https://x.y", apiKey: "secret-key-abcdef" });
    expect(P.updateProvider(p.id, { name: "tmp2", apiKey: "" }).apiKey).toBe("secret-key-abcdef");
    expect(P.updateProvider(p.id, { models: { opus: "o" } }).models).toEqual({ opus: "o", sonnet: "", haiku: "" });
    expect(P.updateProvider(p.id, { clearKey: true }).apiKey).toBe("");
    P.deleteProvider(p.id);
    expect(P.getProvider(p.id)).toBeNull();
  });
});

describe("auth", () => {
  test("no token, wrong token, closed session -> 401 Anthropic error", async () => {
    let r = await call("/v1/messages", null, msg());
    expect(r.status).toBe(401);
    expect((await r.json()).type).toBe("error");
    r = await call("/v1/messages", "f".repeat(64), msg());
    expect(r.status).toBe(401);
    const s = X.openSession(900, anth.id);
    r = await call("/v1/messages", s.token, msg());
    expect(r.status).toBe(200);
    X.closeSession(900);
    r = await call("/v1/messages", s.token, msg());
    expect(r.status).toBe(401);
    expect(X.sessionTally(900)).toBeNull();
  });

  test("proxied request (forwarding header) refused", async () => {
    const s = X.openSession(901, anth.id);
    const r = await call("/v1/messages", s.token, msg(), { "x-forwarded-for": "1.2.3.4" });
    expect(r.status).toBe(401);
    X.closeSession(901);
  });

  test("x-api-key header accepted", async () => {
    const s = X.openSession(902, anth.id);
    const r = await call("/v1/messages", null, msg(), { "x-api-key": s.token });
    expect(r.status).toBe(200);
    X.closeSession(902);
  });
});

describe("anthropic kind", () => {
  test("non-stream: model rewritten, max_tokens capped, headers, tally", async () => {
    const s = X.openSession(1, anth.id);
    const r = await call("/v1/messages", s.token, msg(), { "anthropic-beta": "some-beta", "anthropic-version": "2023-06-01", "x-api-key": "client-junk" });
    expect(r.status).toBe(200);
    const j = await r.json();
    expect(j.content[0].text).toBe("Hello");
    const u = last();
    expect(u.path).toBe("/anth/v1/messages");
    expect(u.body.model).toBe("mid-model");
    expect(u.body.max_tokens).toBe(1000);
    expect(u.headers["x-api-key"]).toBe("sk-ant-secret-1234");
    expect(u.headers["authorization"]).toBeUndefined();
    expect(u.headers["anthropic-beta"]).toBeUndefined(); // passBeta false
    expect(u.headers["anthropic-version"]).toBe("2023-06-01");
    expect(u.headers["x-extra"]).toBe("yes");
    const t = X.sessionTally(1)!;
    expect(t.requests).toBe(1);
    expect(t.usage.input_tokens).toBe(10);
    expect(t.usage.output_tokens).toBe(5);
    expect(t.costUsd).toBeCloseTo((10 * 3 + 5 * 15) / 1e6, 12);
    expect(t.models).toEqual(["mid-model"]);
    X.closeSession(1);
  });

  test("stream passthrough + usage from message_start/message_delta", async () => {
    const s = X.openSession(2, anth.id);
    const r = await call("/v1/messages", s.token, msg({ model: "claude-opus-4-1", stream: true }));
    expect(r.status).toBe(200);
    expect(r.headers.get("content-type")).toContain("text/event-stream");
    const text = await r.text();
    expect(text).toContain("event: message_stop");
    expect(text).toContain('"text":"Hi"');
    expect(last().body.model).toBe("big-model");
    const t = X.closeSession(2)!;
    expect(t.usage).toEqual({ input_tokens: 100, output_tokens: 25, cache_read_input_tokens: 50, cache_creation_input_tokens: 10 });
    expect(t.models).toEqual(["big-model"]);
  });

  test("count_tokens forwarded, not tallied as a request", async () => {
    const s = X.openSession(3, anth.id);
    const r = await call("/v1/messages/count_tokens", s.token, { model: "claude-sonnet-4-5", messages: [{ role: "user", content: "hi" }] });
    expect(await r.json()).toEqual({ input_tokens: 42 });
    expect(last().path).toBe("/anth/v1/messages/count_tokens");
    expect(X.closeSession(3)!.requests).toBe(0);
  });

  test("429 mapped, retry-after kept, error tallied", async () => {
    const p = P.createProvider({ name: "rl", kind: "anthropic", baseUrl: `${up}/anth`, models: { opus: "", sonnet: "ratelimited", haiku: "" } });
    const s = X.openSession(4, p.id);
    const r = await call("/v1/messages", s.token, msg());
    expect(r.status).toBe(429);
    expect(r.headers.get("retry-after")).toBe("7");
    const j = await r.json();
    expect(j.type).toBe("error");
    expect(j.error.type).toBe("rate_limit_error");
    expect(X.closeSession(4)!.errors).toBe(1);
    P.deleteProvider(p.id);
  });

  test("GET /v1/models lists mapped ids", async () => {
    const s = X.openSession(5, anth.id);
    const j = await (await call("/v1/models", s.token)).json();
    expect(j.data.map((m: any) => m.id)).toEqual(["big-model", "mid-model"]);
    X.closeSession(5);
  });
});

describe("openai kind", () => {
  test("non-stream text: translated both ways, bearer key", async () => {
    const s = X.openSession(10, oai.id);
    const r = await call("/v1/messages", s.token, msg({ system: "be brief" }));
    expect(r.status).toBe(200);
    const j = await r.json();
    expect(j.type).toBe("message");
    expect(j.content[0]).toEqual({ type: "text", text: "Bonjour" });
    const u = last();
    expect(u.path).toBe("/oai/v1/chat/completions");
    expect(u.body.model).toBe("gpt-mid");
    expect(u.body.messages[0].role).toBe("system");
    expect(u.headers["authorization"]).toBe("Bearer sk-oai-secret-5678");
    const t = X.closeSession(10)!;
    expect(t.usage.input_tokens).toBe(20);
    expect(t.usage.output_tokens).toBe(3);
    expect(t.costUsd).toBeNull();
  });

  test("non-stream tool call", async () => {
    const s = X.openSession(11, oai.id);
    const j = await (await call("/v1/messages", s.token, msg({ tools: [weatherTool], tool_choice: { type: "any" } }))).json();
    expect(j.stop_reason).toBe("tool_use");
    expect(j.content.find((b: any) => b.type === "tool_use")).toMatchObject({ name: "get_weather", input: { city: "Paris" } });
    X.closeSession(11);
  });

  test("stream text -> Anthropic SSE, usage tallied", async () => {
    const s = X.openSession(12, oai.id);
    const r = await call("/v1/messages", s.token, msg({ stream: true }));
    expect(r.headers.get("content-type")).toContain("text/event-stream");
    const text = await r.text();
    expect(text).toContain("message_start");
    expect(text).toContain("Bon");
    expect(text).toContain("message_stop");
    expect(last().body.stream).toBe(true);
    const t = X.closeSession(12)!;
    expect(t.requests).toBe(1);
    expect(t.usage.input_tokens).toBe(30);
    expect(t.usage.output_tokens).toBe(7);
  });

  test("stream tool call", async () => {
    const s = X.openSession(13, oai.id);
    const text = await (await call("/v1/messages", s.token, msg({ stream: true, tools: [weatherTool] }))).text();
    expect(text).toContain('"type":"tool_use"');
    expect(text).toContain("get_weather");
    expect(text).toContain("input_json_delta");
    X.closeSession(13);
  });

  test("count_tokens estimated locally", async () => {
    const s = X.openSession(14, oai.id);
    const n = seen.length;
    const j = await (await call("/v1/messages/count_tokens", s.token, { model: "claude-sonnet-4-5", messages: [{ role: "user", content: "hello world ".repeat(40) }] })).json();
    expect(j.input_tokens).toBeGreaterThan(0);
    expect(seen.length).toBe(n);
    X.closeSession(14);
  });

  test("429 mapped", async () => {
    const p = P.createProvider({ name: "rl", kind: "openai", baseUrl: `${up}/oai/v1`, models: { opus: "", sonnet: "ratelimited", haiku: "" } });
    const s = X.openSession(15, p.id);
    const r = await call("/v1/messages", s.token, msg());
    expect(r.status).toBe(429);
    expect((await r.json()).error.type).toBe("rate_limit_error");
    X.closeSession(15);
    P.deleteProvider(p.id);
  });

  test("unreachable provider -> 529 overloaded", async () => {
    const p = P.createProvider({ name: "dead", kind: "openai", baseUrl: "http://127.0.0.1:1/v1", models: { opus: "", sonnet: "m", haiku: "" } });
    const s = X.openSession(16, p.id);
    const r = await call("/v1/messages", s.token, msg());
    expect(r.status).toBe(529);
    expect((await r.json()).error.type).toBe("overloaded_error");
    X.closeSession(16);
    P.deleteProvider(p.id);
  });
});

describe("testProvider + agentEnv", () => {
  test("testProvider sees the tool call on both kinds", async () => {
    const a = await X.testProvider(oai);
    expect(a).toMatchObject({ ok: true, toolCall: true, model: "gpt-mid", error: null });
    const b = await X.testProvider(anth);
    // the mock Anthropic answers text only
    expect(b.ok).toBe(false);
    expect(b.toolCall).toBe(false);
    expect(b.text).toBe("Hello");
  });

  test("agentEnv overlay + strip list", () => {
    const s = X.openSession(20, oai.id);
    expect(s.token).toMatch(/^[0-9a-f]{64}$/);
    expect(s.baseUrl).toBe(`http://127.0.0.1:${env.port}/llm`);
    const e = X.agentEnv(s);
    expect(e.env.ANTHROPIC_BASE_URL).toBe(s.baseUrl);
    expect(e.env.ANTHROPIC_AUTH_TOKEN).toBe(s.token);
    expect(e.stripEnv).toContain("ANTHROPIC_API_KEY");
    expect(e.stripEnv).toContain("CLAUDE_CODE_OAUTH_TOKEN");
    expect(JSON.stringify(e)).not.toContain("secret");
    X.closeSession(20);
  });
});

describe("routes", () => {
  test("CRUD never returns the key; deleting the active provider resets it", async () => {
    const api = (path: string, method = "GET", body?: any) =>
      fetch(`${base}/api/llm${path}`, { method, headers: { "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    let r = await api("/providers", "POST", { name: "R", kind: "anthropic", baseUrl: "https://example.com/", apiKey: "very-secret-key-9999" });
    expect(r.status).toBe(200);
    const created = await r.json();
    expect(JSON.stringify(created)).not.toContain("very-secret");
    expect(created.hasKey).toBe(true);
    r = await api("/providers", "POST", { name: "R", kind: "openai", baseUrl: "nope" });
    expect(r.status).toBe(400);
    expect(typeof (await r.json()).error).toBe("string");
    r = await api(`/providers/${created.id}`, "PUT", { name: "R2" });
    expect((await r.json()).name).toBe("R2");
    const list = await (await api("/providers")).json();
    expect(JSON.stringify(list)).not.toContain("very-secret");
    expect(list.presets.length).toBeGreaterThan(5);
    updateSettings({ agent_provider: created.id });
    r = await api(`/providers/${created.id}`, "DELETE");
    expect(await r.json()).toEqual({ ok: true });
    expect(getSettings().agent_provider).toBe(0);
    expect((await api(`/providers/${created.id}`, "DELETE")).status).toBe(404);
  });
});
