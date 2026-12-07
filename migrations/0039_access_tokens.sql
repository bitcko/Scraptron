-- Personal access tokens: a person's own apps (Claude Code, Codex, Gemini CLI, Claude Desktop, Cursor, VS Code)
-- use Scraptron as that person through `scraptron mcp` (SCRAPTRON_MCP_MODE=person). Only the token's hash is
-- kept; it is shown once when made. `read` may only look; `write` may also add and move work.
CREATE TABLE access_tokens (
    id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id      UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    name         TEXT NOT NULL,
    scope        TEXT NOT NULL CHECK (scope IN ('read', 'write')),
    token_hash   TEXT NOT NULL UNIQUE,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    last_used_at TIMESTAMPTZ
);
CREATE INDEX access_tokens_user ON access_tokens (user_id);
