// VFX catalog API (src/server/video/vfx.ts), mounted at /api/video/vfx before the video router.
// Previews are served as one self-contained HTML (core, effect and harness inlined) with a CSP sandbox:
// they run in an opaque origin (the page's iframes add sandbox="allow-scripts" too), so effect code, including
// drafts the agent wrote, can't call the studio's API.
import { Hono } from "hono";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { approveDraft, catalog, discardDraft, draftsDir, listDrafts, posterFor, VFX_DIR, vfxUsage } from "./vfx";
import { ID_RE, SHAPES, VFX_TYPES } from "../../../pipeline/render/vfx";
import { listProjects } from "./ledger";

export const vfxRoutes = new Hono();

vfxRoutes.get("/", (c) => {
  const used = vfxUsage();
  const projects = listProjects();
  const pinnedBy = (id: string) => projects.filter((p) => (p.vfx ?? []).includes(id)).map((p) => p.name);
  return c.json({
    types: VFX_TYPES,
    shapes: SHAPES,
    effects: catalog().map((m) => ({ ...m, used: used[m.id] ?? { films: 0, videos: 0, projects: {} }, pinnedBy: pinnedBy(m.id) })),
    drafts: listDrafts(),
    projects: projects.map((p) => ({ id: p.id, name: p.name })),
  });
});

function previewHtml(id: string, draft: boolean): string | null {
  const dir = resolve(draft ? draftsDir() : VFX_DIR, id);
  if (!ID_RE.test(id) || !existsSync(resolve(dir, "preview.html"))) return null;
  const files: Record<string, string> = {
    "../_core.js": resolve(VFX_DIR, "_core.js"),
    "../_preview.js": resolve(VFX_DIR, "_preview.js"),
    "./effect.js": resolve(dir, "effect.js"),
    "effect.js": resolve(dir, "effect.js"),
  };
  return readFileSync(resolve(dir, "preview.html"), "utf8").replace(/<script\s+src="([^"]+)"\s*><\/script>/g, (m, src: string) => {
    const f = files[src];
    return f && existsSync(f) ? `<script>\n${readFileSync(f, "utf8").replace(/<\/script/gi, "<\\/script")}\n</script>` : m;
  });
}

const SANDBOX = { "content-type": "text/html; charset=utf-8", "content-security-policy": "sandbox allow-scripts", "cache-control": "no-cache" };

vfxRoutes.get("/:id/preview", (c) => {
  const html = previewHtml(c.req.param("id"), c.req.query("draft") === "1");
  return html ? new Response(html, { headers: SANDBOX }) : c.json({ error: "not found" }, 404);
});

vfxRoutes.get("/:id/poster", async (c) => {
  const f = await posterFor(c.req.param("id"), c.req.query("draft") === "1");
  if (!f) return c.json({ error: "no poster" }, 404);
  return new Response(Bun.file(f), { headers: { "content-type": "image/jpeg", "cache-control": "max-age=3600" } });
});

vfxRoutes.get("/:id/source", (c) => {
  const id = c.req.param("id");
  const dir = resolve(c.req.query("draft") === "1" ? draftsDir() : VFX_DIR, id);
  if (!ID_RE.test(id) || !existsSync(resolve(dir, "effect.js"))) return c.json({ error: "not found" }, 404);
  return c.text(readFileSync(resolve(dir, "effect.js"), "utf8"));
});

vfxRoutes.post("/drafts/:id/approve", async (c) => {
  try {
    return c.json(await approveDraft(c.req.param("id")));
  } catch (e) {
    return c.json({ error: (e as Error).message }, 400);
  }
});

vfxRoutes.delete("/drafts/:id", (c) => {
  try {
    discardDraft(c.req.param("id"));
    return c.json({ ok: true });
  } catch (e) {
    return c.json({ error: (e as Error).message }, 400);
  }
});
