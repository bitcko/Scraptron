# Local models

An agent on Claude Code or Codex can use a model that runs on its own machine, with Ollama or LM Studio, so your code goes nowhere else.

## 1. Get a model

The model must be able to use tools: agents read and change files with them, and Scraptron offers only models that can.

- **Ollama:** with Ollama running, `ollama pull qwen3:8b` (or `gpt-oss:20b`, `qwen3-coder`).
- **LM Studio:** download a model and start its server.

The worker finds it within a minute. Each machine's card in **Settings → Workers** lists its **Local models**.

## 2. Point the agent at it

Edit the agent (**Settings → Agents**) (it must run on Claude Code or Codex) and set **Model runs on** to **Ollama on the worker** or **LM Studio on the worker**, then pick the **Local model**. **The tool's own account** goes back to the usual model.

The CEO Manager, the Product Owner and the Scrum Master can use one too: pick Claude Code or Codex and a local model in their **Settings**.

## How it runs

- Claude Code talks to the model server's Anthropic-compatible API; Codex uses its own Ollama or LM Studio provider.
- A chat with such an agent starts only on a machine that has the model.
- The worker looks for Ollama at `http://127.0.0.1:11434` and LM Studio at `http://127.0.0.1:1234`. Set `SCRAPTRON_OLLAMA_URL` or `SCRAPTRON_LMSTUDIO_URL` on the worker to move them; Ollama's own `OLLAMA_HOST` works too.
- Gemini CLI and Antigravity CLI agents can't use local models yet.

> **Note:** small models follow instructions less well than Claude or GPT. Use them for work that must stay on your machines.

See also [what runs where](/docs/security/overview).
