#!/bin/sh
# SPDX-License-Identifier: Apache-2.0
# Scraptron in one step, for macOS and Linux (Windows: scripts/install.ps1):
#   curl -fsSL https://github.com/bitcko/Scraptron/releases/latest/download/install.sh | sh
# Downloads scraptron (the server, the web app and this machine's worker in one file), installs Postgres
# when the machine has none, and starts it. Then open http://localhost:4780 and create your account.
#   SCRAPTRON_VERSION=v1.2.3     a release other than the latest
#   SCRAPTRON_DOWNLOAD=URL        where releases are (default: GitHub releases of bitcko/Scraptron)
#   SCRAPTRON_BINARY=FILE         use this scraptron instead of downloading one
#   SCRAPTRON_NO_START=1          install only
#   DATABASE_URL=...              use your own Postgres; nothing is installed for it
set -euo pipefail

DIR="${SCRAPTRON_HOME:-$HOME/.scraptron}"
platform="$(uname -s)-$(uname -m)"
case "$platform" in Linux-arm64) platform=Linux-aarch64 ;; esac
version="${SCRAPTRON_VERSION:-latest}"
base="${SCRAPTRON_DOWNLOAD:-https://github.com/bitcko/Scraptron/releases}"
if [ "$version" = latest ]; then url="$base/latest/download/scraptron-$platform"; else url="$base/download/$version/scraptron-$platform"; fi

mkdir -p "$DIR/bin"
chmod 700 "$DIR"
if [ -n "${SCRAPTRON_BINARY:-}" ]; then
  cp "$SCRAPTRON_BINARY" "$DIR/bin/scraptron.tmp"
else
  echo "Downloading Scraptron for $platform …"
  if ! curl -fsSL "$url" -o "$DIR/bin/scraptron.tmp"; then
    echo "Could not download $url (no build for $platform, or no network)." >&2
    rm -f "$DIR/bin/scraptron.tmp"; exit 1
  fi
fi
chmod 755 "$DIR/bin/scraptron.tmp"
mv "$DIR/bin/scraptron.tmp" "$DIR/bin/scraptron"
echo "Installed $DIR/bin/scraptron"

# Scraptron keeps its data in Postgres. With no DATABASE_URL it runs a database of its own (in $DIR/postgres,
# this machine only), using the Postgres programs installed here.
has_postgres() {
  command -v initdb >/dev/null 2>&1 && return 0
  for d in /opt/homebrew/opt/postgresql@*/bin /usr/local/opt/postgresql@*/bin /usr/lib/postgresql/*/bin /usr/pgsql-*/bin /Applications/Postgres.app/Contents/Versions/latest/bin; do
    [ -x "$d/initdb" ] && return 0
  done
  return 1
}
if [ -z "${DATABASE_URL:-}" ] && ! has_postgres; then
  echo "Installing Postgres (Scraptron keeps its data there) …"
  if [ "$(uname -s)" = Darwin ]; then
    if command -v brew >/dev/null 2>&1; then brew install postgresql@17
    else echo "Install Homebrew (https://brew.sh) or Postgres.app, then run this again." >&2; exit 1; fi
  elif command -v apt-get >/dev/null 2>&1; then sudo apt-get update -qq && sudo apt-get install -y -qq postgresql
  elif command -v dnf >/dev/null 2>&1; then sudo dnf install -y postgresql-server
  elif command -v apk >/dev/null 2>&1; then sudo apk add -q postgresql
  elif command -v pacman >/dev/null 2>&1; then sudo pacman -S --noconfirm postgresql
  else echo "Install Postgres (13 or newer) with your system's package manager, then run this again." >&2; exit 1; fi
fi

# What agents need (the worker notices what you install later within a minute).
for t in claude codex git; do
  command -v "$t" >/dev/null 2>&1 || [ -x "$HOME/.local/bin/$t" ] || echo "  Agents need $t (Claude Code or Codex, and git): Workers in the app shows how to install it."
done

case ":$PATH:" in *":$DIR/bin:"*) ;; *) echo "Add it to your PATH:  export PATH=\"$DIR/bin:\$PATH\"" ;; esac
if [ "${SCRAPTRON_NO_START:-0}" = 1 ]; then
  echo "Start it with:  $DIR/bin/scraptron serve   then open http://localhost:4780"
  exit 0
fi
echo "Starting Scraptron: open http://localhost:4780 and create your account (Ctrl+C stops it)."
exec "$DIR/bin/scraptron" serve
