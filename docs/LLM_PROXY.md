# Model proxy (bring your own model)

The agent is always the Claude Code CLI. By default it uses the machine's Claude login, unchanged.
When Settings > Agent > Provider names a provider, each run talks to the studio's proxy at `/llm` instead:

```
claude CLI --(Anthropic Messages API, run token)--> studio /llm --(provider key)--> provider
```

- **Anthropic-compatible** providers (Anthropic API key, DeepSeek/Moonshot/z.ai Anthropic endpoints, OpenRouter's Anthropic API, Bedrock gateways…): forwarded as is, model rewritten.
- **OpenAI-compatible** providers (OpenAI, OpenRouter, Groq, Together, Ollama, LM Studio, vLLM…): translated to `/chat/completions` and back, streaming and tool calls included.

## Why a proxy and not env vars
The agent has Bash. A key in its environment can be printed (`env`) and lands in the model context and in run transcripts.
The agent gets only `ANTHROPIC_BASE_URL=http://127.0.0.1:<port>/llm` and a random per-run token, valid while the run lives.
Limit: the key is stored in `data/studio.db` (`llm_providers`), which an agent running as the same user could still read on purpose.

## Files and contracts
Shared types: `src/server/llm/types.ts`.

### `src/server/llm/openai.ts` (pure, no DB)
- `toOpenAIRequest(body: any, opts: { model: string; maxTokensField: "max_tokens" | "max_completion_tokens"; maxOutputTokens: number | null; stream: boolean }): any`
- `fromOpenAIResponse(res: any, model: string): any` -> Anthropic `message` object (id, type, role, model, content, stop_reason, stop_sequence, usage)
- `usageFromOpenAI(u: any): Usage`
- `estimateTokens(body: any): number` (count_tokens fallback for OpenAI providers, ~chars/4)

### `src/server/llm/openaiStream.ts` (pure)
- `openAIStreamToAnthropic(upstream: ReadableStream<Uint8Array>, opts: { model: string; onDone: (u: Usage, stopReason: string | null) => void }): ReadableStream<Uint8Array>`
  OpenAI SSE in, Anthropic SSE out (`message_start`, `content_block_start/delta/stop`, `message_delta`, `message_stop`, `ping`).

### `src/server/llm/errors.ts` (pure)
- `anthropicError(status: number, message: string): { status: number; body: AnthropicErrorBody }`
- `mapUpstreamError(status: number, bodyText: string): { status: number; body: AnthropicErrorBody }` (any upstream format -> Anthropic error, status kept so the CLI's retry logic works: 429 rate_limit, 529/503 overloaded, 401 authentication, 403 permission, 404 not_found, 413 request_too_large, 400/422 invalid_request, other 5xx api_error)

### `src/server/llm/providers.ts` (DB)
- table `llm_providers` (migration `drizzle/0007_llm_providers.sql`), JSON columns for models/headers/prices
- `listProviders(): Provider[]`, `getProvider(id): Provider | null`, `createProvider(input): Provider`, `updateProvider(id, patch): Provider` (empty/missing apiKey keeps the old one, `clearKey: true` empties it), `deleteProvider(id)`, `toPublic(p): ProviderPublic` (keyHint = first 3 + "…" + last 4 chars; "…" for keys of 10 chars or less)
- zod: `providerInputSchema` (POST: name, kind, baseUrl required; http(s) URL, trailing slash stripped), `providerPatchSchema` (partial + `clearKey`). OpenAI kind needs the sonnet or opus model set.
- `activeProvider(): Provider | null` = `getSettings().agent_provider` (0 = Claude login)
- `modelFor(p, requested: string): string` = family of the requested Claude id (`opus` / `sonnet` / `haiku` substring; unknown -> sonnet), empty map entry falls back to sonnet, then opus
- `PRESETS: Preset[]` (type in types.ts): base URL + kind starting points for the UI (models left for the user)
- `modelFor`: no model set at all (anthropic kind) = the requested id as is

### `src/server/llm/proxy.ts` (Hono app mounted at `/llm`)
- `POST /llm/v1/messages`, `POST /llm/v1/messages/count_tokens`, `GET /llm/v1/models`
- Accepts only a loopback socket and a live run token (`x-api-key` or `Authorization: Bearer`); anything else 401 in Anthropic error format.
- `openSession(runId: number, providerId: number): { token: string; baseUrl: string }`
- `sessionTally(runId: number): SessionTally | null` (live, for the runs page)
- `closeSession(runId: number): SessionTally | null` (final; token dead after)
- `agentEnv(session: { token: string; baseUrl: string }): { env: Record<string, string>; stripEnv: string[] }`: env overlay for the CLI (`ANTHROPIC_BASE_URL`, `ANTHROPIC_AUTH_TOKEN`, `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1`, …) and the list of inherited keys to delete (`ANTHROPIC_API_KEY`, `CLAUDE_CODE_OAUTH_TOKEN`, `ANTHROPIC_MODEL`, `ANTHROPIC_DEFAULT_*`, `CLAUDE_CODE_USE_BEDROCK/VERTEX`) as `stripEnv: string[]`
- `handleMessages(p, "messages" | "count_tokens", body, { header, signal, label, onDone? }): Promise<Response>`: the one code path (routes and testProvider)
- Timeouts: response headers within 60 s (streams) / 600 s (non-stream: servers send headers when done), then no limit; client abort cancels the upstream fetch; `server.timeout(req, 0)` lifts Bun's idleTimeout for /llm. Unreachable/timeout -> 529 overloaded_error (the CLI retries). One console line per request (run, model, status, ms, tokens), never keys or text.
- `testProvider(p: Provider): Promise<{ ok: boolean; latencyMs: number; text: string | null; toolCall: boolean; model: string; error: string | null }>`: one tiny request with one tool, through the same code path as runs.

### API `src/server/llm/routes.ts` (mounted at `/api/llm`)
- `GET /api/llm/providers` -> `{ providers: ProviderPublic[], active: number, presets: Preset[] }`
- `POST /api/llm/providers` (ProviderInput, apiKey may be "" for keyless local servers) -> `ProviderPublic`
- `PUT /api/llm/providers/:id` (partial; apiKey "" or missing = keep; `clearKey: true` = remove the key, for keyless local servers) -> `ProviderPublic`
- `DELETE /api/llm/providers/:id` (if active: agent_provider back to 0) -> `{ ok: true }`
- `POST /api/llm/providers/:id/test` -> testProvider result (200 with `ok: false` when the provider fails; ok = the model called the tool)
- Errors: `{ error: string }` with 400 (validation) or 404 (unknown id)
- Active provider: `PUT /api/settings { agent_provider: <id | 0> }` (settings key `agent_provider`, int >= 0, default 0; an id with no provider -> 400)

### Runner (`src/server/video/runner.ts`)
- Provider active: `openSession` before spawn, env = `spawnEnv()` minus `stripEnv` plus the overlay; `--model` stays `opus`/`sonnet` (the proxy maps the family).
- `runs.model` = `"<provider name>/<provider model>"`; cost = proxy tally (`costUsd`, null without prices), never the CLI's `total_cost_usd` (Claude list prices). `closeSession` in finish and in `killVideoChild`.
- Live card / runs page: `sessionTally(runId)` for tokens and cost while running.
