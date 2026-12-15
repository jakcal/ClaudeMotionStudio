// Every film on disk with its SPEC (WORK_DIR/{video_id}/{lang}/film.html), cached by mtime.
// Used to count which library sounds (SPEC.cues "sfx:<id>") and catalog effects (SPEC.vfx) films use.
import { existsSync, readdirSync, statSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseSpec, type Spec } from "../../../pipeline/render/film";
import { videoConfig } from "./config";

export type FilmSpec = { videoId: string; lang: string; dir: string; mtime: number; spec: Spec | null };

const cache = new Map<string, FilmSpec>();

export function allFilms(): FilmSpec[] {
  const root = videoConfig().workDir;
  if (!existsSync(root)) return [];
  const out: FilmSpec[] = [];
  for (const v of readdirSync(root, { withFileTypes: true })) {
    if (!v.isDirectory()) continue;
    let langs: string[] = [];
    try {
      langs = readdirSync(resolve(root, v.name), { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
    } catch {
      continue;
    }
    for (const lang of langs) {
      const dir = resolve(root, v.name, lang);
      const f = resolve(dir, "film.html");
      let mtime = 0;
      try {
        mtime = statSync(f).mtimeMs;
      } catch {
        continue;
      }
      const hit = cache.get(f);
      if (hit?.mtime === mtime) {
        out.push(hit);
        continue;
      }
      let spec: Spec | null = null;
      try {
        spec = parseSpec(readFileSync(f, "utf8"));
      } catch {}
      const row = { videoId: v.name, lang, dir, mtime, spec };
      cache.set(f, row);
      out.push(row);
    }
  }
  return out;
}

// Library sound ids a film's cues use (kind "sfx:<id>").
export const filmSfx = (f: FilmSpec): string[] =>
  Array.isArray(f.spec?.cues) ? [...new Set(f.spec!.cues!.map((c) => (Array.isArray(c) && typeof c[0] === "string" && c[0].startsWith("sfx:") ? c[0].slice(4) : null)).filter((x): x is string => !!x))] : [];

// Catalog effect ids a film records in SPEC.vfx.
export const filmVfx = (f: FilmSpec): string[] => (Array.isArray(f.spec?.vfx) ? (f.spec!.vfx as unknown[]).filter((x): x is string => typeof x === "string") : []);
