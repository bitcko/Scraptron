# Agents that can use the machine: what works today, and a design

2026-12-28. Status: **approved by the owner on 2026-12-29** ("all development tools needed for all make"), built on `feat/device-tools`.

## 1. What works today

Checked on a throwaway server on this Mac (Apple silicon, macOS 26) with real agents: Claude Code 2.1.268, Codex 0.172.0, Antigravity CLI 1.6.4, Gemini CLI 0.72.0. Each agent got one message with five steps: `npm install`, start the app in the background, `curl` it, open it in a browser and look at the picture, take a simulator screenshot and look at it.

### Auto

| | Claude Code | Codex | Antigravity | Gemini CLI |
|---|---|---|---|---|
| Install a package | yes | **no**: its sandbox has no network (`SecItemCopyMatching failed -50`) | yes | not run |
| Start the app | yes | **no**: `listen EPERM` | yes | not run |
| App still up after the answer | yes | no | **no**: ends with the turn | not run |
| Browser from the shell | yes, headless Chrome | **no**: Chrome exits 134 | **no**: Chrome's sandbox can't start inside the guard; the agent didn't find `--no-sandbox` | not run |
| iOS Simulator screenshot | yes | **no**: `CoreSimulatorService connection refused` | yes | not run |
| Playwright from the library | yes | yes | **no**: needs an `execute_url` allow rule | not run |

### The other modes

| | Claude Code | Codex | Antigravity | Gemini CLI |
|---|---|---|---|---|
| Accept edits, shell steps | refused, nobody can approve | same failures as Auto | not tried by the agent: Scraptron tells it commands are refused | not run |
| Accept edits, Playwright | yes | yes | no, same rule | not run |
| Ask | refused | fails, read-only sandbox | not tried, told so | not run |
| Plan only | plans only | fails, read-only sandbox | not tried, told so | not run |

**Gemini CLI never ran a step.** Google refuses this Mac's sign-in: "This client is no longer supported for Gemini Code Assist for individuals". From the code: Auto is mapped to `auto_edit`, so it would run no shell commands.

### Tried directly, in a sandbox with the guard's blocked programs (not through an agent)

- iOS Simulator: boot, open a URL, screenshot, and a tap through `idb` work. Opening the Simulator window doesn't (`open` is blocked on purpose).
- Android: a headless emulator booted in 22 s; `adb` and a screenshot work. Tap and type were not tried.
- `swift build` fails (it starts a sandbox of its own) and works with `--disable-sandbox`. A full `xcodebuild` of an app was not tried.
- Codex with `permissions.scraptron.network={enabled=true}`: installs and listening work, and a file closed by the profile stays closed. Chrome and the simulator still fail.
- A picture returned by an MCP tool reaches the model on Claude Code, Codex and Antigravity.

### Bugs found on the way

1. **Leak:** Claude Code's background dev server keeps running, and keeps its port, after **Stop**. `os::end_tree` ends only the agent's own process group.
2. Playwright on Antigravity fails (no `execute_url` rule), though the library offers it.
3. Not a bug after all: the library's **Mobile** server failed because the check started three first installs of it at the same moment, which left npm's copy broken. Started alone it works.

Not tried: Linux, Windows, shared machines, installing an app on a simulator or emulator.

## 2. Approaches

**A. Repair each tool's own shell.** Network for Codex in Auto, the Antigravity rule, the leak. Small. But Codex still gets no browser or simulator from its shell, Antigravity's apps still end with the turn, and Gemini still gets nothing.

**B. Lean on library MCP servers** (Playwright, Mobile). Little code. But each person sets them up per agent, they don't install packages or run apps, and they are other people's packages.

**C. Scraptron's own machine tools (recommended), plus A's repairs.** The tools are in `scraptron mcp`, so all four tools get the same ones. The worker does the work, so apps outlive a turn and one place cleans up. Most code of the three.

## 3. Design (C)

**Path:** agent → `scraptron mcp` → server `/api/pm/machine/*` (checks who, mode, share) → worker message → worker acts → answer, with a picture when there is one.

### Tools the agent gets

- **Commands:** `run` (install, build, test, or start an app), `list_running`, `read_output`, `stop_running`. `run` answers within 45 s: finished with its output, or still running with an id. That avoids each tool's own time limit.
- **Browser:** open, screenshot, read text, click, type, console errors. The worker drives the machine's Chrome, headless, in a fresh profile per chat, never the person's own. No new dependency is expected: the WebSocket library is already used.
- **Phones:** list, start, install an app, open an app or link, screenshot, tap, type, swipe, shut down. iOS through `simctl`; tap, type and swipe there need `idb`, and without it the tool says so. Android through `adb` and `emulator`. Simulators and emulators only, no real phones.

### What each mode allows

| | Plan only | Ask | Accept edits | Auto |
|---|---|---|---|---|
| List what runs, read output | yes | yes | yes | yes |
| Browser and phones | no | no | yes | yes |
| `run` (any command) | no | no | no | yes |

This matches today's rules: MCP servers work from Accept edits up, and commands need Auto. The server enforces it, not the tool.

### Safety

- **What gets wider:** in Auto, Codex and Gemini agents could run commands outside their own sandbox. Claude Code and Antigravity already do in Auto.
- **What holds:** commands and Chrome run inside the worker's guard, so Scraptron's secrets, other accounts and Docker stay closed. On top, `run` may write only in the chat's folder, temp and package caches. The exact cache list is settled while building.
- **Linux and Windows have no guard**, as today. The app and docs will say so.
- **Codex network** goes on in Auto only, and only if Scraptron's database port can be kept closed to it. If it can't, it stays off and Codex uses `run`. *Found while building: Codex opens all of the network or none, so it stays off on Macs (Docker's socket) and on the machine the server runs on, and goes on on other workers.*
- **Chrome** runs with `--no-sandbox` inside the guard, as Playwright does today: agents should open only sites the person trusts.

### Switches

- **Per worker:** "Agents can run apps, browsers and simulators here". On for the owner's own agents, since Claude Code in Auto can already do this.
- **Per share:** the same tick when sharing a machine, **off** by default, including for existing shares.
- No separate switch per agent: its permission mode already decides.

### Running things

- **Ports:** the worker gives each app a free port as `PORT` and returns the address, so two chats don't clash.
- **Phones:** a simulator or emulator belongs to the chat that started it. One that was already running is never touched unless the person names it.
- **Limits:** 3 running commands per chat; output kept to the last 1 MB.
- **Ends when:** the agent stops it, the person presses **Stop app**, the chat is deleted, its worktree is cleaned, the worker stops, or after 2 hours unused. After a crash the next worker ends what was left, as it does for agents.
- **The leak** is repaired for every tool: Stop also ends what the agent started in the background.

### What people see

- **Workers page:** what each machine has (Chrome, Node, Xcode and simulators, Android tools, `idb`) and what is missing, with how to install it.
- **Chat:** screenshots as pictures in the steps, and a strip of running apps with **Stop app**.
- **Agent form and docs:** what each tool can't do, in plain words.

## 4. Order of work

Three parts, as separate commits in one pull request, which the owner approves before merge:

1. **Repairs:** the leak, Codex network, Antigravity rule.
2. **Commands and browser:** `run` and its companions, browser, switches, Workers page, pictures in chat.
3. **Phones:** iOS and Android.

Tests come first in each. Each ends with a live check on every tool that can sign in here, and updates README, `landing/content/docs/`, the in-app guides and `HANDOFF.md`.

## 5. Needs the owner

- Approval of approach C and of the mode table.
- **Gemini:** a live check needs a `GEMINI_API_KEY`, which the owner sets on this Mac themselves (never pasted in chat). Without it, Gemini ships checked with a stand-in only, and the docs say so.

## 6. Found while building

- **Programs in an iOS Simulator run outside the Mac guard** and can read any of the person's files, Scraptron's secrets too. Agents could already do this from their own shell in Auto. So simulators are closed to agents' shells and to `run`. `phone_*` tools go through the worker, and installing an app needs a switch of the owner's (`allow_simulator_apps`, off), never through a share.
- **Git:** `run` follows **Git and GitHub** (the agent's and the share's). Without it, on a Mac, commands can't commit and can't reach the sign-ins.
- **Codex** calls tools from a script, where a picture printed as text is only letters. Its brief says to pass pictures to `image()`.
- **Other ways to a simulator or out of the guard**, found by a review: the files of installed apps, `idb`'s sockets, and adb's server, which connects a phone to any port or socket. All closed; agents have an adb server of their own, inside the guard.
- **Android** emulators just started are too busy to be read for a while; the tool waits up to 30 seconds, then says so.
