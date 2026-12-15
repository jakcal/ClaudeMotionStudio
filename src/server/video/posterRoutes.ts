import { Hono } from "hono";
import { statSync } from "node:fs";
import { getVideo } from "./ledger";
import { posterFile, posterQueue } from "./poster";

// Mounted at /api/video/poster (before the /api/video router). GET /:id/:lang -> image/jpeg.
// Missing poster: a build is queued; we wait up to WAIT_MS (the mp4 path is ~0.1 s), else 503 + Retry-After
// and the card shows its fallback until a retry finds it. Browsers revalidate (no-cache) with the ETag.
export const poster = new Hono();

const WAIT_MS = 2500;

poster.get("/_queue", (c) => c.json(posterQueue()));

poster.get("/:id/:lang", async (c) => {
  const id = c.req.param("id");
  const lang = c.req.param("lang");
  if (!/^[a-z0-9][a-z0-9-]{0,63}$/i.test(id) || !/^[a-z]{2,3}(-[a-z0-9]{2,8})?$/i.test(lang)) return c.json({ error: "not found" }, 404);
  const v = getVideo(id);
  if (!v || !v.langs.includes(lang)) return c.json({ error: "not found" }, 404);
  let st = posterFile(id, lang);
  if (!st.path && st.pending) {
    await Promise.race([st.pending, Bun.sleep(WAIT_MS)]);
    st = posterFile(id, lang);
  }
  if (!st.path) {
    if (st.error === "no film") return c.json({ error: "no film" }, 404);
    return c.json({ error: st.error ?? "building" }, st.error ? 404 : 503, st.error ? {} : { "retry-after": "5" });
  }
  const s = statSync(st.path);
  const etag = `W/"${Math.round(s.mtimeMs).toString(36)}-${s.size.toString(36)}"`;
  const headers = { etag, "last-modified": new Date(s.mtimeMs).toUTCString(), "cache-control": "no-cache" };
  if (c.req.header("if-none-match") === etag) return new Response(null, { status: 304, headers });
  return new Response(Bun.file(st.path), { headers: { ...headers, "content-type": "image/jpeg" } });
});
