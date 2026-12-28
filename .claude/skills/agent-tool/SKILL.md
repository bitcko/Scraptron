---
name: agent-tool
description: Give agents or the CEO Manager a new Scraptron tool (MCP, served by `scraptron mcp`) that works in Claude Code, Codex, Gemini CLI and Antigravity CLI - tool list, call mapping, the /api/pm route, worker allow-lists, instructions and tests. Use when an agent should be able to do something new through Scraptron.
---

# A new Scraptron tool

Scraptron's tools reach agents as the MCP server `scraptron` (started by the worker as `scraptron mcp`). A tool call becomes an HTTP call to `/api/pm/...` as that chat, using the chat's own token.

## 1. Decide who gets it

- **Manager only:** `tools()` and `call()` in `src/mcp.rs` (`tools()` joins `base_tools`, `org_tools`, `work_tools` and `watch_tools`: add it to the one it belongs to).
- **Every agent:** `agent_tools()` (works without a server token) or `team_tools()` (needs the chat's token, which is the usual case). The calls go in `agent_call()`.
- **Both:** add it to both lists and both call functions. The descriptions differ: the manager thinks in projects, an agent in its own project.

Both lists already have `ask_agent`, `remember`, `recall` and `forget`. When editing by search-and-replace, anchor on text unique to the list you mean. Then update the unit test `mcp::tool_lists` (who has what, no duplicates).

## 2. The tool definition

```rust
{
    "name": "do_thing",
    "description": "What it does, when to use it, and what comes back. Written for the model: plain and specific.",
    "inputSchema": { "type": "object", "properties": { "x": { "type": "string", "description": "…" } }, "required": ["x"] }
}
```

In the call function, map it to the server:
- Manager side: `req("POST", "/thing").send_json(json!({...}))`.
- Agent side: `pm_request(cfg, "POST", "/thing", Some(json!({...})))`.

Any value that goes into a URL path or query is checked or percent-encoded first. See `note_id()`, and the encoding in `get_tasks` / `recall`.

## 3. The server route

Add `/pm/thing` to the right routes file. It takes `Extension(pm): Extension<PmSession>`:
- Manager-only tools: `pm_actor(&s, pm)` in `routes/manager.rs` (put the route there), which refuses non-manager chats.
- Agent tools: a `caller()` that loads the session, its agent, project and person (see `routes/memory.rs` or `routes/team.rs`).

Then check access as that person, exactly as for a person's own request (`backend-feature`).

Return JSON the model can act on, and put the next step into error messages (e.g. "Use a name from get_company").

## 4. Make each tool allow it

- **Claude Code** runs headless, so nobody can approve a tool: add `"mcp__scraptron__do_thing"` to the `--allowedTools` list for agents in `run_claude` (`src/worker/sessions.rs`). The manager's chats allow all of `mcp__scraptron`.
- **Codex:** all `scraptron` tools are pre-approved (`default_tools_approval_mode: "approve"` in `run_codex`), so nothing to do there.
- **Showing it in the chat:** if it should appear as a card, map it in `worker/claude.rs` `tool_event` , `worker/codex.rs` `mcp_event`, `worker/gemini.rs` and `worker/antigravity.rs`. To hide it as a plain step, filter it there.

## 5. Tell the model about it

- Manager: add it to `MANAGER_INSTRUCTIONS` in `routes/manager.rs` (the tool list and "How you work"). It is rewritten into the database at every start.
- Agents: their instructions come from `specs()` plus the task and memory briefs in `routes/sessions.rs`. Add a line there, or to the brief the tool belongs to.

## 6. Tests

- An API test of the `/api/pm/...` route with a session token (see `agents_remember_between_chats`). Include the refusals: the wrong kind of chat, another project, bad input.
- `cargo test --lib tool_lists`.
- Check the tool list a real `scraptron mcp` serves:

```bash
printf '%s\n' '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{}}' '{"jsonrpc":"2.0","id":2,"method":"tools/list"}' \
  | SCRAPTRON_MCP_MODE=agent SCRAPTRON_SERVER=http://127.0.0.1:1 SCRAPTRON_PM_TOKEN=x SCRAPTRON_PM_SESSION=00000000-0000-0000-0000-000000000000 target/debug/scraptron mcp \
  | python3 -c "import sys,json;[print([t['name'] for t in r['result']['tools']]) for r in map(json.loads,sys.stdin) if r.get('id')==2]"
```

  Leave out `SCRAPTRON_MCP_MODE=agent` to see the manager's list.
- If you can, run one real Claude agent and one real Codex agent that use it (`live-check`).
