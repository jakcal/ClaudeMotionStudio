// Recorded sound effects (the studio's SFX library) for SPEC cues ["sfx:<id>", design s, gain].
// A cue's time is where the sound's hit lands: the file starts `peak` seconds earlier.
// Lookup: <film>/assets/sfx/<id>.mp3 (a sound shipped with the film), else the library
// ($STUDIO_SFX_DIR, default <studio>/data/video/sfx). The peak comes from <id>.json next to the file
// (written by the studio, editable on the Sounds page), else it is measured (argmax |s|).
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { ROOT, bin } from "./film";

export const SFX_PREFIX = "sfx:";
export const SFX_ID = /^[a-z0-9][a-z0-9-]{0,40}$/;
export const sfxDir = () => process.env.STUDIO_SFX_DIR || resolve(ROOT, "data/video/sfx");
export const isLibraryCue = (kind: string) => kind.startsWith(SFX_PREFIX);

// Decoded stereo 48 kHz float32, interleaved: the mixer's format.
export async function decode(path: string, sr = 48000) {
  const p = Bun.spawn([bin("ffmpeg"), "-v", "quiet", "-i", path, "-ac", "2", "-ar", String(sr), "-f", "f32le", "-"], { stdout: "pipe", stderr: "ignore" });
  const [buf, code] = await Promise.all([new Response(p.stdout).arrayBuffer(), p.exited]);
  if (code !== 0) throw new Error(`ffmpeg could not read ${path}`);
  return new Float32Array(buf.slice(0, buf.byteLength - (buf.byteLength % 8)));
}

// duration (s), peak (s, argmax |s| over both channels) and peak amplitude
export async function measureSfx(path: string, sr = 48000) {
  const x = await decode(path, sr);
  let at = 0;
  let amp = 0;
  for (let i = 0; i < x.length; i++) {
    const v = Math.abs(x[i]!);
    if (v > amp) {
      amp = v;
      at = i >> 1;
    }
  }
  return { duration: x.length / 2 / sr, peak: Math.round((at / sr) * 1000) / 1000, amp };
}

export function findSfx(id: string, filmDir?: string): { file: string; peak: number | null } | null {
  if (!SFX_ID.test(id)) return null;
  for (const dir of [filmDir ? resolve(filmDir, "assets/sfx") : null, sfxDir()]) {
    if (!dir) continue;
    const file = resolve(dir, `${id}.mp3`);
    if (!existsSync(file)) continue;
    let peak: number | null = null;
    try {
      const j = JSON.parse(readFileSync(resolve(dir, `${id}.json`), "utf8")) as { peak?: unknown };
      if (typeof j.peak === "number" && j.peak >= 0) peak = j.peak;
    } catch {}
    return { file, peak };
  }
  return null;
}
