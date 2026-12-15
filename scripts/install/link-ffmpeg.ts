// Links the ffmpeg / ffprobe that `bun install` downloaded into vendor/bin (gitignored).
// The server puts vendor/bin first on PATH for everything it spawns. Exit 1 if a binary doesn't run.
import { chmodSync, existsSync, mkdirSync, rmSync, symlinkSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";

const root = resolve(import.meta.dir, "../..");
const require = createRequire(resolve(root, "package.json"));
const bin = resolve(root, "vendor/bin");

function find(name: string): string | null {
  try {
    const p = name === "ffmpeg" ? require("ffmpeg-static") : require("@ffprobe-installer/ffprobe").path;
    return typeof p === "string" && existsSync(p) ? p : null;
  } catch {
    return null;
  }
}

let ok = true;
mkdirSync(bin, { recursive: true });
for (const name of ["ffmpeg", "ffprobe"]) {
  const link = resolve(bin, name);
  const target = find(name);
  if (!target) {
    console.log(`${name}: missing (no prebuilt binary for ${process.platform}-${process.arch} in node_modules)`);
    ok = false;
    continue;
  }
  chmodSync(target, 0o755);
  rmSync(link, { force: true });
  symlinkSync(target, link);
  const r = Bun.spawnSync([link, "-version"], { stdout: "pipe", stderr: "pipe" });
  const line = r.stdout.toString().split("\n")[0] ?? "";
  if (r.exitCode !== 0) {
    rmSync(link, { force: true });
    console.log(`${name}: does not run on this machine (${r.stderr.toString().trim().slice(0, 120)})`);
    ok = false;
  } else console.log(`${name}: ${line.split(" ").slice(0, 3).join(" ")}`);
}
process.exit(ok ? 0 : 1);
