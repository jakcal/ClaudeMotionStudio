// VFX catalog (pipeline/vfx/<id>/{effect.js, meta.json, preview.html}): reusable seek-driven effects.
//   bun pipeline/render.ts <film dir> vfx-inline      inline _core.js + the effects SPEC.vfx lists into film.html
//   bun pipeline/render.ts vfx list                    the catalog (JSON)
//   bun pipeline/render.ts vfx check [id ...] [--dir d] static rules + each preview in Chromium (errors, determinism)
//   bun pipeline/render.ts vfx probe <id> [out.png]    6 stills of the preview in one strip (default /tmp/vfx-<id>.png)
//   bun pipeline/render.ts vfx poster <id> <out.jpg> [width]   one JPEG of the preview at meta.preview.posterAt
// Effects are looked up in <film>/vfx/<id>/ first (an effect the agent wrote for this film), then the catalog.
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { resolve, sep } from "node:path";
import { tmpdir } from "node:os";
import { ROOT, bin, parseSpec } from "./film";

export const VFX_DIR = resolve(ROOT, "pipeline/vfx");
export const VFX_TYPES = ["text", "transition", "ui", "depth", "camera", "layout"] as const;
export const SHAPES = ["9:16", "4:5", "1:1", "16:9"] as const;
export const ID_RE = /^[a-z][a-z0-9-]{1,40}$/;

export type VfxParam = { name: string; type: string; default?: unknown; doc: string };
export type VfxMeta = {
  id: string;
  name: string;
  type: (typeof VFX_TYPES)[number];
  purpose: string;
  shapes: string[];
  hook?: boolean;
  api: string;
  params: VfxParam[];
  usage: string;
  preview: { T: number; W: number; H: number; posterAt: number };
  source?: string;
};

const BANNED: [RegExp, string][] = [
  [/Math\.random/, "Math.random (use VFX.util.prng(seed))"],
  [/Date\.now|new Date\b/, "Date (use t)"],
  [/performance\.now/, "performance.now (use t)"],
  [/requestAnimationFrame/, "requestAnimationFrame (the film's seek(t) drives everything)"],
  [/setTimeout|setInterval/, "timers"],
  [/transition\s*:\s*(?!none)/, "CSS transitions"],
  [/animation\s*:\s*(?!none)|@keyframes/, "CSS animations"],
  [/\/\*SPEC\*\/|const SPEC\s*=/, "a SPEC block"],
  [/<\/script/i, "</script> inside the code"],
];

// Static rules for an effect.js; returns problems (empty = ok).
export function lintEffect(id: string, code: string): string[] {
  const errs: string[] = [];
  const body = code.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
  for (const [re, what] of BANNED) if (re.test(body)) errs.push(`${id}: uses ${what}`);
  if (!new RegExp(`VFX\\.register\\(\\s*["']${id}["']`).test(code)) errs.push(`${id}: effect.js must call VFX.register("${id}", …)`);
  return errs;
}

export function lintMeta(id: string, m: Partial<VfxMeta>): string[] {
  const errs: string[] = [];
  if (m.id !== id) errs.push(`${id}: meta.id must be "${id}"`);
  if (!m.name) errs.push(`${id}: meta.name`);
  if (!VFX_TYPES.includes(m.type as never)) errs.push(`${id}: meta.type one of ${VFX_TYPES.join(", ")}`);
  if (!m.purpose) errs.push(`${id}: meta.purpose`);
  if (!Array.isArray(m.shapes) || !m.shapes.length || m.shapes.some((s) => !SHAPES.includes(s as never))) errs.push(`${id}: meta.shapes from ${SHAPES.join(", ")}`);
  if (!m.api) errs.push(`${id}: meta.api`);
  if (!Array.isArray(m.params)) errs.push(`${id}: meta.params`);
  if (!m.usage) errs.push(`${id}: meta.usage`);
  const p = m.preview;
  if (!p || !(p.T > 0) || !(p.W > 0) || !(p.H > 0) || !(p.posterAt >= 0)) errs.push(`${id}: meta.preview {T, W, H, posterAt}`);
  return errs;
}

export function effectDirs(root = VFX_DIR): string[] {
  if (!existsSync(root)) return [];
  return readdirSync(root, { withFileTypes: true })
    .filter((d) => d.isDirectory() && ID_RE.test(d.name) && existsSync(resolve(root, d.name, "meta.json")))
    .map((d) => d.name)
    .sort();
}

export function readMeta(dir: string): VfxMeta {
  return JSON.parse(readFileSync(resolve(dir, "meta.json"), "utf8")) as VfxMeta;
}

export function listEffects(root = VFX_DIR): VfxMeta[] {
  const out: VfxMeta[] = [];
  for (const id of effectDirs(root)) {
    try {
      out.push(readMeta(resolve(root, id)));
    } catch {}
  }
  return out;
}

// ---- inline into a film ----
const BEGIN = "<script id=\"vfx\">";
const BLOCK_RE = /<script id="vfx">[\s\S]*?\/\*VFX:END\*\/\s*<\/script>\n?/;

function effectFile(film: string, id: string) {
  const own = resolve(film, "vfx", id, "effect.js");
  if (existsSync(own)) return own;
  const cat = resolve(VFX_DIR, id, "effect.js");
  return existsSync(cat) ? cat : null;
}

export function inlineVfx(film: string, log = console.log): number {
  const path = resolve(film, "film.html");
  const html = readFileSync(path, "utf8");
  const spec = parseSpec(html);
  if (!spec) throw new Error("no SPEC block");
  const ids = Array.isArray(spec.vfx) ? (spec.vfx as unknown[]).filter((x): x is string => typeof x === "string") : [];
  let next: string;
  if (!ids.length) {
    next = html.replace(BLOCK_RE, "");
    log("SPEC.vfx is empty: removed the inlined block (if any)");
  } else {
    const parts = [readFileSync(resolve(VFX_DIR, "_core.js"), "utf8").trim()];
    for (const id of ids) {
      if (!ID_RE.test(id)) throw new Error(`bad effect id "${id}"`);
      const f = effectFile(film, id);
      if (!f) throw new Error(`no effect "${id}" (catalog: bun pipeline/render.ts vfx list; own: ${film}/vfx/${id}/effect.js)`);
      const code = readFileSync(f, "utf8");
      const errs = lintEffect(id, code);
      if (errs.length) throw new Error(errs.join("\n"));
      parts.push(`/*VFX:${id}*/\n${code.trim()}`);
    }
    const block = `${BEGIN}/*VFX:BEGIN ${ids.join(",")}*/\n${parts.join("\n\n")}\n/*VFX:END*/</script>\n`;
    if (BLOCK_RE.test(html)) next = html.replace(BLOCK_RE, () => block);
    else {
      // before the film's own script (the one holding /*SPEC*/)
      const at = html.lastIndexOf("<script", html.indexOf("/*SPEC*/"));
      if (at < 0) throw new Error("no <script> holding /*SPEC*/");
      next = html.slice(0, at) + block + html.slice(at);
    }
    log(`inlined ${ids.length} effect(s): ${ids.join(", ")}`);
  }
  if (parseSpec(next) === null) throw new Error("inlining broke the SPEC block (not written)");
  writeFileSync(path, next);
  return ids.length;
}

// ---- previews in Chromium ----
function serveDir(root: string) {
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(req) {
      let path: string;
      try {
        path = decodeURIComponent(new URL(req.url).pathname);
      } catch {
        return new Response("bad path", { status: 400 });
      }
      const file = resolve(root, `.${path}`);
      if (file !== root && !file.startsWith(root + sep)) return new Response("not found", { status: 404 });
      const f = Bun.file(file);
      return (await f.exists()) ? new Response(f) : new Response("not found", { status: 404 });
    },
  });
  return { base: `http://127.0.0.1:${server.port}`, stop: () => server.stop(true) };
}

// A draft folder holds one effect; the catalog many. Previews load ../_core.js and ../_preview.js:
// drafts get them from the catalog through a merged root.
function previewRoot(dir: string, id: string) {
  if (resolve(dir) === VFX_DIR) return { root: VFX_DIR, cleanup: () => {} };
  const tmp = resolve(tmpdir(), `vfx-root-${process.pid}-${id}`);
  rmSync(tmp, { recursive: true, force: true });
  mkdirSync(resolve(tmp, id), { recursive: true });
  for (const f of ["_core.js", "_preview.js"]) writeFileSync(resolve(tmp, f), readFileSync(resolve(VFX_DIR, f)));
  for (const f of readdirSync(resolve(dir, id))) writeFileSync(resolve(tmp, id, f), readFileSync(resolve(dir, id, f)));
  return { root: tmp, cleanup: () => rmSync(tmp, { recursive: true, force: true }) };
}

export async function checkEffects(ids: string[], dir = VFX_DIR, log = console.log): Promise<number> {
  const { launch, openPage, shot } = await import("./browser");
  const all = effectDirs(dir);
  const list = ids.length ? ids : all;
  let bad = 0;
  const browser = await launch(["--mute-audio"]);
  try {
    for (const id of list) {
      const errs: string[] = [];
      const d = resolve(dir, id);
      let meta: VfxMeta | null = null;
      for (const f of ["effect.js", "meta.json", "preview.html"]) if (!existsSync(resolve(d, f))) errs.push(`${id}: missing ${f}`);
      if (!errs.length) {
        try {
          meta = readMeta(d);
          errs.push(...lintMeta(id, meta));
        } catch (e) {
          errs.push(`${id}: meta.json: ${(e as Error).message}`);
        }
        errs.push(...lintEffect(id, readFileSync(resolve(d, "effect.js"), "utf8")));
      }
      if (!errs.length && meta) {
        const pr = previewRoot(dir, id);
        const srv = serveDir(pr.root);
        try {
          const { page, errs: pageErrs } = await openPage(`${srv.base}/${id}/preview.html?render=1`, meta.preview.W, meta.preview.H, { browser, readyTimeout: 20_000 });
          const has = await page.evaluate(`!!(window.VFX && window.VFX.__reg && window.VFX.__reg[${JSON.stringify(id)}])`);
          if (!has) errs.push(`${id}: preview did not register the effect`);
          const T = meta.preview.T;
          const times = [0.05, T * 0.25, T * 0.5, meta.preview.posterAt, T * 0.8, T - 0.05];
          const first = new Map<number, string>();
          for (const t of times) first.set(t, Bun.hash(await shot(page, t)).toString(16));
          for (const t of [...times].reverse()) {
            if (Bun.hash(await shot(page, t)).toString(16) !== first.get(t)) errs.push(`${id}: not deterministic at t=${t.toFixed(2)} (seek order changes the frame)`);
          }
          if (new Set(first.values()).size < 3) errs.push(`${id}: preview barely changes over its loop`);
          errs.push(...pageErrs.map((e) => `${id}: ${e}`));
          await page.close();
        } catch (e) {
          errs.push(`${id}: ${(e as Error).message.split("\n")[0]}`);
        } finally {
          srv.stop();
          pr.cleanup();
        }
      }
      if (errs.length) {
        bad++;
        for (const e of errs) log(`FAIL ${e}`);
      } else log(`ok   ${id}`);
    }
  } finally {
    await browser.close().catch(() => {});
  }
  log(bad ? `VFX CHECK FAIL: ${bad} of ${list.length}` : `VFX CHECK PASS: ${list.length}`);
  return bad ? 1 : 0;
}

export async function vfxStill(id: string, outFile: string, opts: { width?: number; times?: number[]; dir?: string } = {}) {
  const { launch, openPage, shot } = await import("./browser");
  const dir = opts.dir ?? VFX_DIR;
  const meta = readMeta(resolve(dir, id));
  const times = opts.times ?? [meta.preview.posterAt];
  const width = opts.width ?? (times.length > 1 ? 360 : 540);
  const pr = previewRoot(dir, id);
  const srv = serveDir(pr.root);
  const browser = await launch(["--mute-audio"]);
  const tmp = resolve(tmpdir(), `vfx-still-${process.pid}-${id}`);
  try {
    const { page } = await openPage(`${srv.base}/${id}/preview.html?render=1`, meta.preview.W, meta.preview.H, { browser, readyTimeout: 20_000 });
    const scale = width / meta.preview.W;
    if (times.length === 1) {
      await Bun.write(outFile, await shot(page, times[0]!, "jpeg", scale));
      return;
    }
    mkdirSync(tmp, { recursive: true });
    for (const [i, t] of times.entries()) await Bun.write(resolve(tmp, `${i}.png`), await shot(page, t, "png", scale));
    const p = Bun.spawn([bin("ffmpeg"), "-v", "error", "-y", "-i", resolve(tmp, "%d.png"), "-vf", `tile=${times.length}x1:padding=8:color=white`, "-frames:v", "1", outFile], { stderr: "pipe" });
    if ((await p.exited) !== 0) throw new Error(await new Response(p.stderr).text());
  } finally {
    rmSync(tmp, { recursive: true, force: true });
    await browser.close().catch(() => {});
    srv.stop();
    pr.cleanup();
  }
}

export async function vfxMain(args: string[]): Promise<number> {
  const [sub, ...rest] = args;
  const dirAt = rest.indexOf("--dir");
  const dir = dirAt >= 0 ? resolve(rest[dirAt + 1]!) : VFX_DIR;
  const pos = dirAt >= 0 ? rest.filter((_, i) => i !== dirAt && i !== dirAt + 1) : rest;
  if (sub === "list") {
    console.log(JSON.stringify(listEffects(dir), null, 2));
    return 0;
  }
  if (sub === "check") return checkEffects(pos, dir);
  if (sub === "probe" && pos[0]) {
    const meta = readMeta(resolve(dir, pos[0]));
    const T = meta.preview.T;
    const out = resolve(pos[1] ?? resolve(tmpdir(), `vfx-${pos[0]}.png`));
    await vfxStill(pos[0], out, { dir, times: [0.05, T / 6, (2 * T) / 6, (3 * T) / 6, (4 * T) / 6, (5 * T) / 6] });
    console.log(out);
    return 0;
  }
  if (sub === "poster" && pos[0] && pos[1]) {
    await vfxStill(pos[0], resolve(pos[1]), { dir, width: pos[2] ? Number(pos[2]) : 540 });
    return 0;
  }
  console.error("usage: bun pipeline/render.ts vfx list | check [id ...] | probe <id> [out.png] | poster <id> <out.jpg> [width]  [--dir <catalog dir>]");
  return 2;
}
