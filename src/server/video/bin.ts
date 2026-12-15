import { homedir } from "node:os";
import { resolve } from "node:path";
import { env } from "../env";
import { videoConfig } from "./config";
import { getSettings } from "../settings";

// PATH for everything the server spawns: vendor/bin (ffmpeg / ffprobe from `bun install`, linked by ./setup),
// then ~/.local/bin (claude, ffmpeg fallback), then the inherited PATH. STUDIO_SFX_DIR tells the renderer where the
// SFX library is (VIDEO_HOME/sfx; pipeline/render/sfx.ts).
export const binPath = [resolve(env.root, "vendor/bin"), `${homedir()}/.local/bin`, process.env.PATH ?? ""].join(":");

export const spawnEnv = () => {
  const workers = getSettings().render_workers;
  return { ...process.env, PATH: binPath, STUDIO_SFX_DIR: resolve(videoConfig().home, "sfx"), ...(workers > 0 ? { RENDER_WORKERS: String(workers) } : {}) };
};
