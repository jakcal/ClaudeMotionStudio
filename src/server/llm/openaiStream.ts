// OpenAI Chat Completions SSE -> Anthropic Messages SSE. Pure. See docs/LLM_PROXY.md.
//
// Text is streamed live. Tool calls are buffered per call and emitted when the upstream finishes
// (content_block_start, one input_json_delta with the full, repaired arguments, content_block_stop):
// servers interleave parallel calls, split ids/names oddly or send broken JSON, and an Anthropic
// block cannot be reopened or corrected once streamed. Pings keep the connection up meanwhile.
import { mapUpstreamError } from "./errors";
import { mapFinishReason, parseToolArgs, randomId, usageFromOpenAI } from "./openai";
import { zeroUsage, type Usage } from "./types";

type StreamOpts = {
  model: string;
  onDone: (u: Usage, stopReason: string | null) => void;
  // ping when nothing was sent for this long (default 10 s)
  pingMs?: number;
};

type ToolAcc = { id: string; name: string; args: string };

export function openAIStreamToAnthropic(upstream: ReadableStream<Uint8Array>, opts: StreamOpts): ReadableStream<Uint8Array> {
  const enc = new TextEncoder();
  const pingMs = opts.pingMs ?? 10_000;
  const reader = upstream.getReader();
  let controller!: ReadableStreamDefaultController<Uint8Array>;
  let closed = false;
  let doneCalled = false;
  let lastSent = Date.now();
  let timer: ReturnType<typeof setInterval> | null = null;

  let blockIndex = 0;
  let textOpen = false;
  const tools: ToolAcc[] = [];
  // upstream key (index / id) -> position in tools
  const toolKeys = new Map<string, number>();
  let finishReason: string | null = null;
  let usage: Usage | null = null;
  let finished = false;

  const send = (event: string, data: any) => {
    if (closed) return;
    try {
      controller.enqueue(enc.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
      lastSent = Date.now();
    } catch {
      closed = true;
    }
  };

  const done = (stopReason: string | null) => {
    if (doneCalled) return;
    doneCalled = true;
    try {
      opts.onDone(usage ?? zeroUsage(), stopReason);
    } catch {
      // caller's bookkeeping must not break the stream
    }
  };

  const shutdown = () => {
    if (timer) clearInterval(timer);
    timer = null;
    if (!closed) {
      closed = true;
      try {
        controller.close();
      } catch {}
    }
  };

  const closeText = () => {
    if (!textOpen) return;
    send("content_block_stop", { type: "content_block_stop", index: blockIndex });
    blockIndex++;
    textOpen = false;
  };

  const onText = (t: string) => {
    if (!t) return;
    if (!textOpen) {
      send("content_block_start", { type: "content_block_start", index: blockIndex, content_block: { type: "text", text: "" } });
      textOpen = true;
    }
    send("content_block_delta", { type: "content_block_delta", index: blockIndex, delta: { type: "text_delta", text: t } });
  };

  const onToolDelta = (tc: any, pos: number) => {
    const fn = tc?.function ?? {};
    const id = tc?.id ? String(tc.id) : "";
    let key = tc?.index != null ? `i${tc.index}` : id ? `d${id}` : `p${pos}`;
    let at = toolKeys.get(key);
    // same index, different id: a server numbering every call 0 (complete calls in one chunk each)
    const indexKey = key.startsWith("i") ? key : null;
    if (at != null && id && tools[at].id && tools[at].id !== id) {
      key = `d${id}`;
      at = toolKeys.get(key);
    }
    if (at == null) {
      at = tools.length;
      tools.push({ id: "", name: "", args: "" });
      toolKeys.set(key, at);
      if (id) toolKeys.set(`d${id}`, at);
    }
    // later index-only deltas belong to the newest call at that index
    if (indexKey) toolKeys.set(indexKey, at);
    const t = tools[at];
    if (id && !t.id) t.id = id;
    if (typeof fn.name === "string" && fn.name && !t.name) t.name = fn.name;
    if (typeof fn.arguments === "string") t.args += fn.arguments;
    else if (fn.arguments && typeof fn.arguments === "object") t.args += JSON.stringify(fn.arguments);
  };

  const finish = () => {
    if (finished) return;
    finished = true;
    closeText();
    for (const t of tools) {
      if (!t.name && !t.args) continue;
      const input = parseToolArgs(t.args);
      send("content_block_start", {
        type: "content_block_start",
        index: blockIndex,
        content_block: { type: "tool_use", id: t.id || randomId("toolu_"), name: t.name || "unknown_tool", input: {} },
      });
      send("content_block_delta", { type: "content_block_delta", index: blockIndex, delta: { type: "input_json_delta", partial_json: JSON.stringify(input) } });
      send("content_block_stop", { type: "content_block_stop", index: blockIndex });
      blockIndex++;
    }
    const hasTools = tools.some((t) => t.name || t.args);
    const stopReason = mapFinishReason(finishReason, hasTools);
    const u = usage ?? zeroUsage();
    send("message_delta", { type: "message_delta", delta: { stop_reason: stopReason, stop_sequence: null }, usage: u });
    send("message_stop", { type: "message_stop" });
    done(stopReason);
    shutdown();
  };

  const fail = (status: number, payload: string) => {
    if (finished) return;
    finished = true;
    const err = mapUpstreamError(status, payload);
    send("error", err.body);
    done(null);
    shutdown();
  };

  const onChunk = (obj: any, eventName: string | null) => {
    if (!obj || typeof obj !== "object") return;
    if (obj.error || eventName === "error") {
      const e = obj.error ?? obj;
      const code = Number(e?.code ?? e?.status);
      fail(code >= 400 && code <= 599 ? code : 500, JSON.stringify(obj.error ? obj : { error: obj }));
      return;
    }
    const u = obj.usage ?? obj.x_groq?.usage;
    if (u && typeof u === "object") usage = usageFromOpenAI(u);
    const choices = Array.isArray(obj.choices) ? obj.choices : [];
    for (const ch of choices.slice(0, 1)) {
      const d = ch?.delta ?? ch?.message ?? {};
      // reasoning / reasoning_content: ignored
      if (typeof d.content === "string") onText(d.content);
      else if (Array.isArray(d.content)) for (const p of d.content) onText(typeof p?.text === "string" ? p.text : "");
      if (Array.isArray(d.tool_calls)) d.tool_calls.forEach((tc: any, i: number) => onToolDelta(tc, i));
      else if (d.function_call) onToolDelta({ index: 0, function: d.function_call }, 0);
      if (ch?.finish_reason) finishReason = ch.finish_reason;
    }
  };

  // ---- SSE parsing: lines split across reads, multi-line data, comments, bare JSON lines ----
  let buf = "";
  let dataLines: string[] = [];
  let eventName: string | null = null;

  const dispatch = (data: string) => {
    const s = data.trim();
    if (!s) return;
    if (s === "[DONE]") {
      finish();
      return;
    }
    let obj: any;
    try {
      obj = JSON.parse(s);
    } catch {
      return;
    }
    onChunk(obj, eventName);
    eventName = null;
  };

  const flushEvent = () => {
    if (dataLines.length) dispatch(dataLines.join("\n"));
    dataLines = [];
    eventName = null;
  };

  const onLine = (raw: string) => {
    const line = raw.endsWith("\r") ? raw.slice(0, -1) : raw;
    if (line === "") return flushEvent();
    if (line.startsWith(":")) return; // comment / keepalive
    if (line.startsWith("data:")) {
      const v = line.slice(5).replace(/^ /, "");
      if (!dataLines.length && (v.trim() === "[DONE]" || isJson(v))) return dispatch(v); // servers without blank separators
      dataLines.push(v);
      if (isJson(dataLines.join("\n"))) flushEvent();
      return;
    }
    if (line.startsWith("event:")) {
      eventName = line.slice(6).trim() || null;
      return;
    }
    if (line.startsWith("{")) dispatch(line); // NDJSON without the data: prefix
    // id:, retry:, anything else: ignored
  };

  const pump = async () => {
    const dec = new TextDecoder();
    try {
      while (!finished) {
        const { value, done: eof } = await reader.read();
        if (eof) break;
        if (closed) return;
        buf += dec.decode(value, { stream: true });
        let nl: number;
        while (!finished && (nl = buf.indexOf("\n")) >= 0) {
          const line = buf.slice(0, nl);
          buf = buf.slice(nl + 1);
          onLine(line);
        }
      }
      if (finished) {
        reader.cancel().catch(() => {});
        return;
      }
      buf += dec.decode();
      if (buf) onLine(buf);
      buf = "";
      flushEvent();
      if (!finished) finish();
    } catch (e: any) {
      if (closed) return;
      fail(502, `upstream stream failed: ${e?.message ?? String(e)}`);
    }
  };

  return new ReadableStream<Uint8Array>({
    start(c) {
      controller = c;
      send("message_start", {
        type: "message_start",
        message: {
          id: randomId("msg_"),
          type: "message",
          role: "assistant",
          model: opts.model,
          content: [],
          stop_reason: null,
          stop_sequence: null,
          usage: zeroUsage(),
        },
      });
      timer = setInterval(() => {
        if (!closed && Date.now() - lastSent >= pingMs - 5) send("ping", { type: "ping" });
      }, Math.max(10, Math.floor(pingMs / 2)));
      pump();
    },
    cancel(reason) {
      closed = true;
      if (timer) clearInterval(timer);
      timer = null;
      done(null);
      return reader.cancel(reason).catch(() => {});
    },
  });
}

function isJson(s: string): boolean {
  const t = s.trim();
  if (!t || (t[0] !== "{" && t[0] !== "[")) return false;
  try {
    JSON.parse(t);
    return true;
  } catch {
    return false;
  }
}
