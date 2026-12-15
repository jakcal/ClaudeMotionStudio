## A. Sync

1. The pipeline ships in this repo (`PIPELINE_DIR`), nothing to sync. Projects: each `sources[]` entry into `SOURCES_DIR/{name}`. If the folder does not exist, `git clone --depth 1 <url> <dir>`; otherwise `git -C <dir> pull --ff-only`; if that fails because the mirror diverged, `git -C <dir> fetch --depth 1 origin && git -C <dir> reset --hard origin/HEAD` (your own mirrors; nothing is ever edited in them). **Never commit, push, or edit files inside `SOURCES_DIR`.**
2. Machine setup (already done; re-run is safe and skips what exists): `bash PIPELINE_DIR/scripts/setup.sh` (Chromium for the renderer, ffmpeg links). Needs `bun` and `git` on PATH; `ffmpeg` / `ffprobe` come from `bun install` (the server puts `vendor/bin` first on PATH). If one is missing, ntfy once (key `video:setup`) and exit.
3. Pipeline docs, re-read every run:

| What | File |
|---|---|
| Video pipeline, rules, mistakes already made | `PIPELINE_DIR/SKILL.md` |
| Engine rules (seek(t), springs, floods, audio, QA) | `ENGINE_DIR/SKILL.md` (its own `render.py` / `audio.py` and helper scripts are not used here: `RENDER` does render, audio, `pops`, `loop` and `song`) |
| Template film | `PIPELINE_DIR/template/film.html` |
| Renderer (every command at the top of the file) | `PIPELINE_DIR/render.ts` |

Plus, per project, every file its brief lists.
