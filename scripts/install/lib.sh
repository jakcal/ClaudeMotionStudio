# Helpers for ./setup: output, questions, platform, installers. Plain bash 3.2 (macOS default).
# shellcheck shell=bash

# ---- output (colours only on a terminal) ----
if [ -t 1 ] && [ -z "${NO_COLOR:-}" ]; then
  C_B=$'\033[1m'; C_G=$'\033[32m'; C_R=$'\033[31m'; C_C=$'\033[36m'; C_Y=$'\033[33m'; C_D=$'\033[2m'; C_N=$'\033[0m'
else
  C_B=; C_G=; C_R=; C_C=; C_Y=; C_D=; C_N=
fi
step() { printf '\n%s%s%s\n' "$C_B" "$*" "$C_N"; }
ok()   { printf '  %s✓%s %s\n' "$C_G" "$C_N" "$*"; }
bad()  { printf '  %s✗%s %s\n' "$C_R" "$C_N" "$*"; }
todo() { printf '  %s→%s %s\n' "$C_C" "$C_N" "$*"; }
note() { printf '    %s%s%s\n' "$C_D" "$*" "$C_N"; }
die()  { printf '\n%s✗ %s%s\n' "$C_R" "$*" "$C_N"; exit 1; }

# Things still missing at the end: "name|what to do" lines.
LEFT=""; BLOCKED=0
left() { LEFT="${LEFT}$1|$2"$'\n'; [ "$1" = "claude login" ] || BLOCKED=1; }

# ---- questions (read from /dev/tty so `curl | bash` works) ----
# MODE: install | check. YES=1 answers yes to everything.
HAVE_TTY=0
if { exec 3</dev/tty; } 2>/dev/null; then HAVE_TTY=1; fi

# ask "Install bun now?" -> 0 = yes
ask() {
  [ "$MODE" = check ] && return 1
  if [ "$YES" = 1 ]; then todo "$1 yes (--yes)"; return 0; fi
  if [ "$HAVE_TTY" != 1 ]; then todo "$1 skipped: no terminal to ask (re-run with --yes)"; return 1; fi
  local a
  printf '  %s?%s %s [Y/n] ' "$C_Y" "$C_N" "$1"
  IFS= read -r a <&3 || a=n
  case "$a" in ""|y|Y|yes|Yes|YES) return 0 ;; *) return 1 ;; esac
}

# ask_value "Port" 4322 -> REPLY (default when not interactive)
ask_value() {
  REPLY=$2
  [ "$YES" = 1 ] || [ "$HAVE_TTY" != 1 ] || [ "$MODE" = check ] && return 0
  local a
  printf '  %s?%s %s [%s] ' "$C_Y" "$C_N" "$1" "$2"
  IFS= read -r a <&3 || a=
  [ -n "$a" ] && REPLY=$a
  return 0
}

# ask_secret "ElevenLabs API key" -> REPLY, never echoed. Empty = skipped.
ask_secret() {
  REPLY=
  [ "$YES" = 1 ] || [ "$HAVE_TTY" != 1 ] || [ "$MODE" = check ] && return 0
  printf '  %s?%s %s (input hidden, Enter to skip): ' "$C_Y" "$C_N" "$1"
  IFS= read -rs REPLY <&3 || REPLY=
  printf '\n'
  REPLY=$(printf '%s' "$REPLY" | tr -d '[:space:]')
}

# ---- platform ----
detect_platform() {
  OS=$(uname -s); ARCH=$(uname -m)
  case "$OS" in
    Darwin) OS=macos
      # a Rosetta shell reports x86_64 on Apple Silicon
      [ "$(sysctl -n hw.optional.arm64 2>/dev/null)" = 1 ] && ARCH=arm64 ;;
    Linux) OS=linux ;;
    *) die "Unsupported system: $OS. ClaudeMotionStudio runs on macOS and Linux." ;;
  esac
  case "$ARCH" in
    x86_64|amd64) ARCH=x64 ;;
    arm64|aarch64) ARCH=arm64 ;;
    *) die "Unsupported processor: $ARCH. Supported: x86_64 and arm64." ;;
  esac
}

# On macOS, /usr/bin/git and /usr/bin/make are stubs until the Command Line Tools are installed:
# running them pops a dialog. Treat them as missing instead.
has() {
  local p; p=$(command -v "$1" 2>/dev/null) || return 1
  if [ "$OS" = macos ] && [ "${p%/*}" = /usr/bin ]; then
    case "$1" in git|make) xcode-select -p >/dev/null 2>&1 || return 1 ;; esac
  fi
  return 0
}

first_line() { "$@" 2>/dev/null | head -1; }

linux_pkg_hint() { # what to run to get system packages on Linux (we never sudo ourselves)
  if command -v apt-get >/dev/null; then echo "sudo apt-get install -y $*"
  elif command -v dnf >/dev/null; then echo "sudo dnf install -y $*"
  elif command -v pacman >/dev/null; then echo "sudo pacman -S --needed $*"
  elif command -v apk >/dev/null; then echo "sudo apk add $*"
  else echo "install with your package manager: $*"; fi
}

# ---- installers (no sudo, no Homebrew) ----
install_bun() { curl -fsSL https://bun.sh/install | bash; }
install_claude() { curl -fsSL https://claude.ai/install.sh | bash; }

# Static ffmpeg + ffprobe into ~/.local/bin. Only a fallback: the app normally uses the ones from `bun install`.
# macOS: ffmpeg.martin-riedl.de (signed static builds, separate arm64 / x86_64). Linux: johnvansickle.com,
# then martin-riedl as a second source.
install_ffmpeg() {
  local tmp dest=$HOME/.local/bin a f ok=0
  tmp=$(mktemp -d) || return 1
  mkdir -p "$dest"
  if [ "$OS" = macos ]; then
    a=amd64; [ "$ARCH" = arm64 ] && a=arm64
    for f in ffmpeg ffprobe; do
      curl -fL --progress-bar -o "$tmp/$f.zip" "https://ffmpeg.martin-riedl.de/redirect/latest/macos/$a/release/$f.zip" &&
        unzip -oq "$tmp/$f.zip" -d "$tmp/$f" || { rm -rf "$tmp"; return 1; }
    done
    ok=1
  else
    a=amd64; [ "$ARCH" = arm64 ] && a=arm64
    if curl -fL --progress-bar -o "$tmp/ff.tar.xz" "https://johnvansickle.com/ffmpeg/releases/ffmpeg-release-$a-static.tar.xz" &&
      mkdir -p "$tmp/x" && tar -xJf "$tmp/ff.tar.xz" -C "$tmp/x"; then
      mkdir -p "$tmp/ffmpeg" "$tmp/ffprobe"
      cp "$tmp"/x/*/ffmpeg "$tmp/ffmpeg/" && cp "$tmp"/x/*/ffprobe "$tmp/ffprobe/" && ok=1
    fi
    if [ $ok = 0 ]; then
      ok=1
      for f in ffmpeg ffprobe; do
        curl -fL --progress-bar -o "$tmp/$f.zip" "https://ffmpeg.martin-riedl.de/redirect/latest/linux/$a/release/$f.zip" &&
          unzip -oq "$tmp/$f.zip" -d "$tmp/$f" || ok=0
      done
    fi
  fi
  if [ $ok = 1 ]; then
    for f in ffmpeg ffprobe; do
      chmod +x "$tmp/$f/$f" 2>/dev/null
      # the binary must run here (right OS and processor) before it goes on PATH
      if ! "$tmp/$f/$f" -version >/dev/null 2>&1; then ok=0; break; fi
    done
  fi
  if [ $ok = 1 ]; then
    for f in ffmpeg ffprobe; do mv -f "$tmp/$f/$f" "$dest/$f"; done
    [ "$OS" = macos ] && xattr -d com.apple.quarantine "$dest/ffmpeg" "$dest/ffprobe" 2>/dev/null
  fi
  rm -rf "$tmp"
  [ $ok = 1 ]
}

# ---- PATH line in the shell profile ----
PATH_MARK="# added by ClaudeMotionStudio ./setup"
shell_rc() {
  case "$(basename "${SHELL:-}")" in
    zsh) echo "$HOME/.zshrc" ;;
    bash) if [ "$OS" = macos ]; then echo "$HOME/.bash_profile"; else echo "$HOME/.bashrc"; fi ;;
    *) echo "" ;;
  esac
}

# ---- .env ----
# env_get KEY -> value from .env ("" if absent)
env_get() { [ -f .env ] && sed -n "s/^$1=//p" .env | tail -1; }
env_has() { [ -f .env ] && grep -q "^$1=" .env; }

# env_set KEY VALUE: replace or append, in pure bash so the value never shows up in a process list.
env_set() {
  local key=$1 val=$2 line done=0 tmp=.env.tmp.$$
  ( umask 077
    : > "$tmp"
    if [ -f .env ]; then
      while IFS= read -r line || [ -n "$line" ]; do
        if [ $done = 0 ] && [ "${line%%=*}" = "$key" ] && [ "$line" != "${line#*=}" ]; then
          printf '%s=%s\n' "$key" "$val" >> "$tmp"; done=1
        else
          printf '%s\n' "$line" >> "$tmp"
        fi
      done < .env
    fi
    [ $done = 1 ] || printf '%s=%s\n' "$key" "$val" >> "$tmp"
  )
  mv -f "$tmp" .env && chmod 600 .env
}
