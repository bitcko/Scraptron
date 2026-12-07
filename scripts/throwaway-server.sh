#!/usr/bin/env bash
# A throwaway Scraptron for trying things: its own database, its own SCRAPTRON_HOME, an owner account
# with a test password, and the sign-in cookie saved for scripts and screenshots.
#
#   scripts/throwaway-server.sh start <name> <port> [--no-local-worker] [--hosted]
#   scripts/throwaway-server.sh stop  <name>
#
# Data goes to $SCRAPTRON_TEST_DIR/<name> (default /tmp/scraptron-test/<name>): server.log, pid, cookie, workspaces.
# The database is scraptron_<name> on the dev Postgres (make db). Never point this at the real ~/.scraptron.
set -euo pipefail
cd "$(dirname "$0")/.."

cmd=${1:-}; name=${2:-}
[[ -n "$cmd" && -n "$name" && "$name" =~ ^[a-z0-9_]+$ ]] || { sed -n 2,9p "$0"; exit 2; }
dir="${SCRAPTRON_TEST_DIR:-/tmp/scraptron-test}/$name"
db="scraptron_$name"
# The dev database's own name, user and password: an install from before the rename keeps its old ones.
url=${DATABASE_URL:-$(sed -n 's/^DATABASE_URL=//p' .env 2>/dev/null | head -1)}
url=${url:-postgres://scraptron:scraptron@127.0.0.1:5445/scraptron}
base=${url%/*}; login=${base#*://}; dbuser=${login%%:*}
psql() { (cd "$PWD" && docker compose exec -T db psql -U "$dbuser" -d "${url##*/}" -tAc "$1"); }

case "$cmd" in
start)
  port=${3:?port}; shift 3
  extra=(); hosted=""
  for a in "$@"; do
    case "$a" in
      --no-local-worker) extra+=(--no-local-worker) ;;
      --hosted) hosted=1; extra+=(--public-url "http://127.0.0.1:$port") ;;
      *) echo "unknown option $a"; exit 2 ;;
    esac
  done
  [[ -z "$hosted" ]] && extra+=(--dev)
  mkdir -p "$dir"
  [[ "$(psql "SELECT 1 FROM pg_database WHERE datname = '$db'")" == 1 ]] || psql "CREATE DATABASE $db" >/dev/null
  [[ -x target/debug/scraptron ]] || cargo build
  [[ -d web/dist ]] || (cd web && npx vite build >/dev/null)
  nohup target/debug/scraptron serve --port "$port" --database-url "$base/$db" \
    --home "$dir" --web-dir web/dist "${extra[@]}" >"$dir/server.log" 2>&1 &
  echo $! >"$dir/pid"
  for _ in $(seq 1 60); do curl -fsS "http://127.0.0.1:$port/api/auth/status" >/dev/null 2>&1 && break; sleep 0.5; done
  code=""
  [[ -n "$hosted" ]] && code=$(cat "$dir/setup-code" 2>/dev/null || true)
  # Test owner (throwaway server only). The body goes on stdin, not the command line.
  printf '{"email":"ceo@example.com","name":"Test CEO","password":"a long password","setup_code":"%s"}' "$code" |
    curl -sS -o /dev/null -D "$dir/headers" -H 'content-type: application/json' -H "origin: http://127.0.0.1:$port" \
      --data-binary @- "http://127.0.0.1:$port/api/auth/setup"
  sed -n 's/^[Ss]et-[Cc]ookie: scraptron_session=\([^;]*\).*/\1/p' "$dir/headers" | tr -d '\r' >"$dir/cookie"
  rm -f "$dir/headers"
  [[ -s "$dir/cookie" ]] || { echo "setup failed; see $dir/server.log"; exit 1; }
  echo "Scraptron ($name) on http://127.0.0.1:$port"
  echo "  owner: ceo@example.com / a long password"
  echo "  cookie: $dir/cookie   log: $dir/server.log"
  ;;
stop)
  if [[ -f "$dir/pid" ]]; then kill "$(cat "$dir/pid")" 2>/dev/null || true; sleep 1; fi
  psql "DROP DATABASE IF EXISTS $db WITH (FORCE)" >/dev/null
  rm -rf "$dir"
  echo "stopped $name, dropped $db, removed $dir"
  ;;
*) sed -n 2,9p "$0"; exit 2 ;;
esac
