#!/bin/bash
# SPDX-License-Identifier: Apache-2.0
# Scraptron worker installer for macOS and Linux (Windows: install.ps1). Served by Scraptron at /install.sh.
# Needs SCRAPTRON_SERVER and SCRAPTRON_WORKER_TOKEN (shown once in Scraptron → Workers → Add a machine).
#   SCRAPTRON_SERVICE=1   start at login (macOS LaunchAgent, Linux systemd user service) instead of running here
#   SCRAPTRON_NO_START=1  install only
set -euo pipefail
: "${SCRAPTRON_SERVER:?set SCRAPTRON_SERVER (copy the full line from Scraptron)}"
: "${SCRAPTRON_WORKER_TOKEN:?set SCRAPTRON_WORKER_TOKEN (copy the full line from Scraptron)}"

DIR="${SCRAPTRON_HOME:-$HOME/.scraptron}"
# A machine set up before the rename keeps its folder: its chats know their worktrees by that path.
if [ -z "${SCRAPTRON_HOME:-}" ] && [ ! -e "$DIR" ] && [ -d "$HOME/.hq" ]; then DIR="$HOME/.hq"; fi
here="$(uname -s)-$(uname -m)"

mkdir -p "$DIR/bin"
chmod 700 "$DIR"
echo "Downloading scraptron from $SCRAPTRON_SERVER …"
# The token goes to curl on stdin, not its command line (other users could read that with ps).
# One big file over a slow line: a cut connection is tried again, a refusal isn't.
tmp="$DIR/bin/scraptron.tmp"
quiet=-sS
if [ -t 2 ]; then quiet=--progress-bar; fi
try=1
while :; do
  cut=0
  code="$(printf 'header = "Authorization: Bearer %s"\n' "$SCRAPTRON_WORKER_TOKEN" | curl "$quiet" -L -K - "$SCRAPTRON_SERVER/download/scraptron?platform=$here" -o "$tmp" -w '%{http_code}')" || cut=1
  if [ "$cut" = 0 ] && [ "$code" = 200 ]; then break; fi
  rm -f "$tmp"
  if [ "$cut" = 0 ]; then
    case "$code" in
      401) echo "$SCRAPTRON_SERVER doesn't know this token. In Scraptron → Settings → Workers, press New token on this machine and copy the full line again." >&2 ;;
      404) echo "$SCRAPTRON_SERVER has no scraptron for $here yet. Its admin adds it with: make worker-binaries" >&2 ;;
      *) echo "$SCRAPTRON_SERVER answered $code instead of the download. Try again in a minute." >&2 ;;
    esac
    exit 1
  fi
  if [ "$try" = 3 ]; then
    echo "The download from $SCRAPTRON_SERVER was cut off 3 times. Your token is not the problem: check this machine's connection and run the same line again." >&2
    exit 1
  fi
  try=$((try + 1))
  echo "The download was cut off. Trying again ($try of 3) …" >&2
  sleep 3
done
chmod 755 "$DIR/bin/scraptron.tmp"
mv "$DIR/bin/scraptron.tmp" "$DIR/bin/scraptron"

# Settings readable only by you (the token lets this machine act as a worker).
( umask 077; printf 'SCRAPTRON_SERVER=%q\nSCRAPTRON_WORKER_TOKEN=%q\nSCRAPTRON_WORKSPACES=%q\n' "$SCRAPTRON_SERVER" "$SCRAPTRON_WORKER_TOKEN" "$DIR/workspaces" > "$DIR/worker.env" )

# What agents need on this machine, and how to install what's missing (the worker notices it within a minute).
missing=0
for t in claude codex git; do
  if command -v "$t" >/dev/null 2>&1 || [ -x "$HOME/.local/bin/$t" ]; then echo "  found $t"; continue; fi
  missing=1
  case "$t" in
    claude) how="curl -fsSL https://claude.ai/install.sh | bash   (then run claude once to sign in)" ;;
    codex) how="npm install -g @openai/codex   (needs Node.js; then run codex login)" ;;
    git) if [ "$(uname -s)" = Darwin ]; then how="xcode-select --install"
         elif command -v apt-get >/dev/null 2>&1; then how="sudo apt install -y git"
         elif command -v dnf >/dev/null 2>&1; then how="sudo dnf install -y git"
         elif command -v pacman >/dev/null 2>&1; then how="sudo pacman -S git"
         else how="your system's package manager"; fi ;;
  esac
  echo "  missing $t: install with  $how"
done
if [ "$missing" = 1 ]; then echo "  Agents need git and Claude Code or Codex (or Gemini CLI: npm install -g @google/gemini-cli). The worker notices new tools within a minute."; fi

if [ "${SCRAPTRON_SERVICE:-0}" = 1 ] && [ "$(uname -s)" = Darwin ]; then
  plist="$HOME/Library/LaunchAgents/dev.scraptron.worker.plist"
  mkdir -p "$HOME/Library/LaunchAgents"
  cat > "$plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>dev.scraptron.worker</string>
  <key>ProgramArguments</key><array><string>/bin/bash</string><string>-c</string><string>set -a; . "$DIR/worker.env"; exec "$DIR/bin/scraptron" worker</string></array>
  <key>RunAtLoad</key><true/><key>KeepAlive</key><true/>
  <key>StandardOutPath</key><string>$DIR/worker.log</string><key>StandardErrorPath</key><string>$DIR/worker.log</string>
</dict></plist>
PLIST
  launchctl unload "$plist" 2>/dev/null || true
  # The same worker under its old name: two would fight over one connection.
  old="$HOME/Library/LaunchAgents/dev.agenthq.worker.plist"
  if [ -f "$old" ]; then launchctl unload "$old" 2>/dev/null || true; rm -f "$old"; fi
  launchctl load "$plist"
  echo "Installed. The worker starts at login (log: $DIR/worker.log)."
  exit 0
fi

if [ "${SCRAPTRON_SERVICE:-0}" = 1 ] && [ "$(uname -s)" = Linux ]; then
  if ! command -v systemctl >/dev/null 2>&1 || ! systemctl --user show-environment >/dev/null 2>&1; then
    echo "No systemd user session here, so the worker can't start at login. Start it by hand:" >&2
    echo "  set -a; . $DIR/worker.env; $DIR/bin/scraptron worker" >&2
    exit 1
  fi
  unit_dir="${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user"
  mkdir -p "$unit_dir"
  cat > "$unit_dir/scraptron-worker.service" <<UNIT
[Unit]
Description=Scraptron worker
After=network-online.target

[Service]
ExecStart=/bin/bash -c 'set -a; . "$DIR/worker.env"; exec "$DIR/bin/scraptron" worker'
Restart=always
RestartSec=5
StandardOutput=append:$DIR/worker.log
StandardError=append:$DIR/worker.log

[Install]
WantedBy=default.target
UNIT
  systemctl --user daemon-reload
  systemctl --user enable scraptron-worker.service >/dev/null
  systemctl --user restart scraptron-worker.service
  echo "Installed. The worker starts at login (log: $DIR/worker.log)."
  echo "To keep it running while you're signed out: loginctl enable-linger $USER"
  exit 0
fi

if [ "${SCRAPTRON_NO_START:-0}" = 1 ]; then
  echo "Installed. Start it with: set -a; . $DIR/worker.env; $DIR/bin/scraptron worker"
  exit 0
fi

echo "Starting the worker (Ctrl-C to stop) …"
set -a
. "$DIR/worker.env"
set +a
exec "$DIR/bin/scraptron" worker
