import { describe, expect, test } from "bun:test";
import { anthropicError, errorTypeForStatus, mapUpstreamError } from "./errors";

describe("errorTypeForStatus", () => {
  test.each([
    [429, "rate_limit_error"],
    [529, "overloaded_error"],
    [503, "overloaded_error"],
    [401, "authentication_error"],
    [403, "permission_error"],
    [404, "not_found_error"],
    [413, "request_too_large"],
    [400, "invalid_request_error"],
    [422, "invalid_request_error"],
    [500, "api_error"],
    [502, "api_error"],
    [418, "invalid_request_error"],
  ])("%d -> %s", (status, type) => {
    expect(errorTypeForStatus(status)).toBe(type as any);
  });
});

describe("anthropicError", () => {
  test("shape", () => {
    expect(anthropicError(401, "bad token")).toEqual({ status: 401, body: { type: "error", error: { type: "authentication_error", message: "bad token" } } });
  });
});

describe("mapUpstreamError", () => {
  test("OpenAI body", () => {
    const r = mapUpstreamError(429, JSON.stringify({ error: { message: "Rate limit reached", type: "requests", code: "rate_limit_exceeded" } }));
    expect(r.status).toBe(429);
    expect(r.body.error.type).toBe("rate_limit_error");
    expect(r.body.error.message).toBe("Rate limit reached (rate_limit_exceeded)");
  });

  test("Anthropic body keeps its type", () => {
    const r = mapUpstreamError(529, JSON.stringify({ type: "error", error: { type: "overloaded_error", message: "Overloaded" } }));
    expect(r).toEqual({ status: 529, body: { type: "error", error: { type: "overloaded_error", message: "Overloaded" } } });
  });

  test("OpenRouter metadata.raw when message missing", () => {
    const r = mapUpstreamError(502, JSON.stringify({ error: { code: 502, metadata: { raw: "provider down" } } }));
    expect(r.body.error.type).toBe("api_error");
    expect(r.body.error.message).toContain("provider down");
  });

  test("FastAPI detail and error string", () => {
    expect(mapUpstreamError(404, JSON.stringify({ detail: "Model not found" })).body.error.message).toBe("Model not found");
    expect(mapUpstreamError(400, JSON.stringify({ error: "bad things" })).body.error.message).toBe("bad things");
  });

  test("context overflow worded for the CLI", () => {
    const r = mapUpstreamError(400, JSON.stringify({ error: { message: "This model's maximum context length is 128000 tokens.", code: "context_length_exceeded" } }));
    expect(r.body.error.type).toBe("invalid_request_error");
    expect(r.body.error.message.startsWith("prompt is too long: ")).toBe(true);
  });

  test("HTML stripped and truncated", () => {
    const html = `<html><head><title>502 Bad Gateway</title><style>x{}</style></head><body><h1>Bad Gateway</h1>${"<p>lorem ipsum</p>".repeat(100)}</body></html>`;
    const r = mapUpstreamError(502, html);
    expect(r.body.error.message.startsWith("502 Bad Gateway: Bad Gateway lorem")).toBe(true);
    expect(r.body.error.message.length).toBeLessThanOrEqual(500);
    expect(r.body.error.message).not.toContain("<");
  });

  test("plain text, empty, odd status", () => {
    expect(mapUpstreamError(500, "  boom \n").body.error.message).toBe("boom");
    expect(mapUpstreamError(503, "").body.error.message).toBe("Upstream error 503");
    expect(mapUpstreamError(200, "weird").status).toBe(502);
  });
});
