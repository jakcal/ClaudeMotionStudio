// Anthropic Messages API <-> OpenAI Chat Completions (non-streaming parts). Pure, no DB. See docs/LLM_PROXY.md.
import type { Usage } from "./types";

type ToOpts = { model: string; maxTokensField: "max_tokens" | "max_completion_tokens"; maxOutputTokens: number | null; stream: boolean };

type Part = { type: "text"; text: string } | { type: "image_url"; image_url: { url: string } };
type OAMessage =
  | { role: "system"; content: string }
  | { role: "user"; content: Part[] }
  | { role: "assistant"; content: string | null; tool_calls?: OAToolCall[] }
  | { role: "tool"; tool_call_id: string; content: string };
type OAToolCall = { id: string; type: "function"; function: { name: string; arguments: string } };

export const randomId = (prefix: string) => prefix + crypto.randomUUID().replace(/-/g, "").slice(0, 24);

// ---------- request ----------

export function toOpenAIRequest(body: any, opts: ToOpts): any {
  const out: OAMessage[] = [];

  const system = systemText(body?.system);
  if (system) out.push({ role: "system", content: system });

  // ids of the last assistant's tool calls still waiting for a result
  let open = new Set<string>();

  const push = (m: OAMessage) => {
    const last = out[out.length - 1];
    if (last && last.role === "user" && m.role === "user") {
      last.content.push(...m.content);
      return;
    }
    if (last && last.role === "assistant" && m.role === "assistant") {
      last.content = joinText([last.content, m.content]);
      if (m.tool_calls?.length) last.tool_calls = [...(last.tool_calls ?? []), ...m.tool_calls];
      return;
    }
    out.push(m);
  };

  for (const msg of Array.isArray(body?.messages) ? body.messages : []) {
    const role = msg?.role === "assistant" ? "assistant" : "user";
    const blocks: any[] = typeof msg?.content === "string" ? [{ type: "text", text: msg.content }] : Array.isArray(msg?.content) ? msg.content : [];

    if (role === "assistant") {
      const texts: string[] = [];
      const calls: OAToolCall[] = [];
      for (const b of blocks) {
        if (b?.type === "text" && typeof b.text === "string" && b.text) texts.push(b.text);
        else if (b?.type === "tool_use") {
          calls.push({
            id: String(b.id ?? randomId("toolu_")),
            type: "function",
            function: { name: String(b.name ?? ""), arguments: JSON.stringify(b.input ?? {}) },
          });
        }
        // thinking, redacted_thinking, server_tool_use, *_tool_result: not representable
      }
      if (!texts.length && !calls.length) continue;
      const m: OAMessage = { role: "assistant", content: texts.length ? texts.join("\n\n") : null };
      if (calls.length) m.tool_calls = calls;
      push(m);
      // consecutive assistant turns merge: their calls all stay open
      const last = out[out.length - 1] as Extract<OAMessage, { role: "assistant" }>;
      open = new Set((last.tool_calls ?? []).map((c) => c.id));
      continue;
    }

    // user: tool results first (they must follow the assistant's tool_calls), then the rest in order
    const tools: OAMessage[] = [];
    const parts: Part[] = [];
    for (const b of blocks) {
      if (b?.type === "tool_result") {
        const id = String(b.tool_use_id ?? "");
        const { text, images } = toolResultContent(b);
        if (open.has(id)) {
          open.delete(id);
          tools.push({ role: "tool", tool_call_id: id, content: images.length ? `${text}\n[${images.length} image(s) attached in the next message]` : text });
          if (images.length) parts.push({ type: "text", text: `Image(s) returned by tool call ${id}:` }, ...images);
        } else {
          // orphan result (its tool call was compacted away): plain text so the server does not reject it
          parts.push({ type: "text", text: `[Result of tool call ${id}]\n${text}` }, ...images);
        }
      } else {
        parts.push(...userBlock(b));
      }
    }
    for (const t of tools) out.push(t);
    if (parts.length) push({ role: "user", content: parts });
    open = new Set();
  }

  const messages = fillMissingToolResults(out).map(finalizeMessage);

  const req: any = { model: opts.model, messages };

  let maxTokens = typeof body?.max_tokens === "number" ? body.max_tokens : null;
  if (opts.maxOutputTokens != null && opts.maxOutputTokens > 0) maxTokens = maxTokens == null ? opts.maxOutputTokens : Math.min(maxTokens, opts.maxOutputTokens);
  if (maxTokens != null) req[opts.maxTokensField] = maxTokens;

  if (typeof body?.temperature === "number") req.temperature = body.temperature;
  if (typeof body?.top_p === "number") req.top_p = body.top_p;
  // top_k: not in the OpenAI API (OpenAI rejects it), dropped
  if (Array.isArray(body?.stop_sequences) && body.stop_sequences.length) req.stop = body.stop_sequences.slice(0, 4);

  const tools = (Array.isArray(body?.tools) ? body.tools : []).filter((t: any) => t && (!t.type || t.type === "custom") && t.name);
  if (tools.length) {
    req.tools = tools.map((t: any) => ({
      type: "function",
      function: { name: t.name, ...(t.description ? { description: t.description } : {}), parameters: cleanSchema(t.input_schema) },
    }));
    const tc = body?.tool_choice;
    if (tc?.type === "auto") req.tool_choice = "auto";
    else if (tc?.type === "any") req.tool_choice = "required";
    else if (tc?.type === "none") req.tool_choice = "none";
    else if (tc?.type === "tool" && tc.name) req.tool_choice = { type: "function", function: { name: tc.name } };
    if (tc?.disable_parallel_tool_use === true && tc.type !== "none") req.parallel_tool_calls = false;
  }

  if (opts.stream) {
    req.stream = true;
    req.stream_options = { include_usage: true };
  }
  return req;
}

function systemText(sys: any): string {
  if (typeof sys === "string") return sys;
  if (!Array.isArray(sys)) return "";
  return sys
    .filter((b: any) => b?.type === "text" && typeof b.text === "string" && b.text)
    .map((b: any) => b.text)
    .join("\n\n");
}

function imagePart(b: any): Part | null {
  const s = b?.source;
  if (s?.type === "base64" && s.data) return { type: "image_url", image_url: { url: `data:${s.media_type || "image/png"};base64,${s.data}` } };
  if (s?.type === "url" && s.url) return { type: "image_url", image_url: { url: s.url } };
  return null;
}

function userBlock(b: any): Part[] {
  if (!b) return [];
  if (b.type === "text") return typeof b.text === "string" && b.text ? [{ type: "text", text: b.text }] : [];
  if (b.type === "image") {
    const p = imagePart(b);
    return p ? [p] : [{ type: "text", text: "[image omitted]" }];
  }
  if (b.type === "document") return [{ type: "text", text: documentText(b) }];
  if (b.type === "search_result") {
    const body = (Array.isArray(b.content) ? b.content : []).map((c: any) => c?.text ?? "").join("\n");
    return [{ type: "text", text: `[${b.title ?? "Search result"}${b.source ? ` (${b.source})` : ""}]\n${body}` }];
  }
  // thinking, tool_use, container_upload… in a user turn: drop
  return [];
}

function documentText(b: any): string {
  const s = b?.source;
  const title = b?.title ? `${b.title}\n` : "";
  if (s?.type === "text" && typeof s.data === "string") return `${title}${s.data}`;
  if (s?.type === "content") {
    const c = typeof s.content === "string" ? s.content : (Array.isArray(s.content) ? s.content : []).filter((x: any) => x?.type === "text").map((x: any) => x.text).join("\n");
    return `${title}${c}`;
  }
  if (s?.type === "url") return `[document: ${b?.title ?? s.url}, not available to this model]`;
  return `[document${b?.title ? `: ${b.title}` : ""} (${s?.media_type ?? "binary"}) omitted: not supported by this model]`;
}

function toolResultContent(b: any): { text: string; images: Part[] } {
  const images: Part[] = [];
  const texts: string[] = [];
  if (typeof b.content === "string") texts.push(b.content);
  else if (Array.isArray(b.content)) {
    for (const c of b.content) {
      if (c?.type === "text" && typeof c.text === "string") texts.push(c.text);
      else if (c?.type === "image") {
        const p = imagePart(c);
        if (p) images.push(p);
      } else if (c?.type === "document") texts.push(documentText(c));
      else if (c?.type === "search_result") texts.push(...userBlock(c).map((p) => (p.type === "text" ? p.text : "")));
      else if (typeof c?.text === "string") texts.push(c.text);
    }
  }
  let text = texts.join("\n");
  if (b.is_error) text = text ? `Error: ${text}` : "Error";
  else if (!text) text = images.length ? "(image output)" : "(no output)";
  return { text, images };
}

// JSON Schema keys some OpenAI-compatible servers reject at the top level
function cleanSchema(schema: any): any {
  if (!schema || typeof schema !== "object") return { type: "object", properties: {} };
  const { $schema: _s, ...rest } = schema;
  if (!rest.type) rest.type = "object";
  if (rest.type === "object" && !rest.properties) rest.properties = {};
  return rest;
}

function joinText(xs: (string | null)[]): string | null {
  const t = xs.filter((x): x is string => !!x);
  return t.length ? t.join("\n\n") : null;
}

// Every assistant tool call needs a tool message right after it, or the server rejects the request
function fillMissingToolResults(msgs: OAMessage[]): OAMessage[] {
  const res: OAMessage[] = [];
  for (let i = 0; i < msgs.length; i++) {
    const m = msgs[i];
    res.push(m);
    if (m.role !== "assistant" || !m.tool_calls?.length) continue;
    const seen = new Set<string>();
    while (i + 1 < msgs.length && msgs[i + 1].role === "tool") {
      const t = msgs[++i] as Extract<OAMessage, { role: "tool" }>;
      seen.add(t.tool_call_id);
      res.push(t);
    }
    for (const c of m.tool_calls) if (!seen.has(c.id)) res.push({ role: "tool", tool_call_id: c.id, content: "(no result)" });
  }
  return res;
}

// user parts: plain string when there is no image (widest server support)
function finalizeMessage(m: OAMessage): any {
  if (m.role !== "user") return m;
  if (m.content.every((p) => p.type === "text")) return { role: "user", content: m.content.map((p) => (p as any).text).join("\n\n") };
  return m;
}

// ---------- response ----------

export function fromOpenAIResponse(res: any, model: string): any {
  const choice = Array.isArray(res?.choices) ? res.choices[0] : null;
  const msg = choice?.message ?? {};
  const content: any[] = [];

  const text = contentText(msg.content);
  if (text) content.push({ type: "text", text });

  const calls: any[] = Array.isArray(msg.tool_calls) ? msg.tool_calls : msg.function_call ? [{ function: msg.function_call }] : [];
  for (const c of calls) {
    const fn = c?.function ?? {};
    content.push({ type: "tool_use", id: c?.id ? String(c.id) : randomId("toolu_"), name: String(fn.name ?? ""), input: parseToolArgs(fn.arguments) });
  }

  const hasTools = content.some((b) => b.type === "tool_use");
  return {
    id: randomId("msg_"),
    type: "message",
    role: "assistant",
    model,
    content,
    stop_reason: mapFinishReason(choice?.finish_reason, hasTools),
    stop_sequence: null,
    usage: usageFromOpenAI(res?.usage ?? res?.x_groq?.usage),
  };
}

function contentText(c: any): string {
  if (typeof c === "string") return c;
  if (Array.isArray(c)) return c.map((p: any) => (typeof p === "string" ? p : p?.type === "text" || typeof p?.text === "string" ? (p.text ?? "") : "")).join("");
  return "";
}

export function mapFinishReason(fr: unknown, hasTools: boolean): "end_turn" | "max_tokens" | "tool_use" {
  if (hasTools) return "tool_use";
  if (fr === "length" || fr === "max_tokens") return "max_tokens";
  // stop, content_filter, tool_calls without calls, null, anything else
  return "end_turn";
}

export function usageFromOpenAI(u: any): Usage {
  const n = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v > 0 ? Math.round(v) : 0);
  const prompt = n(u?.prompt_tokens ?? u?.input_tokens);
  // OpenAI / OpenRouter: prompt_tokens_details.cached_tokens; DeepSeek: prompt_cache_hit_tokens
  const cached = Math.min(prompt, n(u?.prompt_tokens_details?.cached_tokens ?? u?.prompt_cache_hit_tokens ?? u?.input_tokens_details?.cached_tokens));
  return {
    input_tokens: prompt - cached,
    output_tokens: n(u?.completion_tokens ?? u?.output_tokens),
    cache_read_input_tokens: cached,
    cache_creation_input_tokens: 0,
  };
}

// Tool arguments as an object. Bad JSON: repaired when possible, else {} with the raw text under _raw.
export function parseToolArgs(args: unknown): Record<string, any> {
  if (args && typeof args === "object" && !Array.isArray(args)) return args as Record<string, any>;
  if (args == null) return {};
  const raw = String(args);
  if (!raw.trim()) return {};
  const v = repairJson(raw);
  if (v && typeof v === "object" && !Array.isArray(v)) return v;
  return { _raw: raw };
}

export function repairJson(raw: string): any {
  let s = raw.trim();
  const fence = s.match(/^```(?:json)?\s*([\s\S]*?)\s*(?:```)?$/i);
  if (fence) s = fence[1].trim();
  const attempt = (x: string): any => {
    try {
      let v = JSON.parse(x);
      // double-encoded: "{\"a\":1}"
      if (typeof v === "string" && /^\s*[{[]/.test(v)) v = JSON.parse(v);
      return v;
    } catch {
      return undefined;
    }
  };
  let v = attempt(s);
  if (v !== undefined) return v;
  // text around the object
  const start = s.indexOf("{");
  if (start > 0) {
    s = s.slice(start);
    v = attempt(s);
    if (v !== undefined) return v;
  }
  // truncated: close the open string and brackets
  let inStr = false;
  let esc = false;
  const stack: string[] = [];
  for (const ch of s) {
    if (inStr) {
      if (esc) esc = false;
      else if (ch === "\\") esc = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') inStr = true;
    else if (ch === "{") stack.push("}");
    else if (ch === "[") stack.push("]");
    else if (ch === "}" || ch === "]") stack.pop();
  }
  let fixed = s;
  if (esc) fixed = fixed.slice(0, -1);
  if (inStr) fixed += '"';
  fixed = fixed.replace(/[,:]\s*$/, "");
  fixed += stack.reverse().join("");
  v = attempt(fixed);
  if (v !== undefined) return v;
  // trailing commas
  return attempt(fixed.replace(/,\s*([}\]])/g, "$1"));
}

// ---------- count_tokens fallback ----------

const IMAGE_TOKENS = 1600;

export function estimateTokens(body: any): number {
  let chars = 0;
  let images = 0;
  const walk = (b: any) => {
    if (b == null) return;
    if (typeof b === "string") {
      chars += b.length;
      return;
    }
    if (Array.isArray(b)) return b.forEach(walk);
    if (typeof b !== "object") return;
    switch (b.type) {
      case "text":
        chars += typeof b.text === "string" ? b.text.length : 0;
        return;
      case "image":
        images++;
        return;
      case "document":
        if (b.source?.type === "text" && typeof b.source.data === "string") chars += b.source.data.length;
        else if (b.source?.type === "content") walk(b.source.content);
        else images++;
        return;
      case "tool_use":
        chars += String(b.name ?? "").length + JSON.stringify(b.input ?? {}).length;
        return;
      case "tool_result":
        walk(b.content);
        return;
      case "thinking":
      case "redacted_thinking":
        return;
      default:
        if (typeof b.text === "string") chars += b.text.length;
        else if (b.content !== undefined) walk(b.content);
    }
  };
  walk(body?.system);
  for (const m of Array.isArray(body?.messages) ? body.messages : []) walk(m?.content);
  for (const t of Array.isArray(body?.tools) ? body.tools : []) {
    chars += String(t?.name ?? "").length + String(t?.description ?? "").length;
    if (t?.input_schema) chars += JSON.stringify(t.input_schema).length;
  }
  return Math.ceil(chars / 4) + images * IMAGE_TOKENS;
}
