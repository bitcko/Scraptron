-- A retrospective at the end of each sprint: the Scrum Master asks the agents who worked on it what went
-- well and what didn't, then writes a report, proposes new stories and (when needed) the next sprint with
-- the unfinished work carried over.
CREATE TABLE retrospectives (
    id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    sprint_id      UUID NOT NULL UNIQUE REFERENCES sprints (id) ON DELETE CASCADE,
    project_id     UUID NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
    -- Whose Scrum Master runs it.
    user_id        UUID REFERENCES users (id) ON DELETE SET NULL,
    -- waiting (its chat couldn't start yet, e.g. no machine had room), running (in the Scrum Master's chat), done.
    status         TEXT NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting', 'running', 'done')),
    session_id     UUID REFERENCES sessions (id) ON DELETE SET NULL,
    -- The sprint's unfinished items when it closed (they left the sprint).
    carried_ids    UUID[] NOT NULL DEFAULT '{}',
    summary        TEXT NOT NULL DEFAULT '',
    went_well      TEXT[] NOT NULL DEFAULT '{}',
    to_improve     TEXT[] NOT NULL DEFAULT '{}',
    actions        TEXT[] NOT NULL DEFAULT '{}',
    -- The whole report (Markdown), made when it is finished.
    report         TEXT NOT NULL DEFAULT '',
    -- What it proposed: new stories (a plan of kind `stories`) and the next sprint.
    plan_id        UUID REFERENCES plans (id) ON DELETE SET NULL,
    next_sprint_id UUID REFERENCES sprints (id) ON DELETE SET NULL,
    -- Why its chat didn't start, while waiting.
    error          TEXT NOT NULL DEFAULT '',
    tried_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
    created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    finished_at    TIMESTAMPTZ
);
CREATE INDEX retrospectives_project_idx ON retrospectives (project_id, created_at DESC);
CREATE INDEX retrospectives_waiting_idx ON retrospectives (tried_at) WHERE status = 'waiting';
