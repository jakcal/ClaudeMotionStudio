#!/usr/bin/env bash
# Online installer for ClaudeMotionStudio:
#   curl -fsSL https://raw.githubusercontent.com/jakcal/ClaudeMotionStudio/main/install.sh | bash
# Clones (or updates) the repo into $CMS_DIR (default ~/ClaudeMotionStudio), then runs ./setup.
# Options after `bash -s --` go to ./setup, e.g. `| bash -s -- --yes`.
set -e

REPO=${CMS_REPO:-https://github.com/jakcal/ClaudeMotionStudio.git}
DIR=${CMS_DIR:-$HOME/ClaudeMotionStudio}

say() { printf '%s\n' "$*"; }
fail() { printf '✗ %s\n' "$*" >&2; exit 1; }

say "ClaudeMotionStudio installer"

# git (on macOS /usr/bin/git is a stub until Apple's Command Line Tools are installed)
if ! command -v git >/dev/null || { [ "$(uname -s)" = Darwin ] && [ "$(command -v git)" = /usr/bin/git ] && ! xcode-select -p >/dev/null 2>&1; }; then
  if [ "$(uname -s)" = Darwin ]; then
    xcode-select --install 2>/dev/null || true
    fail "git is missing. A window to install Apple's Command Line Tools should be open: finish it, then run this command again."
  fi
  fail "git is missing. Install it (e.g. sudo apt-get install -y git), then run this command again."
fi

if [ -d "$DIR/.git" ]; then
  say "→ Updating $DIR"
  git -C "$DIR" pull --ff-only || fail "Could not update $DIR (local changes?). Fix it or set CMS_DIR to another folder."
elif [ -e "$DIR" ]; then
  fail "$DIR exists and is not a git checkout. Move it away or set CMS_DIR=/another/folder."
else
  say "→ Cloning into $DIR"
  git clone "$REPO" "$DIR" || fail "Clone failed. If the repo is private, use: gh repo clone jakcal/ClaudeMotionStudio && cd ClaudeMotionStudio && ./setup"
fi

cd "$DIR"
# give ./setup the keyboard back (stdin is this script when piped from curl)
if { exec 3</dev/tty; } 2>/dev/null; then
  exec 3<&-
  exec ./setup "$@" </dev/tty
fi
exec ./setup "$@"
