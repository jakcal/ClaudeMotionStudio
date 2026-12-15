// Upstream errors (any format) -> Anthropic error bodies. The status is kept so the CLI's retry logic works
// (429 / 529 / 5xx retried, 4xx not). See docs/LLM_PROXY.md.
import type { AnthropicErrorBody, AnthropicErrorType } from "./types";

const MAX_MESSAGE = 500;

const KNOWN_TYPES = new Set<AnthropicErrorType>([
  "invalid_request_error",
  "authentication_error",
  "permission_error",
  "not_found_error",
  "request_too_large",
  "rate_limit_error",
  "api_error",
  "overloaded_error",
]);

export function errorTypeForStatus(status: number): AnthropicErrorType {
  if (status === 429) return "rate_limit_error";
  if (status === 529 || status === 503) return "overloaded_error";
  if (status === 401) return "authentication_error";
  if (status === 403) return "permission_error";
  if (status === 404) return "not_found_error";
  if (status === 413) return "request_too_large";
  if (status === 400 || status === 422) return "invalid_request_error";
  if (status >= 500) return "api_error";
  if (status >= 400) return "invalid_request_error";
  return "api_error";
}

export function anthropicError(status: number, message: string): { status: number; body: AnthropicErrorBody } {
  return { status, body: { type: "error", error: { type: errorTypeForStatus(status), message: clip(message) } } };
}

// Context overflow, worded so the CLI recognises it ("prompt is too long") and compacts instead of failing.
const CONTEXT_RE = /context[_ ]length|context window|maximum context|too many tokens|prompt is too long|reduce the length|input is too long|exceeds? the (?:model'?s? )?(?:maximum|max)/i;

export function mapUpstreamError(status: number, bodyText: string): { status: number; body: AnthropicErrorBody } {
  const st = status >= 400 && status <= 599 ? status : 502;
  const text = (bodyText ?? "").trim();
  let message = "";
  let type: AnthropicErrorType | null = null;
  let code = "";

  const json = tryJson(text);
  if (json && typeof json === "object") {
    const root = Array.isArray(json) ? json[0] : json;
    const err = root?.error;
    if (root?.type === "error" && err && typeof err === "object") {
      // Anthropic body: keep its type when known
      message = str(err.message);
      if (KNOWN_TYPES.has(err.type)) type = err.type;
    } else if (err && typeof err === "object") {
      // OpenAI {error:{message,type,code}}; OpenRouter adds metadata.raw
      message = str(err.message) || str(err.metadata?.raw) || str(err.type);
      code = str(err.code) || str(err.type);
    } else if (typeof err === "string") {
      message = err;
    } else {
      // FastAPI / vLLM {detail}, others {message}
      message = str(root?.message) || str(root?.detail) || (Array.isArray(root?.detail) ? JSON.stringify(root.detail) : "");
      code = str(root?.code) || str(root?.type);
    }
    if (!message) message = JSON.stringify(json);
  } else if (text) {
    message = stripHtml(text);
  }

  if (!message) message = `Upstream error ${st}`;
  if (code && !message.includes(code)) message = `${message} (${code})`;
  if ((st === 400 || st === 413 || st === 422) && (code === "context_length_exceeded" || CONTEXT_RE.test(message)) && !/prompt is too long/i.test(message)) {
    message = `prompt is too long: ${message}`;
  }
  const out = anthropicError(st, message);
  if (type) out.body.error.type = type;
  return out;
}

function tryJson(s: string): any {
  if (!s || (s[0] !== "{" && s[0] !== "[")) return null;
  try {
    return JSON.parse(s);
  } catch {
    return null;
  }
}

function str(v: unknown): string {
  if (typeof v === "string") return v.trim();
  if (typeof v === "number") return String(v);
  return "";
}

function stripHtml(s: string): string {
  if (!/<[a-z!/][^>]*>/i.test(s)) return s.replace(/\s+/g, " ").trim();
  const title = s.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1];
  const body = s
    .replace(/<(script|style|head)[^>]*>[\s\S]*?<\/\1>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/\s+/g, " ")
    .trim();
  const t = title?.replace(/\s+/g, " ").trim();
  return t && !body.startsWith(t) ? `${t}: ${body}` : body || t || "";
}

function clip(s: string): string {
  return s.length > MAX_MESSAGE ? s.slice(0, MAX_MESSAGE - 1) + "…" : s;
}
