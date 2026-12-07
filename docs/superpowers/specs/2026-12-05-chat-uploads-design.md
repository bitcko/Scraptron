# Uploading documents to a chat: design

Date: 2026-12-05. Status: decided and built on `claude/voice-and-uploads-216b12`. The owner asked to skip
further questions, so the calls below were made here and are written down.

## What people get

- In an agent chat's composer: a paperclip button and drag-and-drop onto the message box (pasting a picture
  works too). Each file shows as a chip above the box (name, size, ×) while it uploads and until it is sent.
- **Send** sends the message with them. The person's message in the chat shows the files as chips: pictures
  as a small preview, everything else as a download link.
- The agent finds them in its working folder and is told where in the message it gets.
- Not on the CEO Manager, the Product Owner or the Scrum Master: they have Scraptron's tools only, no files.
  Not on tasks in this change (a task's chat is an agent chat, so files can be added there once it runs).

## Limits

- 20 MB a file, 10 files a message, 20 files waiting (uploaded, not sent yet) per person. Waiting files
  older than a day are removed on the next upload.
- File names: the last path part only, control characters, `/`, `\` and `:` removed, no leading dot or dash,
  at most 120 characters; an empty result is `file`.

## Where files are kept

1. **Server:** Postgres (`chat_uploads.data`, `bytea`), so backups and restores carry them and no new folder
   needs guarding. Migration `0046_chat_uploads.sql`. A row belongs to its person until it is sent, then to
   the chat (`session_id`; deleted with the chat).
2. **Worker:** the chat's working folder, at `.scraptron/uploads/<first 8 of the id>/<name>`:
   - a git chat: inside its worktree, hidden from git by `.scraptron/` in the repository's `info/exclude`
     (shared by all worktrees of the clone), so it is never committed, merged or shown in Changes;
   - a folder project (and a scratch folder): inside the project's folder itself, since that is where the
     agent works. The folder's snapshots see them, so **Undo** keeps them (they were there before the turn).
   Inside the working folder because Claude Code and Gemini CLI read outside it only with extra permission,
   and Codex's sandbox writes only there; a folder elsewhere would need each tool opened up.
   The per-upload folder keeps the person's own file name and still never collides.

## How a file gets to the worker

The WebSocket takes 16 MB a frame, and a 20 MB file is 27 MB of base64, so files don't ride on the socket.
The `Run` message names them (`uploads: [{ id, path, size, sha256 }]`) and the worker fetches each over HTTP
with its own worker token: `GET /api/worker/uploads/{id}` (also on the network listener for other machines).
The server hands a file only to the worker that runs its chat. The worker checks the size and SHA-256,
checks the path (relative, no `..`, under `.scraptron/uploads/`), writes it before the agent gets the
prompt, and fails the turn with a clear message when it can't. An older worker ignores `uploads`; the
prompt still names the files, and it updates itself on its next idle moment.

## The prompt

The message text, then:

```
[Attached files, saved in your working folder:
- .scraptron/uploads/3f2a9c1e/report.pdf (application/pdf, 1.2 MB)
- .scraptron/uploads/0b77d2aa/screen.png (image/png, 240 KB)
Read them with your file tools.]
```

Claude Code's Read tool shows pictures to the model, Codex and Gemini CLI read files by path, so naming
the path works for all three. Pictures are not also sent as image content: the worker passes prompts as
text, and the file is right there.

## Requests

- `POST /api/uploads?name=<file>&session=<id>`, the file as an `application/octet-stream` body:
  `{ id, name, size, mime }`. With a session, only someone who may drive that chat (`require_session`
  Editor, `require_driver`) and only an agent chat; 404 for a chat they can't see. Without (a new chat),
  any signed-in person, as their own. `auth::raw_body` lets `application/octet-stream` through the
  "Send JSON." rule on this path only (browsers ask first before sending that type cross-site).
- `DELETE /api/uploads/{id}`: take back one of your files that isn't sent.
- `GET /api/uploads/{id}`: the file, for its uploader or anyone who may see its chat; otherwise 404. Sent
  with `X-Content-Type-Options: nosniff`, `Content-Security-Policy: sandbox`, and inline only for PNG,
  JPEG, GIF and WebP (everything else, SVG and HTML included, as a download).
- `POST /api/sessions/{id}/messages` and `POST /api/sessions` take `uploads: [id…]`: the person's own files
  not sent yet. A message waiting in the queue keeps its files (`session_queue.upload_ids`); they go with it.
- The person's message is saved with `data: { attachments: [{ id, name, size, mime }] }`.

## The MIME type

From the file name's extension on the server (a short list: text, Markdown, CSV, JSON, PDF, images,
Office files, zip; else `application/octet-stream`). Never from the browser, never sniffed.

## Tests

- API: upload, send with a message (the Run names the paths and the prompt lists them, the message has
  the attachments), the worker fetches it with its token and another worker can't, the queue keeps files,
  too big / too many / someone else's file / a sent file / a manager chat are refused, 404 for a stranger,
  GET for viewers and the inline/download rule.
- Worker unit tests: the path check, info/exclude, writing with the hash checked.
- Web: attach (button), chips, send, the message shows the files, remove before sending, a refusal.
- Live: a throwaway server, a real Claude Code agent asked to read an uploaded text file.
