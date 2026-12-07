#!/bin/sh
# The one-step install on a clean machine: a container with only Postgres's programs (postgres:17-alpine),
# the installer and a Linux build of scraptron (make release in Docker, or BINARY=...). It installs, starts,
# serves the web app from inside the binary, creates the owner and signs in. Test password only.
set -eu
cd "$(dirname "$0")/.."
BINARY="${BINARY:-target/linux-aarch64/release/scraptron}"
PLATFORM="${PLATFORM:-linux/arm64}"
[ -x "$BINARY" ] || { echo "no Linux build at $BINARY" >&2; exit 1; }
docker run --rm --platform "$PLATFORM" --user postgres -e HOME=/var/lib/postgresql \
  -v "$PWD/$BINARY:/tmp/scraptron:ro" -v "$PWD/scripts/install.sh:/tmp/install.sh:ro" \
  postgres:17-alpine sh -c '
    set -eu
    SCRAPTRON_BINARY=/tmp/scraptron sh /tmp/install.sh > /tmp/serve.log 2>&1 &
    for i in $(seq 1 60); do wget -qO /tmp/page http://127.0.0.1:4780/ 2>/dev/null && break; sleep 1; done
    grep -q "<div id=\"root\"" /tmp/page || { echo "no web app"; cat /tmp/serve.log; exit 1; }
    js=$(grep -o "/assets/[^\"]*\.js" /tmp/page | head -1)
    wget -qO /dev/null "http://127.0.0.1:4780$js" || { echo "no $js"; exit 1; }
    wget -qO- --header "Content-Type: application/json" --post-data "{\"email\":\"owner@example.com\",\"name\":\"Owner\",\"password\":\"a long test password\"}" http://127.0.0.1:4780/api/auth/setup > /tmp/setup
    wget -qO- -S --header "Content-Type: application/json" --post-data "{\"email\":\"owner@example.com\",\"password\":\"a long test password\"}" http://127.0.0.1:4780/api/auth/login 2>&1 | grep -qi "set-cookie: scraptron_session" || { echo "sign-in failed"; cat /tmp/serve.log; exit 1; }
    ls -ld ~/.scraptron/postgres | grep -q "^drwx------" || { echo "database folder is not private"; exit 1; }
    grep -q "^listen_addresses = .127.0.0.1.$" ~/.scraptron/postgres/data/postgresql.conf
    echo "installed, served the web app, created the owner, signed in"
  '
