import { describe, expect, test } from "bun:test";
import { openAIStreamToAnthropic } from "./openaiStream";
import type { Usage } from "./types";

const enc = new TextEncoder();

// upstream from raw bytes, cut at the given byte sizes (repeating), so lines and UTF-8 chars split across reads
function upstream(text: string, cuts: number[] = [7, 1, 13, 3]): ReadableStream<Uint8Array> {
  const bytes = enc.encode(text);
  const pieces: Uint8Array[] = [];
  let i = 0;
  let k = 0;
  while (i < bytes.length) {
    const n = cuts[k++ % cuts.length];
    pieces.push(bytes.slice(i, i + n));
    i += n;
  }
  return new ReadableStream({
    pull(c) {
      const p = pieces.shift();
      if (p) c.enqueue(p);
      else c.close();
    },
  });
}

const sse = (objs: any[], done = true) => objs.map((o) => `data: ${JSON.stringify(o)}\n\n`).join("") + (done ? "data: [DONE]\n\n" : "");

type Ev = { event: string; data: any };

async function run(up: ReadableStream<Uint8Array>, pingMs?: number) {
  const calls: { usage: Usage; stop: string | null }[] = [];
  const out = openAIStreamToAnthropic(up, { model: "claude-x", onDone: (usage, stop) => calls.push({ usage, stop }), pingMs });
  const text = await new Response(out).text();
  const events: Ev[] = text
    .split("\n\n")
    .filter(Boolean)
    .map((blk) => {
      const [e, d] = blk.split("\n");
      return { event: e.slice(7), data: JSON.parse(d.slice(6)) };
    });
  for (const ev of events) expect(ev.data.type).toBe(ev.event);
  return { events, calls, names: events.filter((e) => e.event !== "ping").map((e) => e.event) };
}

const chunk = (delta: any, finish: string | null = null, extra: any = {}) => ({ id: "c", object: "chat.completion.chunk", choices: [{ index: 0, delta, finish_reason: finish }], ...extra });

describe("openAIStreamToAnthropic", () => {
  test("text stream with awkward byte splits, usage in empty-choices chunk, comments", async () => {
    const body =
      ": keepalive\n\n" +
      sse([chunk({ role: "assistant", content: "" }), chunk({ content: "Héllo " }), chunk({ reasoning_content: "thinking…" }), chunk({ content: "wörld 🎬" })], false) +
      "data: " + JSON.stringify(chunk({}, "stop")) + "\r\n\r\n" +
      sse([{ id: "c", choices: [], usage: { prompt_tokens: 120, completion_tokens: 9, prompt_tokens_details: { cached_tokens: 100 } } }]);
    for (const cuts of [[1], [2, 5], [7, 1, 13, 3], [1000]]) {
      const { events, calls, names } = await run(upstream(body, cuts));
      expect(names).toEqual(["message_start", "content_block_start", "content_block_delta", "content_block_delta", "content_block_stop", "message_delta", "message_stop"]);
      const start = events[0].data.message;
      expect(start.id).toMatch(/^msg_/);
      expect(start.model).toBe("claude-x");
      expect(start.usage).toEqual({ input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 });
      const text = events.filter((e) => e.data.delta?.type === "text_delta").map((e) => e.data.delta.text).join("");
      expect(text).toBe("Héllo wörld 🎬");
      const md = events.find((e) => e.event === "message_delta")!.data;
      expect(md.delta).toEqual({ stop_reason: "end_turn", stop_sequence: null });
      expect(md.usage).toEqual({ input_tokens: 20, output_tokens: 9, cache_read_input_tokens: 100, cache_creation_input_tokens: 0 });
      expect(calls).toEqual([{ usage: md.usage, stop: "end_turn" }]);
    }
  });

  test("text then parallel tool calls, args in pieces, id/name only in first chunk", async () => {
    const body = sse([
      chunk({ content: "Checking." }),
      chunk({ tool_calls: [{ index: 0, id: "call_a", type: "function", function: { name: "Bash", arguments: "" } }] }),
      chunk({ tool_calls: [{ index: 0, function: { arguments: '{"comm' } }] }),
      chunk({ tool_calls: [{ index: 1, id: "call_b", type: "function", function: { name: "Read", arguments: '{"file_' } }] }),
      chunk({ tool_calls: [{ index: 0, function: { arguments: 'and":"ls"}' } }] }),
      chunk({ tool_calls: [{ index: 1, function: { arguments: 'path":"/x"}' } }] }),
      chunk({}, "tool_calls", { usage: { prompt_tokens: 10, completion_tokens: 4 } }),
    ]);
    const { events, calls, names } = await run(upstream(body, [3, 11]));
    expect(names).toEqual([
      "message_start",
      "content_block_start", "content_block_delta", "content_block_stop",
      "content_block_start", "content_block_delta", "content_block_stop",
      "content_block_start", "content_block_delta", "content_block_stop",
      "message_delta", "message_stop",
    ]);
    const starts = events.filter((e) => e.event === "content_block_start").map((e) => e.data);
    expect(starts.map((s) => s.index)).toEqual([0, 1, 2]);
    expect(starts[1].content_block).toEqual({ type: "tool_use", id: "call_a", name: "Bash", input: {} });
    expect(starts[2].content_block).toEqual({ type: "tool_use", id: "call_b", name: "Read", input: {} });
    const json = events.filter((e) => e.data.delta?.type === "input_json_delta");
    expect(json.map((e) => [e.data.index, JSON.parse(e.data.delta.partial_json)])).toEqual([
      [1, { command: "ls" }],
      [2, { file_path: "/x" }],
    ]);
    expect(events.find((e) => e.event === "message_delta")!.data.delta.stop_reason).toBe("tool_use");
    expect(calls).toEqual([{ usage: { input_tokens: 10, output_tokens: 4, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 }, stop: "tool_use" }]);
  });

  test("servers numbering every call index 0, no ids, broken args, no usage, no [DONE]", async () => {
    const body = sse(
      [
        chunk({ tool_calls: [{ index: 0, id: "x1", function: { name: "A", arguments: '{"a":1}' } }] }),
        chunk({ tool_calls: [{ index: 0, id: "x2", function: { name: "B", arguments: '{"b":"tru' } }] }),
        chunk({ tool_calls: [{ function: { name: "C", arguments: "oops" } }] }),
        chunk({}, "stop"),
      ],
      false,
    );
    const { events, calls } = await run(upstream(body));
    const starts = events.filter((e) => e.event === "content_block_start").map((e) => e.data.content_block);
    expect(starts.map((s) => s.name)).toEqual(["A", "B", "C"]);
    expect(starts[0].id).toBe("x1");
    expect(starts[2].id).toMatch(/^toolu_/);
    const inputs = events.filter((e) => e.data.delta?.type === "input_json_delta").map((e) => JSON.parse(e.data.delta.partial_json));
    expect(inputs).toEqual([{ a: 1 }, { b: "tru" }, { _raw: "oops" }]);
    expect(calls).toEqual([{ usage: { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 }, stop: "tool_use" }]);
  });

  test("finish length -> max_tokens; Groq x_groq usage; bare JSON lines", async () => {
    const body = JSON.stringify(chunk({ content: "a" })) + "\n" + sse([chunk({}, "length", { x_groq: { usage: { prompt_tokens: 3, completion_tokens: 2 } } })]);
    const { events, calls } = await run(upstream(body));
    expect(events.find((e) => e.event === "content_block_delta")!.data.delta.text).toBe("a");
    expect(calls[0]).toEqual({ usage: { input_tokens: 3, output_tokens: 2, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 }, stop: "max_tokens" });
  });

  test("multi-line data event", async () => {
    const body = 'data: {"choices":[{"delta":\ndata: {"content":"hi"}}]}\n\ndata: [DONE]\n\n';
    const { events } = await run(upstream(body));
    expect(events.find((e) => e.event === "content_block_delta")!.data.delta.text).toBe("hi");
  });

  test("error mid-stream -> Anthropic error event", async () => {
    const body = sse([chunk({ content: "par" }), { error: { message: "Provider overloaded", code: 503 } }, chunk({ content: "never" })]);
    const { events, calls } = await run(upstream(body));
    const names = events.map((e) => e.event);
    expect(names).toEqual(["message_start", "content_block_start", "content_block_delta", "error"]);
    expect(events.at(-1)!.data).toEqual({ type: "error", error: { type: "overloaded_error", message: "Provider overloaded (503)" } });
    expect(calls.length).toBe(1);
    expect(calls[0].stop).toBeNull();
  });

  test("event: error with a non-numeric code", async () => {
    const body = 'event: error\ndata: {"message":"bad key","code":"invalid_api_key"}\n\n';
    const { events } = await run(upstream(body));
    expect(events.at(-1)!.data.error.type).toBe("api_error");
    expect(events.at(-1)!.data.error.message).toContain("bad key");
  });

  test("upstream read failure -> api_error", async () => {
    let n = 0;
    const up = new ReadableStream<Uint8Array>({
      pull(c) {
        if (n++ === 0) c.enqueue(enc.encode(sse([chunk({ content: "x" })], false)));
        else c.error(new Error("socket hang up"));
      },
    });
    const { events, calls } = await run(up);
    expect(events.at(-1)!.data.error).toEqual({ type: "api_error", message: "upstream stream failed: socket hang up" });
    expect(calls.length).toBe(1);
  });

  test("pings while upstream is silent", async () => {
    let step = 0;
    const up = new ReadableStream<Uint8Array>({
      async pull(c) {
        if (step++ === 0) {
          await Bun.sleep(130);
          c.enqueue(enc.encode(sse([chunk({ content: "late" }, "stop")])));
        } else c.close();
      },
    });
    const { events } = await run(up, 40);
    const pings = events.filter((e) => e.event === "ping").length;
    expect(pings).toBeGreaterThanOrEqual(2);
    expect(events.find((e) => e.event === "content_block_delta")!.data.delta.text).toBe("late");
  });

  test("client cancel cancels upstream and calls onDone once", async () => {
    let cancelled: unknown = null;
    const up = new ReadableStream<Uint8Array>({
      start(c) {
        c.enqueue(enc.encode(sse([chunk({ content: "a" })], false)));
      },
      cancel(r) {
        cancelled = r ?? "yes";
      },
    });
    const calls: (string | null)[] = [];
    const out = openAIStreamToAnthropic(up, { model: "m", onDone: (_u, s) => calls.push(s) });
    const reader = out.getReader();
    await reader.read(); // message_start
    await reader.read(); // block start
    await reader.cancel("client gone");
    await Bun.sleep(5);
    expect(cancelled).toBe("client gone");
    expect(calls).toEqual([null]);
  });

  test("empty upstream still yields a complete message", async () => {
    const { names, calls } = await run(upstream(""));
    expect(names).toEqual(["message_start", "message_delta", "message_stop"]);
    expect(calls[0].stop).toBe("end_turn");
  });
});
