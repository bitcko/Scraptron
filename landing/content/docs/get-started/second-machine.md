# Add a second machine

Any Mac, Linux machine or Windows PC can run agents for you. It connects out to your server; nothing else is opened on it.

## 1. Let machines connect

**Settings → Workers → Other machines → Turn on.** A second listener starts (default `0.0.0.0:4781`) that serves only the worker connection, the installers and the `scraptron` file. The app and API stay on `127.0.0.1`.

> **Tip:** to keep it inside a VPN, set its address to the VPN's, for example Tailscale's `100.x.y.z:4781`.

On a [hosted server](/docs/running/hosting) this step isn't needed: machines connect to its public address over `wss://`.

## 2. Add the machine

**Add a machine:** a name and how many agents it may run at once. Pick its system, and copy the line the dialog shows. The token in it is shown once.

On macOS or Linux it looks like this:

```bash
curl -fsSL http://<this-mac>:4781/install.sh | SCRAPTRON_SERVER=http://<this-mac>:4781 SCRAPTRON_WORKER_TOKEN=<token> bash
```

Put `SCRAPTRON_SERVICE=1` before `bash` to start it at login (a LaunchAgent on macOS, a systemd user service on Linux). On Windows the dialog gives a PowerShell line instead.

::shot add-machine | The Add a machine dialog with the install line for macOS

## 3. It shows Online

In a few seconds the machine shows **Online**. If it lacks git or has no agent tool, its card says "Install these on that machine so agents can run there:" with the command for that system. Other tools you could add are under "Also available for this machine:".

## Which machine runs a chat

- Pick one yourself with **Worker** under the box of a new chat: it runs there, or you are told why it can't. **Any worker** leaves it to Scraptron, by the rules below.
- It must be online, have the agent's tool, and have room (fewer running chats than its limit).
- The project's **preferred worker** comes first, then the server's own machine, then the least busy. The project's Product Owner and Scrum Master prefer it too, when it is one of your own machines.
- The CEO Manager starts on the worker picked in its settings (**Worker**) when that one is online and has the tool; on **Automatic**, or when it can't, on the server's own machine (on a hosted server, your least busy one).
- The line under the chat's top bar says where it runs.

## Sharing a machine

**Workers → Share** lets someone else run agents on your machine, with limits: which tools and permission modes, which projects, whether git may be used, and how many turns or hours a month. They use the machine's sign-ins, never see its tokens, and can't browse its folders.

::shot share-machine | Sharing a machine with limits on tools, modes and hours

## Updates

When the server gets a newer `scraptron` for a machine's system, the machine's card shows **Update ready**. The worker downloads it and installs it at the first moment none of its agents is in a turn; the card shows **Updating** for the few seconds it restarts. Nothing is lost: open chats go on with your next message, and a message you send during the restart waits for it. The worker started by Scraptron on its own machine always runs the server's program and never updates on its own.

## What can go wrong

- **Offline right after install:** the other machine can't reach `http://<this-mac>:4781`. Check the address, the firewall, or use a VPN.
- **"Unknown worker token."** (the worker logs a 401): **New token** replaced the token, or the machine was removed. Copy the new line from **Workers** and run it again.
- **Agents stop when a laptop sleeps:** a worker that is away for 2 minutes ends its running agents, so nothing runs that nobody can see.
- **"The GitHub CLI (gh) is not installed on this machine":** the worker looks in `/usr/local/bin`, `/opt/homebrew/bin` and its PATH. Install `gh` there and sign in with `gh auth login`. If it is already installed with Homebrew, the worker is an older build: let it update.
