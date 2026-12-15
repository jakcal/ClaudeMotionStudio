#!/usr/bin/env bash
# ClaudeMotionStudio setup wizard. Run it as ./setup from the repo root (see ./setup --help).
# Checks every requirement, offers to install what is missing (no sudo, no Homebrew), writes .env,
# migrates the database and starts the app. Safe to run again: it skips what is already done.

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$ROOT" || exit 1
# shellcheck source=lib.sh
. "$ROOT/scripts/install/lib.sh"

MODE=install; YES=0; START=1
usage() {
  cat <<EOF
ClaudeMotionStudio setup

Usage: ./setup [options]

  (no option)   check everything and ask before installing each missing piece
  --yes, -y     install what is missing without asking (for scripts and AI agents)
  --check       report only: change nothing, exit 1 if something is missing
  --no-start    do everything except starting the app
  --help, -h    show this help

Environment: PORT (default 4322) is used when .env is first created. NO_COLOR=1 turns colours off.

Installs without sudo or Homebrew: bun (bun.sh) and the Claude Code CLI (claude.ai), then the app's
own packages: node_modules (with ffmpeg / ffprobe and Playwright) and Chromium for rendering frames.
EOF
}
for a in "$@"; do
  case "$a" in
    --yes|-y) YES=1 ;;
    --check|--doctor) MODE=check ;;
    --no-start) START=0 ;;
    --help|-h) usage; exit 0 ;;
    *) echo "Unknown option: $a"; echo; usage; exit 2 ;;
  esac
done

detect_platform
ORIG_PATH=$PATH
BUN_BIN="${BUN_INSTALL:-$HOME/.bun}/bin"
export PATH="$HOME/.local/bin:$BUN_BIN:$PATH"

printf '%sClaudeMotionStudio setup%s %s(%s %s%s)%s\n' "$C_B" "$C_N" "$C_D" "$OS" "$ARCH" "$([ "$MODE" = check ] && echo ', check only')" "$C_N"

# ---------------------------------------------------------------- 1. basics
step "1. Basic tools"
if has git; then ok "git $(first_line git --version | awk '{print $3}')"
else
  bad "git is missing"
  if [ "$OS" = macos ]; then
    note "macOS ships git with Apple's Command Line Tools (free, no Homebrew needed)."
    if ask "Open the Command Line Tools installer now?"; then
      xcode-select --install 2>/dev/null
      todo "Finish the install in the window that opened, then run ./setup again."
      exit 1
    fi
    left "git" "run: xcode-select --install"
  else
    left "git" "run: $(linux_pkg_hint git)"
  fi
fi
if has curl; then ok "curl $(first_line curl --version | awk '{print $2}')"
else bad "curl is missing"; left "curl" "run: $(linux_pkg_hint curl)"; fi
if has unzip; then ok "unzip"
else bad "unzip is missing (the bun installer needs it)"; left "unzip" "run: $(linux_pkg_hint unzip)"; fi
if has make; then ok "make $(first_line make --version | awk '{print $NF}')"
else
  bad "make is missing (used by make start / stop)"
  if [ "$OS" = macos ]; then left "make" "run: xcode-select --install"; else left "make" "run: $(linux_pkg_hint make)"; fi
fi
if has zip; then ok "zip"
else todo "zip not found: only needed to download a film's source from the video page ($(linux_pkg_hint zip))"; fi

# Nothing below works without curl (installers) or git (repo, project mirrors).
if ! has curl || ! has git; then
  [ "$MODE" = check ] || die "Install git and curl first (see above), then run ./setup again."
fi

# ---------------------------------------------------------------- 2. main tools
step "2. Main tools"
if has bun; then ok "bun $(bun --version 2>/dev/null)"
else
  bad "bun is missing (runs the app)"
  note "Installer: curl -fsSL https://bun.sh/install | bash  (into ~/.bun, no sudo)"
  if has unzip && ask "Install bun now?"; then
    install_bun && has bun && ok "bun $(bun --version) installed" || bad "bun install failed"
  fi
  has bun || left "bun" "run: curl -fsSL https://bun.sh/install | bash"
fi

if has claude; then ok "claude $(first_line claude --version | awk '{print $1}')"
else
  bad "Claude Code CLI is missing (it is the video agent)"
  note "Official installer: curl -fsSL https://claude.ai/install.sh | bash  (into ~/.local/bin, no sudo)"
  if ask "Install Claude Code now?"; then
    install_claude && has claude && ok "claude $(first_line claude --version | awk '{print $1}') installed" || bad "Claude Code install failed"
  fi
  has claude || left "claude" "run: curl -fsSL https://claude.ai/install.sh | bash"
fi
if has claude; then
  if claude auth status --json 2>/dev/null | grep -q '"loggedIn": *true' || [ -n "${ANTHROPIC_API_KEY:-}" ]; then
    ok "Claude Code is logged in"
  else
    bad "Claude Code is not logged in"
    note "Run \`claude\` once in a terminal and follow the sign-in steps (setup can't do this for you)."
    left "claude login" "run: claude   (sign in once, then type /exit)"
  fi
fi

# ---------------------------------------------------------------- 3. app packages
step "3. App packages"
# bun.lock newer than node_modules = someone pulled new dependencies
if [ -d node_modules/vite ] && [ -d node_modules/ffmpeg-static ] && [ -d node_modules/playwright ] && ! [ bun.lock -nt node_modules ]; then
  ok "node packages (node_modules)"
elif ! has bun; then
  bad "node packages: need bun first"; left "node packages" "install bun, then run: bun install"
else
  bad "node packages are not installed or out of date"
  if ask "Run bun install now?"; then
    if bun install; then touch node_modules; ok "node packages installed"
    else bad "bun install failed"; left "node packages" "run: bun install  (and read the error)"; fi
  else left "node packages" "run: bun install"; fi
fi

# ffmpeg / ffprobe: from node_modules (linked into vendor/bin), else any on PATH, else a static download
ff_ok() { [ -x "vendor/bin/$1" ] && "vendor/bin/$1" -version >/dev/null 2>&1; }
if ! { ff_ok ffmpeg && ff_ok ffprobe; } && [ "$MODE" != check ] && has bun && [ -d node_modules/ffmpeg-static ]; then
  bun scripts/install/link-ffmpeg.ts >/dev/null 2>&1
fi
if ff_ok ffmpeg && ff_ok ffprobe; then
  ok "ffmpeg $(first_line vendor/bin/ffmpeg -version | awk '{print $3}') + ffprobe (from node_modules, in vendor/bin)"
elif has ffmpeg && has ffprobe; then
  ok "ffmpeg $(first_line ffmpeg -version | awk '{print $3}') + ffprobe (on PATH: $(command -v ffmpeg))"
else
  bad "ffmpeg / ffprobe not found"
  if [ ! -d node_modules/ffmpeg-static ]; then
    note "They come with the node packages (bun install)."
    left "ffmpeg" "run: bun install  (then ./setup again)"
  else
    note "The copy from bun install does not run on this machine. Fallback: a static build into ~/.local/bin"
    note "($([ "$OS" = macos ] && echo ffmpeg.martin-riedl.de || echo johnvansickle.com), no sudo)."
    if ask "Download ffmpeg + ffprobe into ~/.local/bin now?"; then
      install_ffmpeg && ok "ffmpeg $(first_line ffmpeg -version | awk '{print $3}') installed in ~/.local/bin" || bad "ffmpeg download failed"
    fi
    { has ffmpeg && has ffprobe; } || left "ffmpeg" "download a static ffmpeg + ffprobe into ~/.local/bin"
  fi
fi

if [ -d node_modules/playwright ]; then
  if cr=$(bun scripts/install/chromium.ts 2>/dev/null); then
    ok "Chromium for rendering ($(echo "$cr" | grep -oE '(chromium|chrome)-[0-9]+' | head -1))"
  else
    bad "Chromium for rendering is missing"
    note "Playwright downloads it (~150 MB) into its own cache. It is only used to render film frames."
    if ask "Download Chromium now?"; then
      if bunx playwright install chromium && bun scripts/install/chromium.ts >/dev/null 2>&1; then ok "Chromium installed"
      else bad "Chromium install failed"; left "chromium" "run: bunx playwright install chromium"; fi
    else left "chromium" "run: bunx playwright install chromium"; fi
    [ "$OS" = linux ] && note "On Linux Chromium may also need system libraries: sudo env PATH=\"$PATH\" bunx playwright install-deps chromium"
  fi
else
  bad "Chromium: needs the node packages first"
fi

if [ -f vendor/motion-design/SKILL.md ]; then ok "motion-design engine (vendored in vendor/motion-design)"
else bad "vendor/motion-design is missing: the repo copy is incomplete"; left "engine" "run: git checkout -- vendor"; fi

# ---------------------------------------------------------------- 4. PATH
step "4. PATH"
need_path=""
for d in "$HOME/.local/bin" "$BUN_BIN"; do
  [ -d "$d" ] || continue
  case ":$ORIG_PATH:" in *":$d:"*) ;; *) need_path="$need_path $d" ;; esac
done
RC=$(shell_rc)
if [ -z "$need_path" ]; then ok "~/.local/bin and bun are on your PATH"
elif [ -n "$RC" ] && grep -qF "$PATH_MARK" "$RC" 2>/dev/null; then
  ok "PATH line already in $RC"; note "Open a new terminal (or run: source $RC) to use it."
else
  todo "Not on your PATH yet:$need_path"
  if [ -z "$RC" ]; then
    note "Add this to your shell profile: export PATH=\"\$HOME/.local/bin:\$HOME/.bun/bin:\$PATH\""
  elif ask "Add them to $RC?"; then
    printf '\n%s\nexport PATH="$HOME/.local/bin:$HOME/.bun/bin:$PATH"\n' "$PATH_MARK" >> "$RC"
    ok "Added to $RC. Open a new terminal (or run: source $RC) to use it."
  else
    note "Add this to $RC yourself: export PATH=\"\$HOME/.local/bin:\$HOME/.bun/bin:\$PATH\""
  fi
fi

# ---------------------------------------------------------------- 5. settings
step "5. Settings (.env)"
if [ "$MODE" = check ]; then
  if [ -f .env ]; then ok ".env exists$([ -n "$(env_get ELEVENLABS_API_KEY)" ] && echo ', ElevenLabs key set')"
    [ -n "$(env_get STUDIO_TOKEN)" ] || todo "no STUDIO_TOKEN: only this Mac and Tailscale can open the studio (./setup adds one)"
  else todo ".env not created yet (./setup creates it)"; fi
else
  created=0
  if [ ! -f .env ]; then
    ( umask 077; cp .env.example .env ); chmod 600 .env; created=1
    ok "Created .env from .env.example"
  else
    ok ".env exists (kept; only missing keys are filled)"
  fi
  # add keys that are in .env.example but not in .env, with the example's value
  while IFS= read -r line; do
    case "$line" in ""|\#*) continue ;; esac
    k=${line%%=*}
    env_has "$k" || { env_set "$k" "${line#*=}"; note "added $k"; }
  done < .env.example
  if [ $created = 1 ]; then
    ask_value "Port for the app" "${PORT:-4322}"
    case "$REPLY" in *[!0-9]*|"") todo "\"$REPLY\" is not a port, using 4322"; REPLY=4322 ;; esac
    env_set PORT "$REPLY"; ok "PORT=$REPLY"
  fi
  if [ -z "$(env_get STUDIO_TOKEN)" ]; then
    tok=$(openssl rand -hex 32 2>/dev/null || od -An -N32 -tx1 /dev/urandom | tr -d ' \n')
    if [ ${#tok} = 64 ]; then env_set STUDIO_TOKEN "$tok"; ok "STUDIO_TOKEN generated (not shown; make login-link prints the login link)"
    else todo "could not generate STUDIO_TOKEN: add a long random value to .env yourself"; fi
    tok=
  fi
  if [ -z "$(env_get CLAUDE_BIN)" ] && has claude; then
    env_set CLAUDE_BIN "$(command -v claude)"; ok "CLAUDE_BIN=$(command -v claude)"
  fi
  if [ $created = 1 ] && [ -z "$(env_get ELEVENLABS_API_KEY)" ]; then
    note "Optional: an ElevenLabs API key lets the video page generate voices. You can add it later in .env."
    ask_secret "ElevenLabs API key"
    if [ -n "$REPLY" ]; then env_set ELEVENLABS_API_KEY "$REPLY"; ok "ElevenLabs key saved in .env (not shown)"; fi
    REPLY=
  fi
  chmod 600 .env
fi
APP_PORT=$(env_get PORT | tr -dc '0-9'); APP_PORT=${APP_PORT:-${PORT:-4322}}
URL="http://localhost:$APP_PORT"

# ---------------------------------------------------------------- 6. database
step "6. Database"
DB=$(env_get DB_PATH); DB=${DB:-./data/studio.db}
if [ "$MODE" = check ]; then
  if [ -f "$DB" ]; then ok "database $DB"; else todo "database not created yet (./setup or the first start creates it)"; fi
elif has bun && [ -d node_modules/drizzle-orm ]; then
  if out=$(bun src/server/db/migrate.ts 2>&1); then
    ok "database ready ($DB)"
    # starter sound effects (Mixkit, free licence) into data/video/sfx; skips what is there, never fatal
    if out=$(bun scripts/video/sfx-seed.ts 2>&1); then ok "$(echo "$out" | tail -1)"
    else note "sound effects not downloaded (offline?): the Sounds page has a button for it"; fi
  else bad "database migration failed"; note "$(echo "$out" | tail -3)"; left "database" "run: bun src/server/db/migrate.ts"; fi
else
  bad "database: needs bun and the node packages first"
fi

# ---------------------------------------------------------------- 7. start
step "7. Start"
running=0
curl -s -m 2 "$URL/api/settings" >/dev/null 2>&1 && running=1
if [ $running = 1 ]; then ok "ClaudeMotionStudio is running on $URL"
elif [ "$MODE" = check ]; then todo "not running (start it with: make start)"
elif [ "$BLOCKED" = 1 ]; then todo "Not starting yet: finish the items below first."
elif [ $START = 0 ]; then todo "Skipped (--no-start). Start it with: make start"
elif ask "Start ClaudeMotionStudio now (in the background)?"; then
  if PORT=$APP_PORT make start; then
    running=1; ok "Running on $URL"
    if [ "$YES" != 1 ] && [ "$HAVE_TTY" = 1 ]; then
      if [ "$OS" = macos ]; then open "$URL"; else xdg-open "$URL" >/dev/null 2>&1 || true; fi
    fi
  else bad "start failed (see data/studio.err.log)"; left "start" "run: make start  (then: make logs)"; fi
else todo "Start it later with: make start"; fi

# ---------------------------------------------------------------- summary
if [ -n "$LEFT" ]; then
  step "Still to do"
  printf '%s' "$LEFT" | while IFS='|' read -r what fix; do [ -n "$what" ] && bad "$what: $fix"; done
  note "Then run ./setup again."
  exit 1
fi

step "All set"
if [ $running = 1 ]; then
  topic=$(curl -s -m 3 "$URL/api/settings" | grep -oE '"ntfy_topic":"[^"]*"' | sed 's/.*:"//; s/"$//')
  todo "Open $URL"
else
  todo "Start it: make start   then open $URL"
fi
todo "Add a project: click + next to Projects in the sidebar, paste a description and a GitHub repo."
todo "Phone notifications (ntfy): install the ntfy app and subscribe to your topic on ntfy.sh."
if [ -n "${topic:-}" ]; then note "Your topic: $topic   (or open https://ntfy.sh/$topic)"
else note "Find your topic once the app runs: curl -s $URL/api/settings | grep -o '\"ntfy_topic\":\"[^\"]*\"'"; fi
todo "Useful: make status · make logs · make pause · make stop · ./setup --check"
exit 0
