-- In-app notifications: what agents did that a person should know about.
CREATE TABLE notifications (
    id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id    UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    -- reply | question | task_done | task_failed | agent_message | plan | error
    kind       TEXT NOT NULL,
    title      TEXT NOT NULL,
    body       TEXT NOT NULL DEFAULT '',
    -- Where to go in the app (e.g. /agents/<id>, /ceo, /projects/<id>).
    link       TEXT NOT NULL DEFAULT '',
    session_id UUID REFERENCES sessions (id) ON DELETE SET NULL,
    project_id UUID REFERENCES projects (id) ON DELETE CASCADE,
    agent_id   UUID REFERENCES agents (id) ON DELETE SET NULL,
    read_at    TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX notifications_user_idx ON notifications (user_id, created_at DESC);
