-- Agents talking to each other through Agent HQ (any tool: Claude Code or Codex).
ALTER TABLE session_messages DROP CONSTRAINT session_messages_role_check;
ALTER TABLE session_messages ADD CONSTRAINT session_messages_role_check
    CHECK (role IN ('user', 'assistant', 'tool', 'error', 'meta', 'todos', 'question', 'agent'));

CREATE TABLE agent_messages (
    id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    project_id   UUID REFERENCES projects (id) ON DELETE CASCADE,
    from_session UUID REFERENCES sessions (id) ON DELETE SET NULL,
    from_agent   UUID REFERENCES agents (id) ON DELETE SET NULL,
    to_agent     UUID REFERENCES agents (id) ON DELETE SET NULL,
    to_session   UUID REFERENCES sessions (id) ON DELETE SET NULL,
    -- 1 for a message started by a person's turn; +1 for each agent asking another in turn.
    hops         INTEGER NOT NULL,
    message      TEXT NOT NULL,
    reply        TEXT,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    replied_at   TIMESTAMPTZ
);
CREATE INDEX agent_messages_project_idx ON agent_messages (project_id, created_at DESC);
