-- Usage: one row per turn (who, where, how long, what Claude Code said it cost), kept when a chat is
-- deleted. A worker share may cap its person's turns or hours of agent time per calendar month.
CREATE TABLE turns (
    id          BIGSERIAL PRIMARY KEY,
    session_id  UUID REFERENCES sessions (id) ON DELETE SET NULL,
    turn        BIGINT NOT NULL,
    worker_id   UUID REFERENCES workers (id) ON DELETE SET NULL,
    user_id     UUID REFERENCES users (id) ON DELETE SET NULL,
    agent_id    UUID REFERENCES agents (id) ON DELETE SET NULL,
    project_id  UUID REFERENCES projects (id) ON DELETE SET NULL,
    provider    TEXT NOT NULL DEFAULT '',
    started_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    ended_at    TIMESTAMPTZ,
    cost_usd    DOUBLE PRECISION NOT NULL DEFAULT 0,
    UNIQUE (session_id, turn)
);
CREATE INDEX turns_worker_user_idx ON turns (worker_id, user_id, started_at);
CREATE INDEX turns_user_idx ON turns (user_id, started_at);
ALTER TABLE worker_shares ADD COLUMN cap_turns INT CHECK (cap_turns BETWEEN 1 AND 100000);
ALTER TABLE worker_shares ADD COLUMN cap_hours INT CHECK (cap_hours BETWEEN 1 AND 744);
