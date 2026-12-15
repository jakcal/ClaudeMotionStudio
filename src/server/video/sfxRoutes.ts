// SFX library API (src/server/video/sfx.ts), mounted at /api/video/sfx before the video router.
import { Hono } from "hono";
import { existsSync, rmSync } from "node:fs";
import { resolve } from "node:path";
import { addSfx, deleteSfx, getSfx, listSfx, seedSfx, sfxDir, sfxFile, sfxUsage, SFX_SEED, updateSfx } from "./sfx";
import { peaks } from "./timeline";
import { freesoundKey, freesoundSearch, importSfx, mixkitBrowse, mixkitCategories } from "./sources";

export const sfxRoutes = new Hono();

sfxRoutes.get("/", async (c) => {
  const used = sfxUsage();
  const rows = await Promise.all(
    listSfx().map(async (s) => {
      const w = await peaks(sfxFile(s.id), 96).catch(() => null);
      return { ...s, films: used[s.id]?.length ?? 0, usedIn: (used[s.id] ?? []).slice(0, 12), wave: w?.peaks ?? [], cue: `sfx:${s.id}` };
    }),
  );
  return c.json({ sounds: rows, seedMissing: SFX_SEED.filter((s) => !existsSync(sfxFile(s.id))).length });
});

// download the Mixkit starter sounds that are missing (fresh installs: data/ is not in git)
sfxRoutes.post("/seed", async (c) => c.json(await seedSfx()));

// Online sources: Mixkit categories (no key) and Freesound search (FREESOUND_API_KEY, CC0 only).
sfxRoutes.get("/sources", async (c) => {
  const categories = await mixkitCategories("sfx").catch(() => []);
  return c.json({ freesound: !!freesoundKey(), categories });
});

sfxRoutes.get("/browse", async (c) => {
  const page = Number(c.req.query("page") ?? 1);
  try {
    const sources = new Set(listSfx().map((s) => s.source ?? ""));
    const items = c.req.query("source") === "freesound"
      ? await freesoundSearch(c.req.query("q") ?? "", page)
      : await mixkitBrowse("sfx", c.req.query("category") ?? "", page);
    const tag = (i: { source: string; id: number }) => `${i.source === "freesound" ? "Freesound" : "Mixkit"} #${i.id} `;
    return c.json(items.map((i) => ({ ...i, inLibrary: [...sources].some((s) => s.startsWith(tag(i)) || s === tag(i).trim()) })));
  } catch (e) {
    return c.json({ error: (e as Error).message }, 502);
  }
});

sfxRoutes.post("/import", async (c) => {
  type B = { source?: string; id?: number; name?: string; tags?: string; as?: string };
  const b = await c.req.json<B>().catch(() => ({}) as B);
  try {
    return c.json(await importSfx({ source: b.source === "freesound" ? "freesound" : "mixkit", id: Number(b.id), name: b.name, tags: b.tags, as: b.as }));
  } catch (e) {
    return c.json({ error: (e as Error).message }, 400);
  }
});

sfxRoutes.post("/", async (c) => {
  const body = await c.req.parseBody();
  const file = body.file;
  if (!(file instanceof File)) return c.json({ error: "no file" }, 400);
  if (!/\.(mp3|m4a|wav|aac|ogg)$/i.test(file.name)) return c.json({ error: "mp3, m4a, wav, aac or ogg" }, 400);
  if (file.size > 8 * 1024 * 1024) return c.json({ error: "over 8 MB" }, 400);
  const tmp = resolve(sfxDir(), `.upload-${Date.now()}`);
  await Bun.write(tmp, file);
  try {
    const num = (k: string) => (typeof body[k] === "string" && body[k] !== "" && Number.isFinite(Number(body[k])) ? Number(body[k]) : null);
    const s = await addSfx(tmp, {
      name: String(body.name || file.name.replace(/\.[a-z0-9]+$/i, "")),
      tags: typeof body.tags === "string" ? body.tags : "",
      peak: num("peak"),
      gain: num("gain"),
      source: typeof body.source === "string" && body.source ? body.source : "uploaded",
    });
    return c.json(s);
  } catch (e) {
    return c.json({ error: (e as Error).message }, 400);
  } finally {
    rmSync(tmp, { force: true });
  }
});

sfxRoutes.put("/:sid", async (c) => {
  const b = await c.req.json<{ name?: string; tags?: string; peak?: number; gain?: number; source?: string | null; enabled?: boolean }>();
  try {
    return c.json(updateSfx(c.req.param("sid"), b));
  } catch (e) {
    return c.json({ error: (e as Error).message }, 400);
  }
});

sfxRoutes.delete("/:sid", (c) => {
  try {
    deleteSfx(c.req.param("sid"));
    return c.json({ ok: true });
  } catch (e) {
    return c.json({ error: `in use: ${(e as Error).message}` }, 409);
  }
});

sfxRoutes.get("/:sid/file", (c) => {
  const s = getSfx(c.req.param("sid"));
  if (!s || !existsSync(sfxFile(s.id))) return c.json({ error: "not found" }, 404);
  return new Response(Bun.file(sfxFile(s.id)), { headers: { "content-type": "audio/mpeg", "cache-control": "no-cache" } });
});
