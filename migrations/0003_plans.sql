-- CEO Manager: the manager agent, its plans, and tasks linked to plans and sessions.

ALTER TABLE agents ADD COLUMN kind TEXT NOT NULL DEFAULT 'agent' CHECK (kind IN ('agent', 'manager'));
CREATE UNIQUE INDEX agents_one_manager ON agents (kind) WHERE kind = 'manager';

-- Manager conversations are not tied to one project.
ALTER TABLE sessions ALTER COLUMN project_id DROP NOT NULL;

CREATE TABLE plans (
    id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    project_id    UUID NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
    pm_session_id UUID REFERENCES sessions (id) ON DELETE SET NULL,
    request       TEXT NOT NULL DEFAULT '',
    summary       TEXT NOT NULL DEFAULT '',
    status        TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'done')),
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX plans_recent_idx ON plans (created_at DESC);

ALTER TABLE tasks ADD COLUMN plan_id UUID REFERENCES plans (id) ON DELETE CASCADE;
ALTER TABLE tasks ADD COLUMN session_id UUID REFERENCES sessions (id) ON DELETE SET NULL;
CREATE INDEX tasks_plan_idx ON tasks (plan_id);
CREATE INDEX tasks_session_idx ON tasks (session_id);
