// /api/llm: model providers for the agent (docs/LLM_PROXY.md). Never returns a key.
import { Hono } from "hono";
import { getSettings, updateSettings } from "../settings";
import {
  PRESETS,
  createProvider,
  deleteProvider,
  getProvider,
  listProviders,
  providerInputSchema,
  providerPatchSchema,
  toPublic,
  updateProvider,
} from "./providers";
import { testProvider } from "./proxy";

export const llmRoutes = new Hono();

const issues = (e: { issues: { path: PropertyKey[]; message: string }[] }) =>
  e.issues.map((i) => (i.path.length ? `${i.path.join(".")}: ${i.message}` : i.message)).join("; ");

function idOf(raw: string) {
  const id = Number(raw);
  return Number.isInteger(id) && id > 0 ? id : null;
}

async function jsonBody(c: { req: { json: () => Promise<unknown> } }) {
  try {
    return await c.req.json();
  } catch {
    return undefined;
  }
}

llmRoutes.get("/providers", (c) =>
  c.json({ providers: listProviders().map(toPublic), active: getSettings().agent_provider, presets: PRESETS }),
);

llmRoutes.post("/providers", async (c) => {
  const parsed = providerInputSchema.safeParse(await jsonBody(c));
  if (!parsed.success) return c.json({ error: issues(parsed.error) }, 400);
  try {
    return c.json(toPublic(createProvider(parsed.data)));
  } catch (e: any) {
    return c.json({ error: e?.issues ? issues(e) : String(e?.message ?? e) }, 400);
  }
});

llmRoutes.put("/providers/:id", async (c) => {
  const id = idOf(c.req.param("id"));
  if (!id || !getProvider(id)) return c.json({ error: "provider not found" }, 404);
  const parsed = providerPatchSchema.safeParse(await jsonBody(c));
  if (!parsed.success) return c.json({ error: issues(parsed.error) }, 400);
  try {
    return c.json(toPublic(updateProvider(id, parsed.data)));
  } catch (e: any) {
    return c.json({ error: e?.issues ? issues(e) : String(e?.message ?? e) }, 400);
  }
});

llmRoutes.delete("/providers/:id", (c) => {
  const id = idOf(c.req.param("id"));
  if (!id || !getProvider(id)) return c.json({ error: "provider not found" }, 404);
  // running agent keeps its session (provider snapshot) until it ends
  if (getSettings().agent_provider === id) updateSettings({ agent_provider: 0 });
  deleteProvider(id);
  return c.json({ ok: true });
});

// 200 with ok:false when the provider fails: the result is the answer
llmRoutes.post("/providers/:id/test", async (c) => {
  const id = idOf(c.req.param("id"));
  const p = id ? getProvider(id) : null;
  if (!p) return c.json({ error: "provider not found" }, 404);
  return c.json(await testProvider(p));
});
