// How many Chromium capture workers a final render uses. Screenshots are CPU-bound (software raster, ~2 cores
// per Chromium), so: physical cores / 2, capped by memory (~0.5 GB each, half the RAM) and by the film (>= 2 s per worker).
// RENDER_WORKERS=<n> overrides (the studio sets it from Settings > Rendering); 0 / "auto" = automatic.
import { cpus, platform, totalmem } from "node:os";
import { readFileSync } from "node:fs";

export function physicalCores(): number {
  try {
    if (platform() === "darwin") {
      const out = Bun.spawnSync(["sysctl", "-n", "hw.physicalcpu"]).stdout.toString().trim();
      if (Number(out) > 0) return Number(out);
    } else if (platform() === "linux") {
      // unique (physical id, core id) pairs; containers without that info fall back below
      const info = readFileSync("/proc/cpuinfo", "utf8");
      const cores = new Set<string>();
      let phys = "0";
      for (const line of info.split("\n")) {
        const [k, v] = line.split(":").map((s) => s?.trim());
        if (k === "physical id") phys = v ?? "0";
        if (k === "core id") cores.add(`${phys}:${v}`);
      }
      if (cores.size) return cores.size;
    }
  } catch {}
  return Math.max(1, Math.floor(cpus().length / 2)); // assume 2 threads per core
}

export function autoWorkers(frames: number, fps: number) {
  const byCpu = Math.max(1, Math.floor(physicalCores() / 2));
  // total RAM, not free: macOS counts its file cache as used, so "free" is always tiny
  const byMem = Math.max(1, Math.floor((totalmem() * 0.5) / (512 * 1024 * 1024)));
  const byFilm = Math.max(1, Math.floor(frames / (2 * fps)));
  return Math.max(1, Math.min(byCpu, byMem, byFilm, 32));
}

export function renderWorkers(frames: number, fps: number) {
  const env = Number(process.env.RENDER_WORKERS);
  const auto = autoWorkers(frames, fps);
  return Number.isFinite(env) && env > 0 ? Math.min(Math.floor(env), Math.max(1, Math.floor(frames / fps)), 64) : auto;
}
