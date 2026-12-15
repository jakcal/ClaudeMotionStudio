#!/usr/bin/env bun
// The film renderer. Renders any film folder (film.html with its SPEC block + assets/vo.mp3 + assets/music.mp3).
//   bun pipeline/render.ts <film dir> final <name>     audio + K parallel motion-blur chunks (auto from CPU cores, RENDER_WORKERS overrides) + BT.709 mux -> out/<name>.mp4
//   bun pipeline/render.ts <film dir> draft            30 fps, half-size captures, 540 px wide -> out/draft.mp4
//   bun pipeline/render.ts <film dir> preview          fresh draft + current audio -> out/preview.mp4
//   bun pipeline/render.ts <film dir> probe t1 t2 ...  stills -> probe/p_XX.png + probe/sheet.png (4 columns)
//   bun pipeline/render.ts <film dir> beats            one still per beat -> probe/beats.png (SPEC.bpm, else 130)
//   bun pipeline/render.ts <film dir> audio            mix only -> out/audio.wav (-14 LUFS)
//   bun pipeline/render.ts <film dir> full             all frames with motion blur -> out/video.mp4
//   bun pipeline/render.ts <film dir> chunk a b name   frames [a, b) -> out/<name>.mp4
//   bun pipeline/render.ts <film dir> pops [mp4]       single-frame pops / one-frame flashes (default out/video.mp4)
//   bun pipeline/render.ts <film dir> loop [mp4]       loop seam check: position and velocity
//   bun pipeline/render.ts <film dir> layout [--times t ...] [--step 0.5] [--json path] [--top 12]   DOM layout check
//   bun pipeline/render.ts <film dir> poster <out.jpg> <t> <width> [W H]   one JPEG still
//   bun pipeline/render.ts <film dir> info             the settings the renderer uses (JSON)
//   bun pipeline/render.ts <film dir> vfx-inline       inline the VFX catalog effects SPEC.vfx lists into film.html (pipeline/vfx)
//   bun pipeline/render.ts vfx list | check [id ...] | probe <id> [out.png] | poster <id> <out.jpg> [width]   the VFX catalog
//   bun pipeline/render.ts cutout <in.png> <out.png>   cut a product shot out of its white background
//   bun pipeline/render.ts song <file.mp3> ...         BPM estimate + 1 s energy profile (find the drop)
// WEBGL=1 env: Chromium with SwiftShader/ANGLE (headless WebGL renders black otherwise).
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { serve } from "./render/browser";
import { loadFilm } from "./render/film";
import { mixAudio } from "./render/audio";
import { draft, final, frameCount, full, loopCheck, poster, pops, preview, probe } from "./render/video";

const usage = () => {
  console.error("usage: bun pipeline/render.ts <film dir> final <name> | draft | preview | probe t1 t2 ... | beats | audio | full | chunk a b name | pops [mp4] | loop [mp4] | layout [...] | poster <out.jpg> <t> <width> [W H] | info | vfx-inline\n       bun pipeline/render.ts vfx list | check [id ...] | probe <id> | poster <id> <out.jpg>\n       bun pipeline/render.ts cutout <in.png> <out.png> | song <file.mp3> ...");
  return 2;
};

async function main(argv: string[]): Promise<number> {
  if (argv[0] === "song") {
    if (argv.length < 2) return usage();
    const { analyzeSong } = await import("./render/song");
    for (const f of argv.slice(1)) await analyzeSong(f);
    return 0;
  }
  if (argv[0] === "vfx") {
    const { vfxMain } = await import("./render/vfx");
    return vfxMain(argv.slice(1));
  }
  if (argv[0] === "cutout") {
    if (argv.length < 3) return usage();
    const { cutout } = await import("./render/cutout");
    await cutout(argv[1]!, argv[2]!);
    return 0;
  }
  const [dirArg, cmd, ...rest] = argv;
  if (!dirArg || !cmd) return usage();
  const dir = resolve(dirArg);
  if (!existsSync(resolve(dir, "film.html"))) {
    console.error(`${dir}: no film.html`);
    return 2;
  }
  if (cmd === "vfx-inline") {
    const { inlineVfx } = await import("./render/vfx");
    inlineVfx(dir);
    return 0;
  }
  if (cmd === "layout") {
    const { layoutMain } = await import("./render/layout");
    return layoutMain([dir, ...rest]);
  }
  const film = loadFilm(dir);
  for (const n of film.notes) console.error(`note: ${n}`);
  if (cmd === "info") {
    console.log(JSON.stringify({ ...film, spec: undefined, frames: frameCount(film) }, null, 2));
    return 0;
  }
  if (!film.T && cmd !== "poster") {
    console.error(`${dir}: no T in SPEC`);
    return 2;
  }
  if (cmd === "audio") {
    await mixAudio(film);
    return 0;
  }
  if (cmd === "pops") return pops(film, rest[0]).then(() => 0);
  if (cmd === "loop") return loopCheck(film, rest[0]).then(() => 0);

  const srv = serve(dir);
  try {
    switch (cmd) {
      case "final":
        await final(film, srv.url, rest[0] || "final");
        return 0;
      case "draft":
        await draft(film, srv.url);
        return 0;
      case "preview":
        await preview(film, srv.url);
        return 0;
      case "full":
        await full(film, srv.url);
        return 0;
      case "chunk": {
        const [a, b, name] = rest;
        if (a == null || b == null || !name) return usage();
        await full(film, srv.url, Number(a), Number(b), name, { keep: !!process.env.KEEP_FRAMES });
        return 0;
      }
      case "probe": {
        const times = rest.map(Number);
        if (!times.length || times.some((t) => !Number.isFinite(t))) return usage();
        await probe(film, srv.url, times);
        return 0;
      }
      case "beats": {
        const bpm = typeof film.spec?.bpm === "number" ? (film.spec.bpm as number) : 130;
        await probe(film, srv.url, Array.from({ length: 32 }, (_, b) => (b * 60) / bpm + 0.45), "beats.png", 9);
        return 0;
      }
      case "poster": {
        const [out, t, w, W, H] = rest;
        if (!out || t == null || !w) return usage();
        await poster(film, srv.url, resolve(out), Number(t), Number(w), W && H ? [Number(W), Number(H)] : undefined);
        return 0;
      }
      default:
        return usage();
    }
  } finally {
    srv.stop();
  }
}

main(process.argv.slice(2)).then(
  (code) => process.exit(code),
  (e) => {
    console.error(`error: ${(e as Error)?.message ?? e}`);
    process.exit(1);
  },
);
