# Let agents run your app

Agents can install packages, start your app, open it in a browser or on a simulated phone, and show you pictures of it. It works the same on Claude Code, Codex, Gemini CLI and Antigravity CLI, with nothing to set up per agent.

## Try it

1. Set the agent to **Auto** (its page → **Permissions**).
2. Ask: *"Start the app, open it, and show me a picture of the first page."*
3. The picture shows in the chat. What runs shows above the message box, with its address and **Stop app**.

The app stays up after the agent answers, so you can open it yourself. Its address works on the machine the agent runs on.

## What each permission allows

| | Ask and Plan only | Accept edits | Auto |
| --- | --- | --- | --- |
| See what runs and what it printed | yes | yes | yes |
| Browser and phones | no | yes | yes |
| Commands, packages, starting apps | no | no | yes |
| Install an app on a phone | no | no | yes |

## What the machine needs

**Settings → Workers** shows what each machine has, and how to install what is missing.

- **Browser:** Google Chrome or another Chromium browser.
- **iPhone and iPad:** a Mac with Xcode and an iOS version added in it. To tap and type there, also install `idb`.
- **Android:** Android Studio with a virtual device.

Each chat gets a fresh simulator or emulator, deleted when it ends. An agent uses a simulator you already have open only if it names that one, so tell it which to use. These tools never use a real phone.

## When things stop

**Stop app** ends an app. So do the agent, deleting the chat, stopping the worker, and two hours without use. A chat runs at most 3 commands and 2 phones at once.

## What you allow

A machine's owner decides, in **Settings → Workers → Edit**:

- **Let agents use this machine to build and try apps** is on. Turn it off to take commands, the browser and phones away from these tools.
- **Let my agents install their own apps on iOS Simulators** is off. An app in a simulator can read all your files, also the ones Scraptron keeps from agents, so turn it on only for projects you trust. While it is off, agents can't use simulators from their own shell either (`simctl`, `flutter run`). They can still build for them, and open web pages on one. On a Mac, `adb` in their shell then reaches emulators only, not a phone on a cable. Turning the switch off stops your agents' chats on that machine.

On a machine you share, the other person's agents get none of this until you tick **Let their agents use this machine to build and try apps**. They can never install apps on its iOS Simulators, and they use only phones their own chat started, never one you have open.

> **Take care:** on a Mac, these commands can't read Scraptron's secrets, and they write only in the project, temporary folders and package caches. On Linux and Windows nothing holds them back, so run the worker as a user of its own. A web page can hold text meant to mislead an agent: send agents only to sites you trust.

## Good to know

- An agent commits and pushes only with **Git and GitHub** turned on for it. On a Mac, these commands can't use your git sign-ins without it.
- This was tried on a Mac with Claude Code, Codex and Antigravity CLI. Gemini CLI was tried with a stand-in, and Linux and Windows not yet.
