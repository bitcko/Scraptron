# Docs screenshots and videos

The pictures and demo videos on `/docs` come from a real Scraptron with real agents, made again with
these scripts whenever the app changes. Nothing here needs a package: headless Chrome (driven over the
DevTools protocol, `cdp.mjs`), `ffmpeg` (with libx264) and `cwebp`.

| File | What it does |
| --- | --- |
| `../demo-seed.py` | Fills a throwaway server with the demo company: the Tip calculator and Docs site projects, the Web team (Bo, Fay, Dee) with Rae as reviewer, tasks in each column, Sam (a second person), and a second machine (Studio Mac mini) shared with Sam. Writes the ids to `seed.json`. |
| `shots.json`, `shots.mjs` | Screenshots of states the seed makes on its own (no agents), taken into `landing/public/docs/shots/*.webp`. Shots of states that agents make are taken by the videos. |
| `record.mjs`, `videos/*.mjs` | One video each, recorded with Chrome's screencast while the script drives the page like a person (a drawn pointer, burned-in captions). Waits for agents are cut. Writes `landing/public/docs/video/<name>.mp4`, `.vtt` and a `.webp` poster, and the shots of states that don't last (a plan waiting for approval, stories, a running sprint, a review verdict, a chat's changes). |
| `terminal.html` | A terminal window for videos, replaying the real output of a command captured beforehand. |

## Make them again

```bash
cargo build && (cd web && npx vite build)
scripts/throwaway-server.sh start docs 4797
python3 -I scripts/demo-seed.py docs 4797
"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" --headless=new --remote-debugging-port=9333 \
  --user-data-dir=/tmp/scraptron-test/chrome --hide-scrollbars >/dev/null 2>&1 &
make docs-shots          # first-steps (any shot by name: node scripts/docs-media/shots.mjs docs 4797 first-steps)
make docs-videos         # hero, sprint-flow, board, second-machine: real Claude Code runs (the sprint alone takes about 40 min)
```

When the dev database runs under another Compose project name (an older checkout), set
`COMPOSE_PROJECT_NAME` for `throwaway-server.sh` (for example `COMPOSE_PROJECT_NAME=agent-hq`).

**The install video** needs a server started by the real installer, so it shows a first run:

1. A binary with the web app inside, where the installer can "download" it:
   `SCRAPTRON_EMBED_WEB=1 cargo build && mkdir -p /tmp/scraptron-test/rel/latest/download && cp target/debug/scraptron /tmp/scraptron-test/rel/latest/download/scraptron-$(uname -s)-$(uname -m)`
2. A database of its own (`CREATE DATABASE scraptron_install` on the dev Postgres), then
   `python3 -I scripts/docs-media/install-run.py <port>`. It runs `scripts/install.sh` with
   `SCRAPTRON_HOME=/tmp/scraptron-test/install/home/.scraptron`, `SCRAPTRON_DOWNLOAD=file:///tmp/scraptron-test/rel`,
   `DATABASE_URL=…/scraptron_install` and that `SCRAPTRON_PORT`, and saves each output line as `{"t": seconds, "line": …}`
   to `/tmp/scraptron-test/install/out.jsonl`. It keeps your own `HOME`, so agents keep their sign-in.
   To build that binary without touching the one a running throwaway server uses, add
   `CARGO_TARGET_DIR=/tmp/scraptron-test/rel-target` to step 1 and copy from there.
3. `node scripts/docs-media/record.mjs install <port> install`

The terminal replays that output with the home folder shown as `/Users/you` and the port as 4780.

## Clean up

```bash
scripts/throwaway-server.sh stop docs
kill $(cat /tmp/scraptron-test/install/pid); kill "$(pgrep -f 'scraptron-test/install/home')"
pkill -f "remote-debugging-port=9333"
```

Workers started by the seed and the second-machine video stop when their server does; their `pid` files are in
`/tmp/scraptron-test/docs/studio` and `/tmp/scraptron-test/docs/office`.

## Writing a video script

`export default async ({ tab, rec, api, until, seed, shot, log, sleep }) => { … }`

- `tab.goto(path)`, `tab.click(target)`, `tab.type(text)`, `tab.key('Enter')`, `tab.drag(from, to)`, `tab.scrollTo(target)`.
  A target is what a person sees: a button's or link's text, `label:<aria-label>`, `card:<title>` (a board card), or
  `css:<selector>`. `scrollTo` waits up to 15 s for its target, since parts of a page load after it.
- `tab.caption(text)` shows a caption (and writes it to the `.vtt`); `''` hides it.
- `rec.start()` once the first page is ready; `rec.pause()` before waiting for agents and `rec.resume()` after, so the
  wait is cut. `rec.posterAt = seconds` picks the poster frame.
- `until(() => …, minutes)` polls the API; `shot(name)` saves a docs screenshot of the page as it is now.

Keep agent tasks tiny: each video's prompts ask for one or two small changes.

## What to expect from a real run

- **Starting a sprint doesn't start its work**: its items go to To do. `sprint-flow` drags one card to Queued on
  camera and queues the rest through the API, and accepts subtasks off camera as Rae passes them (a story is done
  when its subtasks are).
- **The reviewer can end a turn without a verdict** (seen on browser-check subtasks with nothing to diff). The task
  stays in Review with "failed"; accept it by hand.
- **Rae sends a task back at most three times.** After that it waits in Review with no verdict for the person
  ("Your call"); `sprint-flow.mjs` accepts those by hand too.
- **A review chat can stall** (seen 2026-12-10: tool calls an hour apart). `sprint-flow.mjs` accepts a subtask
  by hand when it has sat in Review for 20 minutes with no verdict.
- **Merges can conflict** when several agents edit `index.html` and `README.md`. Ask the agent in its chat to merge
  main into its branch, then merge again. The 2026-12-07 sprint video had a conflict toast on camera; it was cut
  out with ffmpeg (`select='not(between(t,A,B))'`) and the `.vtt` shifted to match.
- Video sizes must be even (H.264): `record.mjs` rounds `--width` and `--height`.
- The add-machine shot shows a worker token of the throwaway server; the script makes a new one right after, so
  the pictured one no longer works.
