// Shared types for the model proxy (docs/LLM_PROXY.md). The agent CLI always speaks the Anthropic Messages API;
// the proxy at /llm forwards it to the active provider: Anthropic-compatible as is, OpenAI-compatible translated.

export type ProviderKind = "anthropic" | "openai";

// $ per million tokens; null = unknown (runs show no cost)
export type Prices = { input: number; output: number; cacheRead: number; cacheWrite: number };

// Claude model family the CLI asked for -> the provider's model id
export type ModelMap = { opus: string; sonnet: string; haiku: string };

export type Provider = {
  id: number;
  name: string;
  kind: ProviderKind;
  // anthropic: root without /v1 (e.g. https://api.anthropic.com); openai: root including /v1 (e.g. https://api.openai.com/v1)
  baseUrl: string;
  // stored in the DB, never sent to the browser, the agent's env or transcripts
  apiKey: string;
  models: ModelMap;
  // anthropic only: how the key is sent
  authHeader: "x-api-key" | "bearer";
  // anthropic only: forward the CLI's anthropic-beta header (third-party endpoints often reject unknown betas)
  passBeta: boolean;
  // openai only: o-series / newer OpenAI models want max_completion_tokens
  maxTokensField: "max_tokens" | "max_completion_tokens";
  // cap on max_tokens sent upstream (null = pass the CLI's value)
  maxOutputTokens: number | null;
  // extra request headers (e.g. OpenRouter HTTP-Referer)
  headers: Record<string, string>;
  prices: Prices | null;
  createdAt: number;
  updatedAt: number;
};

// What the browser gets: no key, a hint instead
export type ProviderPublic = Omit<Provider, "apiKey"> & { hasKey: boolean; keyHint: string };

export type ProviderInput = Omit<Provider, "id" | "createdAt" | "updatedAt">;

export type Usage = {
  input_tokens: number;
  output_tokens: number;
  cache_read_input_tokens: number;
  cache_creation_input_tokens: number;
};

export const zeroUsage = (): Usage => ({ input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 });

// One agent run's tally, kept by the proxy while the run's session is open
export type SessionTally = {
  runId: number;
  providerId: number;
  usage: Usage;
  requests: number;
  errors: number;
  // null when the provider has no prices
  costUsd: number | null;
  // provider model ids actually used
  models: string[];
};

export type AnthropicErrorType =
  | "invalid_request_error"
  | "authentication_error"
  | "permission_error"
  | "not_found_error"
  | "request_too_large"
  | "rate_limit_error"
  | "api_error"
  | "overloaded_error";

export type AnthropicErrorBody = { type: "error"; error: { type: AnthropicErrorType; message: string } };

// Starting points for the provider form (providers.ts PRESETS); model ids left for the user
export type Preset = {
  id: string;
  name: string;
  kind: ProviderKind;
  baseUrl: string;
  authHeader?: "x-api-key" | "bearer";
  passBeta?: boolean;
  maxTokensField?: "max_tokens" | "max_completion_tokens";
  maxOutputTokens?: number | null;
  headers?: Record<string, string>;
  models?: Partial<ModelMap>;
  note?: string;
};
