"""Run the real installer for the docs' install video and keep its first output for the terminal replay.

    python3 -I scripts/docs-media/install-run.py <port>

Needs the binary in /tmp/scraptron-test/rel (README step 1) and an empty `scraptron_install` database (or the one
named in SCRAPTRON_INSTALL_DB) on the dev Postgres (its address comes from .env, so the password never goes on a command line). The server keeps
running in the background; its pid is in /tmp/scraptron-test/install/pid and its log in server.log. Each line
of the first 8 seconds goes to out.jsonl as {"t": seconds, "line": …}, which `flows.mjs … install` replays.
"""
import json
import os
import subprocess
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
OUT = Path("/tmp/scraptron-test/install")


def main():
    port = sys.argv[1]
    dev = next((line.split("=", 1)[1].strip() for line in (ROOT / ".env").read_text().splitlines()
                if line.startswith("DATABASE_URL=")), "postgres://scraptron:scraptron@127.0.0.1:5445/scraptron")
    OUT.mkdir(parents=True, exist_ok=True)
    env = dict(os.environ,
               SCRAPTRON_HOME=str(OUT / "home" / ".scraptron"),
               SCRAPTRON_DOWNLOAD="file:///tmp/scraptron-test/rel",
               DATABASE_URL=dev.rsplit("/", 1)[0] + "/" + os.environ.get("SCRAPTRON_INSTALL_DB", "scraptron_install"),
               SCRAPTRON_PORT=port)
    if os.fork():
        return  # the child keeps the server and its output
    os.setsid()
    p = subprocess.Popen(["sh", str(ROOT / "scripts" / "install.sh")], env=env,
                         stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
    (OUT / "pid").write_text(str(p.pid))
    start = time.time()
    with open(OUT / "out.jsonl", "w") as replay, open(OUT / "server.log", "w") as log:
        for line in p.stdout:
            log.write(line)
            log.flush()
            if time.time() - start < 8:
                replay.write(json.dumps({"t": round(time.time() - start, 2), "line": line.rstrip("\n")}) + "\n")
                replay.flush()


if __name__ == "__main__":
    main()
