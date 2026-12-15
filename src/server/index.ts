import { Hono } from "hono";
import { serveStatic } from "hono/bun";
import { migrate } from "drizzle-orm/bun-sqlite/migrator";
import { resolve } from "node:path";
import { env } from "./env";
import { db } from "./db/client";
import { getSettings, updateSettings, settingsSchema, ensureNtfyTopic } from "./settings";
import { appUrl, sendNtfy } from "./notify";
import { access, describeAccess } from "./auth";
import { video } from "./video/routes";
import { poster } from "./video/posterRoutes";
import { warmPosters } from "./video/poster";
import { killVideoChild } from "./video/runner";
import { ensureLanguages } from "./video/languages";
import { ensureMusic } from "./video/music";
import { ensureSfx } from "./video/sfx";
import { sfxRoutes } from "./video/sfxRoutes";
import { vfxRoutes } from "./video/vfxRoutes";
import { startLoop, stopLoop } from "./loop";
import { storage } from "./video/storageRoutes";
import { runs } from "./video/runsRoutes";
import { startStorageLoop, stopStorageLoop } from "./video/storage";
import { proxy as llm } from "./llm/proxy";
import { llmRoutes } from "./llm/routes";
import { getProvider } from "./llm/providers";

const app = new Hono();

app.onError((err, c) => {
  console.error(err);
  return c.json({ error: err.message }, 500);
});

// every route (API, UI, film files, downloads): see auth.ts
app.use("*", access);

// posters first: /api/video/:id/... would catch them
app.route("/api/video/poster", poster);
app.route("/api/video/sfx", sfxRoutes);
app.route("/api/video/vfx", vfxRoutes);
app.route("/api/video", video);
app.route("/api/storage", storage);
app.route("/api/runs", runs);
// model proxy for agent runs (loopback + run token, docs/LLM_PROXY.md) and its settings API
app.route("/llm", llm);
app.route("/api/llm", llmRoutes);

app.get("/api/settings", (c) => {
  const s = getSettings();
  return c.json({ ...s, app_url_effective: appUrl(s) });
});

app.put("/api/settings", async (c) => {
  const body = await c.req.json();
  delete body.app_url_effective;
  const parsed = settingsSchema.partial().safeParse(body);
  if (!parsed.success) return c.json({ error: parsed.error.message }, 400);
  if (parsed.data.agent_provider && !getProvider(parsed.data.agent_provider)) return c.json({ error: "agent_provider: no such provider" }, 400);
  return c.json(updateSettings(parsed.data));
});

app.post("/api/notify/test", async (c) => {
  const s = getSettings();
  const r = await sendNtfy(s, { title: "ClaudeMotionStudio test notification", click: `${appUrl(s)}/#/`, tags: ["white_check_mark"] });
  return r.ok ? c.json({ ok: true }) : c.json({ error: r.error }, 502);
});

if (env.prod) {
  const dist = resolve(env.root, "dist");
  app.use("/assets/*", serveStatic({ root: dist }));
  app.use("/*", serveStatic({ root: dist }));
  app.get("*", serveStatic({ path: resolve(dist, "index.html") }));
}

migrate(db, { migrationsFolder: resolve(env.root, "drizzle") });
ensureNtfyTopic();
ensureLanguages();
await ensureMusic();
await ensureSfx().catch((e) => console.error("sfx seed:", e));
startLoop();
startStorageLoop();
// build missing card posters in the background, one at a time
setTimeout(() => warmPosters(), 30_000);

const server = Bun.serve({ port: env.port, hostname: env.host, fetch: app.fetch, idleTimeout: 60 });
console.log(`ClaudeMotionStudio on http://${env.host}:${server.port} (${env.prod ? "prod" : "dev"}), ${describeAccess()}`);

const shutdown = () => {
  stopLoop();
  stopStorageLoop();
  killVideoChild();
  server.stop();
  process.exit(0);
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
process.on("unhandledRejection", (e) => console.error("unhandledRejection", e));
process.on("uncaughtException", (e) => console.error("uncaughtException", e));
