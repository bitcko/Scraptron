# Voice in chat: design

Date: 2026-12-05. Status: decided and built on `claude/voice-and-uploads-216b12`. The owner asked to skip
further questions, so the calls below were made here and are written down.

## What people get

- **Speaking.** A mic button in the chat composer (agent chats and the CEO Manager's). Click it, talk, click
  again: the words land in the message box, where they can be edited before **Send**. Nothing is sent on its own.
- **Listening.** A **Read replies aloud** toggle in the chat's status bar. While it is on, each new reply of the
  agent is spoken by the browser (`speechSynthesis`): text only, with code blocks, links' addresses, images and
  markdown marks left out. The toggle is remembered per chat in this browser.
- Agents still get and give text only. Voice never reaches an agent as audio.

## Where speech becomes text

1. **A worker's own speech-to-text** (preferred: the audio stays on the person's machines).
   - The worker looks for one at connect and every minute after, beside claude/codex/gemini
     (`worker/speech.rs` `detect`, reported in `Tools.speech`):
     - **whisper.cpp** `whisper-cli` with a ggml model: the file in `SCRAPTRON_WHISPER_MODEL`, else the first
       `ggml-*.bin` in `<home>/speech/` (`~/.scraptron/speech/`). Without a model it isn't offered.
     - **OpenAI Whisper** `whisper` (the Python CLI; it fetches its own model, `base`).
     - `SCRAPTRON_WHISPER` names the whisper.cpp program instead (tests, unusual installs).
   - Which worker: the chat's own worker when it has speech and is online; else one of the person's **own**
     online workers that has it. Never someone else's shared machine that the chat doesn't already run on:
     the audio would go to their computer.
2. **The browser's speech service** (Web Speech API) when no such worker is there. The composer says so
   ("Your browser's speech service turns this into text"), because Chrome sends the audio to Google.
3. Neither: the mic button is off, and its hint says how to get one.

## Recording format

The browser records **16 kHz mono 16-bit WAV** itself (Web Audio: microphone → samples → WAV in
`features/chat/voice/wav.ts`), not MediaRecorder's webm/opus or mp4. whisper.cpp reads WAV but not
webm/opus, and converting would need ffmpeg on every worker. WAV at 16 kHz is 32 KB a second; a recording
stops itself at **5 minutes** (about 9.6 MB). The server takes at most 10 MB.

## The request

- `GET /api/speech?session=<id>`: `{ worker: { id, name } | null }`, the worker that would turn this person's
  speech into text (for this chat, when given). The composer uses it to choose and to say where audio goes.
- `POST /api/speech/transcribe?session=<id>&language=<xx>`: the WAV as the body (`audio/wav`), answers
  `{ text, worker_name }`.
  - **Access:** with a session, only someone who may drive that chat (`require_session` Editor and
    `require_driver`); what they may not see is 404. Without one, any signed-in person, on their own workers.
  - **Checks:** a RIFF/WAVE header, 10 MB at most, `language` two lowercase letters or empty (automatic).
  - No worker with speech: 409 with what to do. Offline mid-way or no answer in 120 s: 409.
- Worker message (the `worker-message` skill): `ServerMsg::Transcribe { request_id, audio, language }` with
  the audio as base64 (`src/b64.rs`, a small codec, so no new crate), answered by
  `WorkerMsg::Transcribed { request_id, ok, text, error }`. 10 MB of audio is 13.4 MB of base64, under the
  connection's 16 MB frame.
- On the worker: the audio is written to a fresh file under `<home>/speech/tmp/` (a name it makes, never one
  from the request), the program runs with the scrubbed environment (`guard::scrub`), arguments only (no
  shell), a 120 s limit, and the file is removed afterwards. whisper.cpp: `-m <model> -f <file> -nt -np
  -l <lang|auto>` (English-only `.en` models get `en`), text from stdout. Whisper: `--model base
  --output_format txt --output_dir <tmp> [--language xx]`, text from the `.txt` it writes.

## Listening

- `speakableText(markdown)` (`domain/services`): drops fenced code ("code left out" in its place), images,
  HTML tags and link addresses; keeps link text and inline code text; strips heading, list, quote, table and
  emphasis marks; caps at 4,000 characters.
- `useReadAloud(sessionId)` watches the live `message` events of that chat and speaks new `assistant`
  messages only (not history, tools or errors). Turning it off, or leaving the chat, cancels speech.
- A worker-side voice (macOS `say`, piper) was left out: playing it in the browser would need audio sent back
  and another message, and the browser's own voice already works everywhere.

## Not in this change

- No streaming (words appear when the recording ends). No wake word. No voice for tasks.
- Agents' audio tools: none; they stay text.

## Tests

- Unit: `b64` round trip; `speech::detect` (model found / missing) and `transcribe` with a stand-in program;
  WAV header check.
- API (`tests/api.rs`): transcribe on the chat's worker (fake worker answering with the real function and a
  stand-in program), 404 for someone who can't see the chat, 403 for a chat that isn't theirs to drive,
  400 for a non-WAV body, 409 when no worker has speech, `GET /api/speech` picks the right worker.
- Web (vitest): `speakableText`; the WAV encoder; the composer's mic puts the text in the box (local
  repository's transcribe), the read-aloud toggle speaks a new reply (a fake `speechSynthesis`).
- Live: a throwaway server with a stand-in `whisper-cli` (`SCRAPTRON_WHISPER`), headless Chrome with a fake
  microphone, screenshots of the composer.
