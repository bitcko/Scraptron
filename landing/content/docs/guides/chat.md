# Chat with agents

Every agent, your CEO Manager, the Product Owner and the Scrum Master talk with you in the same kind of chat.

## Send files

Use the paperclip in the message box, drop files on it, or paste a picture. Each file shows above the box while it uploads; **×** takes it back. Then **Send**, with or without words.

- Up to 20 MB a file and 10 files a message.
- An agent finds them in its working folder. In a git project they stay out of git, so they are never committed.
- The CEO Manager, the Product Owner and the Scrum Master can plan from a brief or a spec: PDF, Word, Excel, PowerPoint, OpenDocument, Markdown or plain text. They can't read pictures, scanned PDFs or old `.doc`, `.xls` and `.ppt` files.

## Talk, and hear replies

- **Speak:** press the mic in the message box, talk, and press the square to stop. Your words land in the box, where you can change them before **Send**. A recording stops by itself after 5 minutes.
- **Where your voice goes:** to one of your own machines when it has speech to text; the line under the box names it. Otherwise your browser's speech service is used, and the line says so (Chrome sends audio to Google, Safari to Apple).
- **Speech to text on a machine:** install whisper.cpp and put a model in `~/.scraptron/speech`, or install Whisper. **Workers** lists it under **Speech to text**.
- **Hear replies:** the speaker in the line under the chat's top bar turns on **Read replies aloud**, for that chat in this browser.

## Undo a turn

In a project without git, **Changes** shows what changed since the last turn began, and **Undo the last turn** puts the folder back. It is refused when another chat has worked in the folder since. Files over 20 MB aren't saved, so they stay as they are.

## Look at the project's files

On the project's page, **Notes and files** → **Files** shows its files as they are on its machine: pictures, Markdown and text open there, and the rest can be downloaded. Up to 5 MB a file.

## Agents ask each other

Agents on the same project can send each other questions and requests. The message goes into the other agent's own chat, and the answer comes back when its turn ends. Both chats show it as a card ("To Kai", "Reply from Kai"). A chain you started goes on for at most 3 hand-offs.

## See who is at work

A small robot sits in the corner of every page but the office, with everyone at work in a row beside it. Press one to open its chat. Press the robot for what it is doing, **Open chat**, or **Keep showing** to stay with that agent.

## Asleep

After 30 minutes without a turn, a machine closes an open agent to free its memory, and the chat shows *asleep*. Nothing is lost: your next message picks the conversation up again. **Workers → Edit → Close idle agents after (minutes)** changes the time; `0` keeps agents open.

See also [your first project and agent](/docs/get-started/first-project) and [review and merge](/docs/guides/review).
