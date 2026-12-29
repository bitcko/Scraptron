# Agents that can use the machine: implementation plan

> Executed natively (one session, test-first). Steps use checkboxes.

**Goal:** agents on all four tools can run commands and apps, use a browser, and use simulators and emulators on their worker.

**Architecture:** agent → `scraptron mcp` → `POST /api/pm/machine` (person, mode, share, worker switch) → `ServerMsg::Machine` → `worker/machine/` → `WorkerMsg::MachineDone`, with a picture when there is one. The worker owns every process, so apps outlive a turn and one place cleans up.

**Spec:** [2026-12-28-device-tools-design.md](../specs/2026-12-28-device-tools-design.md)

## Global constraints

- No new dependency. Chrome is driven over its DevTools WebSocket with `tokio-tungstenite`.
- `run` needs Auto. Browser and phones need Accept edits. Lists and output work in every mode. The server decides.
- Someone else's machine: only with the share's `allow_machine`, off by default, also for existing shares.
- `run` answers within 45 s; 3 running commands per chat; 1 MB of output kept; ended after 2 hours unused.
- Everything runs in the worker's guard; `run` writes only in the chat's folder, temp and package caches.
- Only `http` and `https` pages. Simulators and emulators only. One already running is used only by name.

## Review focus

- A dev server that detaches from its shell still ends with Stop.
- An app that ignores `PORT`: the agent sees its output and the address it was given.
- A worker too old to know the message: a plain "update this worker", not a wait until time runs out.
- A share narrowed while an app runs: the app ends.
- Two chats ask for ports at once: different ports.

## Pull request 1: repairs

- [ ] `os::end_marked`, `end_tree` over descendants; every agent process carries `SCRAPTRON_CHAT=<session>`; sweep when its process ends. Test in `tests/worker.rs`: a stand-in that starts a detached child in its own group; the child is gone after Stop.
- [ ] `guard::codex_args(homes, sandbox, network)`: network on in Auto only, never in read-only. Test: listening works with it and fails without it; a closed file stays closed; the database port stays closed, else it stays off.
- [ ] `antigravity::settings`: `execute_url(*)` for the run when a person's MCP server goes along. Test on the settings JSON.

## Pull request 2: commands and browser

- [ ] `protocol`: `MachineAsk` (tagged by `do`), `MachineAnswer { ok, data, picture, error }`, `ServerMsg::Machine`, `WorkerMsg::MachineDone`, `WorkerMsg::Apps`, `protocol::MACHINE` in `can`, `Tools.dev`.
- [ ] `worker/machine/commands.rs`: `run`, `read`, `stop`, `list`, `end_chat`, `sweep`.
- [ ] `worker/machine/browser.rs`: open, screenshot, text, click, type, console.
- [ ] `worker/machine/detect.rs`: what the machine has.
- [ ] Migration `0064_machine_tools.sql`: `workers.allow_machine` (true), `worker_shares.allow_machine` (false), `session_pictures`.
- [ ] `routes/machine.rs`: `/pm/machine`, `/sessions/{id}/apps`, `/sessions/{id}/apps/{app}/stop`, `/sessions/{id}/pictures/{picture}`.
- [ ] `mcp.rs`: the tools; pictures as MCP image content. Claude Code's allow list.
- [ ] Web: worker switch, share tick, what the machine has, running apps strip, pictures in the chat.

## Pull request 3: phones

- [ ] `worker/machine/phones.rs`: list, start, install, open, screenshot, tap, type, swipe, stop, for `simctl` (`idb` for touch) and `adb`.
- [ ] Its tools in `mcp.rs`, and the docs.

Each ends with a live check on real agents and the `finish-change` list.
