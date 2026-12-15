import { describe, expect, test } from "bun:test";
import { estimateTokens, fromOpenAIResponse, mapFinishReason, parseToolArgs, toOpenAIRequest, usageFromOpenAI } from "./openai";

const OPTS = { model: "gpt-x", maxTokensField: "max_tokens" as const, maxOutputTokens: null, stream: false };

describe("toOpenAIRequest", () => {
  test("system blocks, params, dropped fields", () => {
    const r = toOpenAIRequest(
      {
        model: "claude-opus-4",
        system: [
          { type: "text", text: "You are Claude Code.", cache_control: { type: "ephemeral" } },
          { type: "text", text: "Be terse." },
        ],
        messages: [{ role: "user", content: "hi" }],
        max_tokens: 32000,
        temperature: 1,
        top_p: 0.9,
        top_k: 40,
        stop_sequences: ["a", "b", "c", "d", "e"],
        metadata: { user_id: "u" },
        thinking: { type: "enabled", budget_tokens: 1000 },
        context_management: { edits: [] },
        stream: true,
      },
      OPTS,
    );
    expect(r).toEqual({
      model: "gpt-x",
      messages: [
        { role: "system", content: "You are Claude Code.\n\nBe terse." },
        { role: "user", content: "hi" },
      ],
      max_tokens: 32000,
      temperature: 1,
      top_p: 0.9,
      stop: ["a", "b", "c", "d"],
    });
  });

  test("max tokens field, cap, stream options", () => {
    const r = toOpenAIRequest({ messages: [], max_tokens: 32000 }, { model: "o3", maxTokensField: "max_completion_tokens", maxOutputTokens: 8192, stream: true });
    expect(r.max_completion_tokens).toBe(8192);
    expect(r.max_tokens).toBeUndefined();
    expect(r.stream).toBe(true);
    expect(r.stream_options).toEqual({ include_usage: true });
    expect(toOpenAIRequest({ messages: [], max_tokens: 100 }, { ...OPTS, maxOutputTokens: 8192 }).max_tokens).toBe(100);
  });

  test("user images and documents", () => {
    const r = toOpenAIRequest(
      {
        messages: [
          {
            role: "user",
            content: [
              { type: "text", text: "look" },
              { type: "image", source: { type: "base64", media_type: "image/jpeg", data: "AAAA" } },
              { type: "image", source: { type: "url", url: "https://x/y.png" } },
              { type: "document", title: "Notes", source: { type: "text", media_type: "text/plain", data: "doc body" } },
              { type: "document", source: { type: "base64", media_type: "application/pdf", data: "JVBE" } },
            ],
          },
        ],
      },
      OPTS,
    );
    const parts = r.messages[0].content;
    expect(parts[0]).toEqual({ type: "text", text: "look" });
    expect(parts[1]).toEqual({ type: "image_url", image_url: { url: "data:image/jpeg;base64,AAAA" } });
    expect(parts[2]).toEqual({ type: "image_url", image_url: { url: "https://x/y.png" } });
    expect(parts[3]).toEqual({ type: "text", text: "Notes\ndoc body" });
    expect(parts[4].text).toContain("application/pdf");
  });

  test("tool round trip: assistant tool_calls, tool messages in order, images after, is_error, thinking dropped", () => {
    const r = toOpenAIRequest(
      {
        messages: [
          { role: "user", content: "run it" },
          {
            role: "assistant",
            content: [
              { type: "thinking", thinking: "hmm", signature: "s" },
              { type: "redacted_thinking", data: "x" },
              { type: "tool_use", id: "toolu_1", name: "Bash", input: { command: "ls" } },
              { type: "tool_use", id: "toolu_2", name: "Read", input: { file_path: "/a.png" } },
            ],
          },
          {
            role: "user",
            content: [
              { type: "text", text: "<system-reminder>x</system-reminder>" },
              { type: "tool_result", tool_use_id: "toolu_1", content: "permission denied", is_error: true },
              {
                type: "tool_result",
                tool_use_id: "toolu_2",
                content: [
                  { type: "text", text: "an image" },
                  { type: "image", source: { type: "base64", media_type: "image/png", data: "PNG" } },
                ],
                cache_control: { type: "ephemeral" },
              },
            ],
          },
          { role: "assistant", content: [{ type: "text", text: "done" }] },
        ],
      },
      OPTS,
    );
    expect(r.messages).toEqual([
      { role: "user", content: "run it" },
      {
        role: "assistant",
        content: null,
        tool_calls: [
          { id: "toolu_1", type: "function", function: { name: "Bash", arguments: '{"command":"ls"}' } },
          { id: "toolu_2", type: "function", function: { name: "Read", arguments: '{"file_path":"/a.png"}' } },
        ],
      },
      { role: "tool", tool_call_id: "toolu_1", content: "Error: permission denied" },
      { role: "tool", tool_call_id: "toolu_2", content: "an image\n[1 image(s) attached in the next message]" },
      {
        role: "user",
        content: [
          { type: "text", text: "<system-reminder>x</system-reminder>" },
          { type: "text", text: "Image(s) returned by tool call toolu_2:" },
          { type: "image_url", image_url: { url: "data:image/png;base64,PNG" } },
        ],
      },
      { role: "assistant", content: "done" },
    ]);
  });

  test("assistant text + tool_use, empty results, missing and orphan results, merging", () => {
    const r = toOpenAIRequest(
      {
        messages: [
          { role: "user", content: [{ type: "text", text: "a" }] },
          { role: "user", content: [{ type: "text", text: "b" }] },
          {
            role: "assistant",
            content: [
              { type: "text", text: "Let me check." },
              { type: "tool_use", id: "t1", name: "Glob", input: {} },
              { type: "tool_use", id: "t2", name: "Glob", input: { p: 1 } },
            ],
          },
          {
            role: "user",
            content: [
              { type: "tool_result", tool_use_id: "t1", content: [] },
              { type: "tool_result", tool_use_id: "gone", content: "old" },
            ],
          },
        ],
      },
      OPTS,
    );
    expect(r.messages).toEqual([
      { role: "user", content: "a\n\nb" },
      {
        role: "assistant",
        content: "Let me check.",
        tool_calls: [
          { id: "t1", type: "function", function: { name: "Glob", arguments: "{}" } },
          { id: "t2", type: "function", function: { name: "Glob", arguments: '{"p":1}' } },
        ],
      },
      { role: "tool", tool_call_id: "t1", content: "(no output)" },
      { role: "tool", tool_call_id: "t2", content: "(no result)" },
      { role: "user", content: "[Result of tool call gone]\nold" },
    ]);
  });

  test("tools and tool_choice", () => {
    const tools = [
      { name: "Bash", description: "Run", input_schema: { $schema: "http://json-schema.org/draft-07/schema#", type: "object", properties: { command: { type: "string" } } }, cache_control: { type: "ephemeral" } },
      { type: "custom", name: "Noargs", input_schema: { type: "object" } },
      { type: "web_search_20250305", name: "web_search", max_uses: 5 },
    ];
    const base = { messages: [{ role: "user", content: "x" }], tools };
    const r = toOpenAIRequest({ ...base, tool_choice: { type: "auto", disable_parallel_tool_use: true } }, OPTS);
    expect(r.tools).toEqual([
      { type: "function", function: { name: "Bash", description: "Run", parameters: { type: "object", properties: { command: { type: "string" } } } } },
      { type: "function", function: { name: "Noargs", parameters: { type: "object", properties: {} } } },
    ]);
    expect(r.tool_choice).toBe("auto");
    expect(r.parallel_tool_calls).toBe(false);
    expect(toOpenAIRequest({ ...base, tool_choice: { type: "any" } }, OPTS).tool_choice).toBe("required");
    expect(toOpenAIRequest({ ...base, tool_choice: { type: "none" } }, OPTS).tool_choice).toBe("none");
    expect(toOpenAIRequest({ ...base, tool_choice: { type: "tool", name: "Bash" } }, OPTS).tool_choice).toEqual({ type: "function", function: { name: "Bash" } });
    const noTools = toOpenAIRequest({ ...base, tools: [tools[2]], tool_choice: { type: "any" } }, OPTS);
    expect(noTools.tools).toBeUndefined();
    expect(noTools.tool_choice).toBeUndefined();
  });

  test("assistant with only thinking is skipped and neighbours merge", () => {
    const r = toOpenAIRequest(
      {
        messages: [
          { role: "user", content: "a" },
          { role: "assistant", content: [{ type: "thinking", thinking: "x" }] },
          { role: "user", content: "b" },
        ],
      },
      OPTS,
    );
    expect(r.messages).toEqual([{ role: "user", content: "a\n\nb" }]);
  });
});

describe("fromOpenAIResponse", () => {
  test("text + tool calls, usage with cache", () => {
    const m = fromOpenAIResponse(
      {
        id: "chatcmpl-1",
        choices: [
          {
            finish_reason: "stop",
            message: {
              role: "assistant",
              content: "Running.",
              reasoning_content: "secret",
              tool_calls: [
                { id: "call_1", type: "function", function: { name: "Bash", arguments: '{"command":"ls"}' } },
                { type: "function", function: { name: "Read", arguments: '{"file_path":"/x"' } },
                { id: "call_3", type: "function", function: { name: "Edit", arguments: "not json" } },
              ],
            },
          },
        ],
        usage: { prompt_tokens: 1000, completion_tokens: 50, prompt_tokens_details: { cached_tokens: 800 } },
      },
      "claude-sonnet",
    );
    expect(m.id).toMatch(/^msg_/);
    expect(m.type).toBe("message");
    expect(m.role).toBe("assistant");
    expect(m.model).toBe("claude-sonnet");
    expect(m.stop_reason).toBe("tool_use");
    expect(m.stop_sequence).toBeNull();
    expect(m.content[0]).toEqual({ type: "text", text: "Running." });
    expect(m.content[1]).toEqual({ type: "tool_use", id: "call_1", name: "Bash", input: { command: "ls" } });
    expect(m.content[2].id).toMatch(/^toolu_/);
    expect(m.content[2].input).toEqual({ file_path: "/x" });
    expect(m.content[3].input).toEqual({ _raw: "not json" });
    expect(m.usage).toEqual({ input_tokens: 200, output_tokens: 50, cache_read_input_tokens: 800, cache_creation_input_tokens: 0 });
  });

  test("empty content skipped, finish reasons, missing usage", () => {
    const m = fromOpenAIResponse({ choices: [{ finish_reason: "length", message: { content: "" } }] }, "m");
    expect(m.content).toEqual([]);
    expect(m.stop_reason).toBe("max_tokens");
    expect(m.usage).toEqual({ input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 });
    expect(fromOpenAIResponse({ choices: [{ finish_reason: "content_filter", message: { content: "x" } }] }, "m").stop_reason).toBe("end_turn");
    expect(fromOpenAIResponse({ choices: [{ finish_reason: "tool_calls", message: { content: "x" } }] }, "m").stop_reason).toBe("end_turn");
    expect(fromOpenAIResponse({ choices: [{ message: { function_call: { name: "f", arguments: "{}" } } }] }, "m").stop_reason).toBe("tool_use");
  });

  test("mapFinishReason", () => {
    expect(mapFinishReason("stop", false)).toBe("end_turn");
    expect(mapFinishReason("length", false)).toBe("max_tokens");
    expect(mapFinishReason("stop", true)).toBe("tool_use");
    expect(mapFinishReason(null, false)).toBe("end_turn");
  });
});

describe("usageFromOpenAI / parseToolArgs", () => {
  test("DeepSeek cache fields and junk", () => {
    expect(usageFromOpenAI({ prompt_tokens: 100, completion_tokens: 5, prompt_cache_hit_tokens: 60 })).toEqual({ input_tokens: 40, output_tokens: 5, cache_read_input_tokens: 60, cache_creation_input_tokens: 0 });
    expect(usageFromOpenAI(null).input_tokens).toBe(0);
    expect(usageFromOpenAI({ prompt_tokens: "x" }).input_tokens).toBe(0);
  });

  test("repairs", () => {
    expect(parseToolArgs("")).toEqual({});
    expect(parseToolArgs(undefined)).toEqual({});
    expect(parseToolArgs({ a: 1 })).toEqual({ a: 1 });
    expect(parseToolArgs('```json\n{"a":1}\n```')).toEqual({ a: 1 });
    expect(parseToolArgs('{"a":"unterminated')).toEqual({ a: "unterminated" });
    expect(parseToolArgs('{"a":[1,2,')).toEqual({ a: [1, 2] });
    expect(parseToolArgs(JSON.stringify(JSON.stringify({ a: 1 })))).toEqual({ a: 1 });
    expect(parseToolArgs('{"a":1,}')).toEqual({ a: 1 });
    expect(parseToolArgs("[1,2]")).toEqual({ _raw: "[1,2]" });
  });
});

describe("estimateTokens", () => {
  test("chars/4 plus images", () => {
    const body = {
      system: "x".repeat(400),
      messages: [
        { role: "user", content: [{ type: "text", text: "y".repeat(400) }, { type: "image", source: { type: "base64", data: "zz" } }] },
        { role: "assistant", content: [{ type: "thinking", thinking: "t".repeat(4000) }] },
      ],
      tools: [{ name: "abcd", description: "efgh", input_schema: { type: "object" } }],
    };
    const schemaLen = JSON.stringify({ type: "object" }).length;
    expect(estimateTokens(body)).toBe(Math.ceil((800 + 8 + schemaLen) / 4) + 1600);
    expect(estimateTokens({})).toBe(0);
  });
});
