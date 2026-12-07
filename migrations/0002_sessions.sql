-- Workers (machines that run agents) and agent sessions with their messages.

CREATE TABLE workers (
    id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name       TEXT NOT NULL,
    hostname   TEXT NOT NULL DEFAULT '',
    os         TEXT NOT NULL DEFAULT '',
    version    TEXT NOT NULL DEFAULT '',
    token_hash TEXT NOT NULL UNIQUE,
    is_local   BOOLEAN NOT NULL DEFAULT false,
    tools      JSONB NOT NULL DEFAULT '{}',
    last_seen  TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- Only one local worker row (this machine).
CREATE UNIQUE INDEX workers_one_local ON workers (is_local) WHERE is_local;

CREATE TABLE sessions (
    id          UUID PRIMARY KEY,                      -- also the Claude Code session id
    agent_id    UUID NOT NULL REFERENCES agents (id) ON DELETE CASCADE,
    project_id  UUID NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
    task_id     UUID REFERENCES tasks (id) ON DELETE SET NULL,
    worker_id   UUID REFERENCES workers (id) ON DELETE SET NULL,
    provider    TEXT NOT NULL CHECK (provider IN ('claude', 'codex')),
    title       TEXT NOT NULL,
    status      TEXT NOT NULL DEFAULT 'starting'
                CHECK (status IN ('starting', 'running', 'idle', 'stopped', 'failed')),
    branch      TEXT NOT NULL DEFAULT '',
    worktree    TEXT NOT NULL DEFAULT '',
    base_commit TEXT NOT NULL DEFAULT '',
    cost_usd    DOUBLE PRECISION NOT NULL DEFAULT 0,
    error       TEXT NOT NULL DEFAULT '',
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX sessions_agent_idx ON sessions (agent_id, updated_at DESC);
CREATE INDEX sessions_project_idx ON sessions (project_id, updated_at DESC);

CREATE TABLE session_messages (
    id         BIGSERIAL PRIMARY KEY,
    session_id UUID NOT NULL REFERENCES sessions (id) ON DELETE CASCADE,
    role       TEXT NOT NULL CHECK (role IN ('user', 'assistant', 'tool', 'error', 'meta')),
    text       TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX session_messages_idx ON session_messages (session_id, id);

-- A person name for each agent ("Sara"), shown on desks and in chats; `name` stays the agent id.
ALTER TABLE agents ADD COLUMN display_name TEXT NOT NULL DEFAULT '';
