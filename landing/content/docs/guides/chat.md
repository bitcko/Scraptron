# Chat with agents

Every agent, your CEO Manager, the Product Owner and the Scrum Master talk with you in the same kind of chat.

## Start a chat

The app opens on a new chat; **New chat** in the sidebar brings you back to it. Write what you need, and pick under the box:

- **Agent:** the CEO Manager plans work for the whole company. Any other agent works in the project you pick.
- **Project:** where the agent works. The app remembers the agent and project you used last.
- **Worker:** **Any worker** lets Scraptron pick one that can run it. Or choose a machine: the chat then runs there or tells you why it can't, never somewhere else. A project whose files are on one machine always runs there.
- **Model:** the agent's own, one from the list, or **Other model…** to name one.

An agent's own model shows on **Agents** and on its page, by name even when it is its tool's default. Pick another there and its new chats use it. A default shows as **Default model** until the agent's tool has answered once on that machine; Antigravity CLI doesn't name its default.

Once it has started, a chat stays on its machine, because the agent's files are there. Its model can still change, from your next message.

::shot chat-home | A new chat: the agent, project, worker and model under the box, and your chats in the sidebar

**Chat** on an agent's page and **New chat** on a project's **Chats** tab open it with that agent or project picked.

The Product Owner and the Scrum Master start from a project's **Planning** tab.

## Find a chat again

Your chats are in the sidebar, by **Project** or by **Agent**. Search looks at their names, agents and projects.

- A green dot means **Working**, a hollow one **Waiting for you**, a red one **Failed**.
- A chat's menu can **Pin** it to the top, **Rename** it or **Archive** it. Pins and the archive are yours alone; a new name is what everyone on the project sees.
- The box icon shows your archived chats. An archived chat comes back when it has something new.
- Reviews, and chats agents start among themselves, aren't in the list. They are on their project's page.

**Everyone's chats in a project:** a project's page opens on **Chats**, with every chat there you may see: yours, your teammates' and the ones agents start. Filter them by agent, person, worker or status, or search.

::shot project-chats | A project's Chats tab with its filters

**On a phone**, the menu at the top left holds your chats and the pages, and a chat's name and menu are in the top bar. Lists open from the bottom of the screen.

::shot phone-chat | A new chat on a phone

## Send files

Use the paperclip in the message box, drop files on it, or paste a picture. Each file shows above the box while it uploads; **×** takes it back. Then **Send**, with or without words.

- Up to 20 MB a file and 10 files a message.
- An agent finds them in its working folder. In a git project they stay out of git, so they are never committed.
- The CEO Manager, the Product Owner and the Scrum Master can plan from a brief or a spec: PDF, Word, Excel, PowerPoint, OpenDocument, Markdown or plain text. They can't read pictures, scanned PDFs or old `.doc`, `.xls` and `.ppt` files.

## Talk, and hear replies

- **Speak:** press the mic in the message box, talk, and press the square to stop. Your words land in the box, where you can change them before **Send**. A recording stops by itself after 5 minutes.
- **Where your voice goes:** to one of your own machines when it has speech to text; the line under the box names it. Otherwise your browser's speech service is used, and the line says so (Chrome sends audio to Google, Safari to Apple).
- **Speech to text on a machine:** install whisper.cpp and put a model in `~/.scraptron/speech`, or install Whisper. **Settings → Workers** lists it under **Speech to text**.
- **Hear replies:** the speaker in the line under the chat's top bar turns on **Read replies aloud**, for that chat in this browser.

## Undo a turn

In a project without git, **Changes** shows what changed since the last turn began, and **Undo the last turn** puts the folder back. It is refused when another chat has worked in the folder since. Files over 20 MB aren't saved, so they stay as they are.

## Look at the project's files

On the project's page, **Notes and files** → **Files** shows its files as they are on its machine: pictures, Markdown and text open there, and the rest can be downloaded. Up to 5 MB a file.

## Agents ask each other

Agents on the same project can send each other questions and requests. The message goes into the other agent's own chat, and the answer comes back when its turn ends. Both chats show it as a card ("To Kai", "Reply from Kai"). A chain you started goes on for at most 3 hand-offs.

## See who is at work

A small robot sits in the corner of the Projects and Tasks pages and each project's page, with everyone at work in a row beside it. Press one to open its chat. Press the robot for what it is doing, **Open chat**, or **Keep showing** to stay with that agent.

## Asleep

After 30 minutes without a turn, a machine closes an open agent to free its memory, and the chat shows *asleep*. Nothing is lost: your next message picks the conversation up again. **Settings → Workers → Edit → Close idle agents after (minutes)** changes the time; `0` keeps agents open.

See also [your first project and agent](/docs/get-started/first-project) and [review and merge](/docs/guides/review).
