// Chromium (Playwright, headless) on a film folder served on a free port.
// Same capture as the old render.py: CDP Page.captureScreenshot on the cached #stage clip, no rAF wait.
import { resolve, sep } from "node:path";
import { chromium, type Browser, type CDPSession, type Page } from "playwright";

// Serve THIS film's folder on a free port (a shared fixed port once rendered the wrong film).
export function serve(dir: string) {
  const root = resolve(dir);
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
      if (!(await f.exists())) return new Response("not found", { status: 404 });
      return new Response(f);
    },
  });
  return { url: `http://127.0.0.1:${server.port}/film.html?render=1`, stop: () => server.stop(true) };
}

export function launchArgs(extra: string[] = []) {
  const a = ["--autoplay-policy=no-user-gesture-required", ...extra];
  // headless WebGL renders black without SwiftShader/ANGLE
  if (process.env.WEBGL) a.push("--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist");
  return a;
}

export const launch = (extra: string[] = []) => chromium.launch({ args: launchArgs(extra) });

export type FilmPage = { browser: Browser; page: Page; errs: string[] };

export async function openPage(url: string, W: number, H: number, opts: { extraArgs?: string[]; readyTimeout?: number; browser?: Browser } = {}): Promise<FilmPage> {
  const browser = opts.browser ?? (await launch(opts.extraArgs));
  const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
  const errs: string[] = [];
  page.on("pageerror", (e) => errs.push(String(e.message ?? e)));
  page.on("console", (m) => {
    if (m.type() === "error" || m.type() === "warning") errs.push(`console: ${m.text()}`);
  });
  await page.goto(url);
  await page.waitForFunction("window.ready === true", null, { timeout: opts.readyTimeout ?? 120_000 });
  await page.evaluate("document.fonts.ready");
  // freeze anything that would run on the wall clock (stray CSS animations/transitions, Web Animations)
  await page.addStyleTag({ content: "*,*::before,*::after{transition:none!important;caret-color:transparent!important}" });
  await page.evaluate("document.getAnimations().forEach(a => a.pause())");
  return { browser, page, errs };
}

type Clip = { x: number; y: number; width: number; height: number };
const cdpCache = new WeakMap<Page, { cdp: CDPSession; clip: Clip }>();

// seek(t) styles the frame synchronously (awaited if it returns a promise); captureScreenshot
// forces a fresh frame, so no rAF wait is needed (measured pixel-identical, 125 -> 75 ms)
export async function shot(page: Page, t: number, fmt: "png" | "jpeg" = "png", scale = 1): Promise<Buffer> {
  await page.evaluate(`window.seek(${t})`);
  let c = cdpCache.get(page);
  if (!c) {
    const r = (await page.evaluate("(() => { const r = document.querySelector('#stage').getBoundingClientRect(); return [r.x, r.y, r.width, r.height] })()")) as number[];
    c = { cdp: await page.context().newCDPSession(page), clip: { x: r[0]!, y: r[1]!, width: r[2]!, height: r[3]! } };
    cdpCache.set(page, c);
  }
  const o: Record<string, unknown> = { format: fmt, clip: { ...c.clip, scale }, optimizeForSpeed: true, captureBeyondViewport: false };
  if (fmt === "jpeg") o.quality = 95;
  const res = (await c.cdp.send("Page.captureScreenshot", o as never)) as { data: string };
  return Buffer.from(res.data, "base64");
}
