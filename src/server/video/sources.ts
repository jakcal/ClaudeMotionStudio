// Online sources for the music and SFX libraries.
// - Mixkit (free licence, no key): music and sound-effect category pages, parsed from their HTML
//   (their search runs in the browser, so browsing is by category + page). Previews are the full files.
// - Freesound (free API key, FREESOUND_API_KEY): keyword search for sound effects, CC0 only (no attribution).
// Import downloads the file, measures it and adds it to the library with its source and licence.
import { rmSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { addMusic } from "./music";
import { addSfx, mixkitUrl, sfxDir } from "./sfx";
import { musicDir } from "./music";
import { estimateBpm } from "../../../pipeline/render/song";

export type Kind = "music" | "sfx";
export type Item = { source: "mixkit" | "freesound"; id: number; name: string; author: string | null; tags: string[]; duration: number; preview: string; license: string };

const UA = { "user-agent": "Mozilla/5.0 (Macintosh) ClaudeMotionStudio" };
const MIXKIT_ROOT: Record<Kind, string> = { music: "https://mixkit.co/free-stock-music/", sfx: "https://mixkit.co/free-sound-effects/" };
const CATEGORY = /^[a-z0-9-]+(\/[a-z0-9-]+)?$/;
const cache = new Map<string, { at: number; value: unknown }>();

async function cached<T>(key: string, ms: number, fn: () => Promise<T>): Promise<T> {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < ms) return hit.value as T;
  const value = await fn();
  cache.set(key, { at: Date.now(), value });
  return value;
}

async function get(url: string) {
  const res = await fetch(url, { headers: UA, signal: AbortSignal.timeout(20_000) });
  if (!res.ok) throw new Error(`${new URL(url).host}: HTTP ${res.status}`);
  return res;
}

const decode = (s: string) => s.replace(/&amp;/g, "&").replace(/&#39;|&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/\s+/g, " ").trim();
const seconds = (mmss: string) => mmss.split(":").reduce((a, b) => a * 60 + Number(b), 0);

// Categories from the Mixkit index page: music = genres + moods (+ instruments), sfx = its category list.
export function mixkitCategories(kind: Kind) {
  return cached(`cat:${kind}`, 24 * 3600_000, async () => {
    const html = await (await get(MIXKIT_ROOT[kind])).text();
    const base = kind === "music" ? "free-stock-music" : "free-sound-effects";
    const seen = new Map<string, string>();
    for (const m of html.matchAll(new RegExp(`href="/${base}/([a-z0-9-]+(?:/[a-z0-9-]+)?)/"[^>]*>([^<]{1,60})<`, "g"))) {
      const path = m[1]!;
      if (/^(discover|tag|download)\b/.test(path) || seen.has(path)) continue;
      seen.set(path, decode(m[2]!));
    }
    return [...seen].map(([path, label]) => ({ path, label, group: path.includes("/") ? path.split("/")[0]! : "genre" }));
  });
}

// One page of a Mixkit category ("" = the index page).
export function mixkitBrowse(kind: Kind, category: string, page = 1): Promise<Item[]> {
  if (category && !CATEGORY.test(category)) throw new Error("bad category");
  const p = Math.max(1, Math.min(50, Math.floor(page) || 1));
  const url = `${MIXKIT_ROOT[kind]}${category ? `${category}/` : ""}${p > 1 ? `?page=${p}` : ""}`;
  return cached(`mk:${url}`, 3600_000, async () => {
    const html = await (await get(url)).text();
    const out: Item[] = [];
    const cards = html.split('data-test-id="audio-player"').slice(1);
    for (const c of cards) {
      const id = Number(/data-audio-player-item-id-value="(\d+)"/.exec(c)?.[1]);
      const type = /data-audio-player-item-type-value="(\w+)"/.exec(c)?.[1];
      if (!id || (kind === "music" ? type !== "music" : type === "music")) continue;
      const name = decode(/item-grid-card__title"\s*>([^<]+)</.exec(c)?.[1] ?? `Mixkit ${id}`);
      const author = /music-preview__author"\s*>\s*by ([^<]+)</.exec(c)?.[1];
      const dur = /data-test-id="duration"\s*>\s*([\d:]+)/.exec(c)?.[1];
      const tags = [...c.matchAll(/class="meta-links__link"[^>]*>([^<]+)</g)].map((m) => decode(m[1]!).toLowerCase());
      const preview = /data-audio-player-preview-url-value="([^"]+)"/.exec(c)?.[1] ?? (kind === "music" ? `https://assets.mixkit.co/music/${id}/${id}.mp3` : mixkitUrl(id));
      if (out.some((x) => x.id === id)) continue;
      out.push({ source: "mixkit", id, name, author: author ? decode(author) : null, tags: [...new Set(tags)], duration: dur ? seconds(dur) : 0, preview, license: "Mixkit free licence" });
    }
    return out;
  });
}

// ---- Freesound (sound effects, CC0 only) ----
export const freesoundKey = () => process.env.FREESOUND_API_KEY?.trim() || null;
const FS = "https://freesound.org/apiv2";
const CC0 = "Creative Commons 0";
type FsSound = { id: number; name: string; username: string; duration: number; tags: string[]; license: string; previews: Record<string, string> };

async function fs<T>(path: string, params: Record<string, string>) {
  const key = freesoundKey();
  if (!key) throw new Error("FREESOUND_API_KEY is not set in .env (free key: freesound.org/apiv2/apply)");
  const res = await fetch(`${FS}${path}?${new URLSearchParams({ ...params, token: key })}`, { signal: AbortSignal.timeout(20_000) });
  if (!res.ok) throw new Error(`Freesound: HTTP ${res.status}${res.status === 401 ? " (check FREESOUND_API_KEY)" : ""}`);
  return (await res.json()) as T;
}

const fsItem = (s: FsSound): Item => ({
  source: "freesound",
  id: s.id,
  name: s.name.replace(/\.(wav|mp3|aiff?|flac|ogg)$/i, ""),
  author: s.username,
  tags: s.tags.slice(0, 8),
  duration: Math.round(s.duration * 100) / 100,
  preview: s.previews["preview-hq-mp3"] ?? s.previews["preview-lq-mp3"] ?? "",
  license: "CC0",
});

export async function freesoundSearch(q: string, page = 1, maxSec = 12) {
  const query = q.trim().slice(0, 100);
  if (!query) return [];
  return cached(`fs:${query}:${page}:${maxSec}`, 3600_000, async () => {
    const r = await fs<{ results: FsSound[] }>("/search/text/", {
      query,
      filter: `license:"${CC0}" duration:[0.05 TO ${maxSec}]`,
      fields: "id,name,username,duration,tags,license,previews",
      sort: "score",
      page_size: "30",
      page: String(Math.max(1, Math.floor(page) || 1)),
    });
    return r.results.filter((s) => s.license.endsWith("/publicdomain/zero/1.0/") || s.license.includes("zero")).map(fsItem);
  });
}

// ---- import ----
async function download(url: string, dir: string, max: number) {
  const res = await get(url);
  const buf = new Uint8Array(await res.arrayBuffer());
  if (buf.length < 1000 || buf.length > max) throw new Error(`download: ${buf.length} bytes`);
  const tmp = resolve(dir, `.import-${Date.now()}.mp3`);
  writeFileSync(tmp, buf);
  return tmp;
}

// Add a Mixkit or Freesound sound to the SFX library. id/name/tags optional (taken from the source).
export async function importSfx(input: { source: "mixkit" | "freesound"; id: number; name?: string; tags?: string; as?: string }) {
  const n = Math.floor(Number(input.id));
  if (!(n > 0)) throw new Error("bad id");
  let url: string;
  let name = input.name?.trim() || "";
  let tags = input.tags?.trim() || "";
  let source: string;
  if (input.source === "freesound") {
    const s = await fs<FsSound>(`/sounds/${n}/`, { fields: "id,name,username,duration,tags,license,previews" });
    if (!/publicdomain\/zero|zero/i.test(s.license)) throw new Error("only CC0 Freesound sounds are imported");
    const it = fsItem(s);
    url = it.preview;
    name ||= it.name;
    tags ||= it.tags.join(", ");
    source = `Freesound #${n} by ${s.username} (CC0, freesound.org/s/${n}/)`;
  } else {
    url = mixkitUrl(n);
    name ||= `Mixkit ${n}`;
    source = `Mixkit #${n} (Mixkit free licence, mixkit.co/license/#sfxFree)`;
  }
  const tmp = await download(url, sfxDir(), 3_000_000);
  try {
    return await addSfx(tmp, { id: input.as, name, tags, source });
  } finally {
    rmSync(tmp, { force: true });
  }
}

// Add a Mixkit track to the music library: BPM measured, drop guessed (check it on the Music page).
export async function importMusic(input: { id: number; name?: string; mood?: string; author?: string | null }) {
  const n = Math.floor(Number(input.id));
  if (!(n > 0)) throw new Error("bad id");
  const tmp = await download(`https://assets.mixkit.co/music/${n}/${n}.mp3`, musicDir(), 40_000_000);
  try {
    const bpm = await estimateBpm(tmp).catch(() => null);
    return await addMusic(tmp, {
      id: `mixkit-${n}`,
      name: input.name?.trim() || `Mixkit ${n}`,
      mood: input.mood?.trim() ?? "",
      bpm: bpm ? Math.round(bpm) : null,
      source: `Mixkit #${n}${input.author ? `, ${input.author}` : ""} (Mixkit free licence)`,
    });
  } finally {
    rmSync(tmp, { force: true });
  }
}
