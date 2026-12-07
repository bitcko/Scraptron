-- The Scrum Master (an agent of each person, like the Product Owner), sprints it proposes, and schedules
-- that repeat work or send a stand-up summary.
ALTER TABLE agents DROP CONSTRAINT agents_kind_check;
ALTER TABLE agents ADD CONSTRAINT agents_kind_check CHECK (kind IN ('agent', 'manager', 'product_owner', 'scrum_master'));
CREATE UNIQUE INDEX agents_scrum_master_per_person ON agents (owner_id) WHERE kind = 'scrum_master';

CREATE TABLE sprints (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    project_id  UUID NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
    name        TEXT NOT NULL,
    goal        TEXT NOT NULL DEFAULT '',
    starts_on   DATE NOT NULL,
    ends_on     DATE NOT NULL,
    -- proposed (waits for a project manager), active, done (closed), rejected.
    status      TEXT NOT NULL DEFAULT 'proposed' CHECK (status IN ('proposed', 'active', 'done', 'rejected')),
    -- While proposed: the backlog items it would take.
    task_ids    UUID[] NOT NULL DEFAULT '{}',
    session_id  UUID REFERENCES sessions (id) ON DELETE SET NULL,
    user_id     UUID REFERENCES users (id) ON DELETE SET NULL,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK (ends_on >= starts_on)
);
CREATE INDEX sprints_project_idx ON sprints (project_id, status);
ALTER TABLE tasks ADD COLUMN sprint_id UUID REFERENCES sprints (id) ON DELETE SET NULL;

CREATE TABLE schedules (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    project_id  UUID NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
    user_id     UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    -- task: a copy of this task is queued each time. standup: a summary of the project to its person.
    kind        TEXT NOT NULL CHECK (kind IN ('task', 'standup')),
    title       TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    assignee_id UUID REFERENCES agents (id) ON DELETE SET NULL,
    -- daily, weekdays (Monday to Friday) or weekly (on `weekday`, 0 = Monday), at `hour` server time.
    every       TEXT NOT NULL CHECK (every IN ('daily', 'weekdays', 'weekly')),
    hour        INT NOT NULL CHECK (hour BETWEEN 0 AND 23),
    weekday     INT NOT NULL DEFAULT 0 CHECK (weekday BETWEEN 0 AND 6),
    enabled     BOOLEAN NOT NULL DEFAULT true,
    next_run    TIMESTAMPTZ NOT NULL,
    last_run    TIMESTAMPTZ,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX schedules_due_idx ON schedules (next_run) WHERE enabled;
