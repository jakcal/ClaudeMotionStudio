#!/bin/bash
# Render dependencies, all inside the repo. Safe to re-run: skips what is there.
# Needs bun. The full first-run wizard is ./setup at the repo root.
set -e
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$ROOT"
command -v bun >/dev/null || { echo "bun missing: run ./setup"; exit 1; }
# node packages (Playwright, ffmpeg-static, ffprobe)
[ -d node_modules/playwright ] && [ -d node_modules/ffmpeg-static ] || bun install
# Chromium for frame rendering (shared Playwright cache; skipped when already there)
bun scripts/install/chromium.ts >/dev/null 2>&1 || bunx playwright install chromium
# ffmpeg / ffprobe from node_modules into vendor/bin
bun scripts/install/link-ffmpeg.ts >/dev/null || echo "warning: ffmpeg from node_modules does not run, using the one on PATH"
echo "ready: engine $ROOT/vendor/motion-design, renderer $ROOT/pipeline/render.ts"
