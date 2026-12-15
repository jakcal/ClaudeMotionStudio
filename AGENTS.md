# AGENTS.md: setting up ClaudeMotionStudio

Runbook for an AI coding agent (Claude Code, Codex, Cursor, …) asked to install and start this app for a user. For what the app is, read `README.md`. For working on the code itself, read `CLAUDE.md`.

The app: Bun + Hono + SQLite + React on one port (default 4322). It runs the Claude Code CLI (`claude -p`) as a video agent and renders films with its own TypeScript renderer (`pipeline/render.ts`), Playwright Chromium and ffmpeg. Everything runs on Bun.

## What the machine needs

| Requirement | Where it comes from |
|---|---|
| `git`, `curl`, `unzip`, `make` | The system. macOS: Apple's Command Line Tools (`xcode-select --install`). Linux: the package manager (needs the user's sudo; ask them). |
| `bun` | `curl -fsSL https://bun.sh/install \| bash` (into `~/.bun/bin`) |
| `claude` (logged in) | `curl -fsSL https://claude.ai/install.sh \| bash` (into `~/.local/bin`). **The user must log in once by running `claude` themselves.** You cannot do it for them. |
| node packages, ffmpeg + ffprobe | `bun install` (`ffmpeg-static`, `@ffprobe-installer/ffprobe`, `playwright`), ffmpeg linked into `vendor/bin` |
| Chromium | `bunx playwright install chromium` |
| motion-design engine | Already in the repo: `vendor/motion-design/` (MIT, vendored) |

`./setup` does all of it. No sudo, no Homebrew, no Docker.

## Steps

Run every command from the repo root.

1. **Report.** `./setup --check`
   - Prints one line per requirement (✓ ok, ✗ missing, → info) and a "Still to do" list. Exit 0 = ready, 1 = something is missing. It changes nothing.
2. **Install.** `./setup --yes`
   - Installs what is missing, runs `bun install`, links ffmpeg, downloads Chromium, creates `.env`, migrates the database, downloads the starter sound effects (Mixkit, about 1 MB; skipped offline) and starts the app with `make start`.
   - Add `--no-start` if the user only wants it installed. Set `PORT=<n>` before it to pick another port (used only when `.env` is first created).
   - Without a terminal and without `--yes`, every question is answered "no". Always pass `--yes` when you run it.
   - Exit 1 with a "Still to do" list = stop and read it. The usual one is "claude login": ask the user to run `claude` once in their own terminal, sign in, type `/exit`, then run `./setup --yes` again.
   - The ElevenLabs key is never asked under `--yes`. If the user wants voices, tell them to put `ELEVENLABS_API_KEY=...` in `.env` themselves, or run `./setup` interactively (the key is read hidden). Do not ask them to paste it into the chat.
3. **Verify.**
   - `./setup --check` exits 0.
   - `make status` prints `idle · quota off · …` (not `not running`).
   - `curl -s localhost:4322/api/settings` returns JSON (use the port from `.env`).
   - Open `http://localhost:4322` for the user, or tell them the URL.
4. **Tell the user the next steps.** Click **+** next to *Projects* in the sidebar to create a project. Phone notifications: subscribe to the `ntfy_topic` shown by `curl -s localhost:4322/api/settings` in the ntfy app (server ntfy.sh).
   - The studio opens without a login on this machine and over Tailscale. For another device, the user runs `make login-link` in their own terminal and opens the link there. Never print or paste the token into the chat.

### Manual equivalent of `./setup --yes`

```sh
bun install
bun scripts/install/link-ffmpeg.ts            # ffmpeg / ffprobe into vendor/bin
bunx playwright install chromium
cp .env.example .env && chmod 600 .env        # only if .env does not exist; set CLAUDE_BIN=$(command -v claude)
printf 'STUDIO_TOKEN=%s\n' "$(openssl rand -hex 32)" >> .env   # only if missing
bun src/server/db/migrate.ts
bun scripts/video/sfx-seed.ts                 # starter sound effects (Mixkit), optional
make start
```

## Never

- Never commit `.env`, `data/` or `vendor/bin`. `data/` holds the user's projects and client material.
- Never print, echo, log or `cat` the ElevenLabs key or the whole `.env`. To check a key is set: `grep -c '^ELEVENLABS_API_KEY=.' .env`.
- Never run `make stop FORCE=1` or `make restart` while the video agent runs (`make status` says `agent running`): it kills the run. Plain `make stop` refuses in that case; wait instead.
- Never use sudo or Homebrew on the user's behalf. If a system package is missing on Linux, give the user the command `./setup` printed.
- Never launch Docker. Never use Playwright to browse or test the UI (Chromium is for rendering film frames only).
- Never overwrite an existing `.env`. `./setup` only fills keys that are missing.

## Common failures

| Symptom | Fix |
|---|---|
| `bun: command not found` right after installing | New tools are in `~/.bun/bin` and `~/.local/bin`. Open a new shell or `export PATH="$HOME/.local/bin:$HOME/.bun/bin:$PATH"`. `./setup` offers to add that line to `~/.zshrc` / `~/.bashrc`. |
| macOS: "git is missing" though `/usr/bin/git` exists | That is Apple's stub. Run `xcode-select --install`, let the user finish the dialog, rerun `./setup`. |
| Linux: `unzip is missing` / `git is missing` | Ask the user to run the `sudo apt-get install …` line that `./setup` printed. |
| "Claude Code is not logged in" | The user runs `claude` once and signs in. An `ANTHROPIC_API_KEY` in the environment also counts. |
| ffmpeg "does not run on this machine" | `./setup` offers a static build into `~/.local/bin` (martin-riedl.de on macOS, johnvansickle.com on Linux). |
| Chromium fails to start on Linux (missing `.so` libraries) | `sudo env PATH="$PATH" bunx playwright install-deps chromium` (the user runs it; it needs sudo). |
| `make start` says `already running` | Another copy runs on this machine (`make status`). `make start` matches any studio process, not just this folder. |
| Port in use / `failed to start` | `make logs`, or `tail data/studio.err.log`. Change `PORT` in `.env`, then `make start`. |
| Agent runs fail with `spawn failed` | `CLAUDE_BIN` in `.env` must be the absolute path from `command -v claude`. |
