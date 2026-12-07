-- What used to live only in the server's memory, so a restart doesn't lose it.

-- How many agent hand-offs led to the current turn (0: a person started it), how many teammates it
-- asked, and the tasks and notes the agent was last told about (NULL: not known).
ALTER TABLE sessions ADD COLUMN hops INTEGER NOT NULL DEFAULT 0;
ALTER TABLE sessions ADD COLUMN asks INTEGER NOT NULL DEFAULT 0;
ALTER TABLE sessions ADD COLUMN task_digest TEXT;
ALTER TABLE sessions ADD COLUMN memory_digest TEXT;

-- The message is in the teammate's current turn: when that ends, its answer goes back to the sender.
ALTER TABLE agent_messages ADD COLUMN awaiting BOOLEAN NOT NULL DEFAULT false;
CREATE INDEX agent_messages_awaiting_idx ON agent_messages (to_session) WHERE awaiting;

-- Messages from agents (and updates for the manager) waiting for a chat to finish its turn.
CREATE TABLE agent_inbox (
    id         BIGSERIAL PRIMARY KEY,
    session_id UUID NOT NULL REFERENCES sessions (id) ON DELETE CASCADE,
    kind       TEXT NOT NULL CHECK (kind IN ('message', 'note')),
    -- What the agent receives, and what the chat shows instead.
    prompt     TEXT NOT NULL,
    shown      TEXT NOT NULL DEFAULT '',
    data       JSONB,
    hops       INTEGER NOT NULL DEFAULT 0,
    -- The question this is (a reply has none).
    message_id UUID REFERENCES agent_messages (id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX agent_inbox_session_idx ON agent_inbox (session_id, id);

-- Who a queued task starts for, once a worker has room. NULL: someone put it in Queued by hand, and
-- starts it themselves.
ALTER TABLE tasks ADD COLUMN queued_by UUID REFERENCES users (id) ON DELETE SET NULL;
CREATE INDEX tasks_queued_idx ON tasks (created_at) WHERE status = 'queued';
