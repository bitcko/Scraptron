-- Core management: projects, teams, agents, tasks, activity.

CREATE TABLE projects (
    id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name           TEXT NOT NULL UNIQUE,
    description    TEXT NOT NULL DEFAULT '',
    status         TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'paused', 'done', 'archived')),
    repo_url       TEXT NOT NULL DEFAULT '',
    default_branch TEXT NOT NULL DEFAULT 'main',
    created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE teams (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name        TEXT NOT NULL UNIQUE,
    description TEXT NOT NULL DEFAULT '',
    color       TEXT NOT NULL DEFAULT '#4f6bed',
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE agents (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name            TEXT NOT NULL UNIQUE,
    avatar          TEXT NOT NULL DEFAULT '',          -- an emoji, or empty for initials
    color           TEXT NOT NULL DEFAULT '#6366f1',
    role            TEXT NOT NULL DEFAULT '',
    description     TEXT NOT NULL DEFAULT '',          -- when to use this agent (the PM reads it)
    instructions    TEXT NOT NULL DEFAULT '',
    provider        TEXT NOT NULL DEFAULT 'claude' CHECK (provider IN ('claude', 'codex')),
    model           TEXT NOT NULL DEFAULT '',
    permission_mode TEXT NOT NULL DEFAULT 'manual',
    source          TEXT NOT NULL DEFAULT 'app' CHECK (source IN ('app', 'claude-agents')),
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE team_members (
    team_id  UUID NOT NULL REFERENCES teams (id) ON DELETE CASCADE,
    agent_id UUID NOT NULL REFERENCES agents (id) ON DELETE CASCADE,
    PRIMARY KEY (team_id, agent_id)
);

CREATE TABLE project_teams (
    project_id UUID NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
    team_id    UUID NOT NULL REFERENCES teams (id) ON DELETE CASCADE,
    PRIMARY KEY (project_id, team_id)
);

CREATE TABLE project_agents (
    project_id UUID NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
    agent_id   UUID NOT NULL REFERENCES agents (id) ON DELETE CASCADE,
    PRIMARY KEY (project_id, agent_id)
);

CREATE TABLE tasks (
    id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    project_id   UUID NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
    title        TEXT NOT NULL,
    description  TEXT NOT NULL DEFAULT '',
    status       TEXT NOT NULL DEFAULT 'approved'
                 CHECK (status IN ('proposed', 'approved', 'queued', 'running', 'review', 'done', 'rejected', 'failed')),
    priority     TEXT NOT NULL DEFAULT 'normal' CHECK (priority IN ('low', 'normal', 'high')),
    assignee_id  UUID REFERENCES agents (id) ON DELETE SET NULL,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    completed_at TIMESTAMPTZ
);
CREATE INDEX tasks_project_idx ON tasks (project_id, status);
CREATE INDEX tasks_assignee_idx ON tasks (assignee_id);

CREATE TABLE activity (
    id         BIGSERIAL PRIMARY KEY,
    project_id UUID REFERENCES projects (id) ON DELETE CASCADE,
    agent_id   UUID REFERENCES agents (id) ON DELETE SET NULL,
    task_id    UUID REFERENCES tasks (id) ON DELETE SET NULL,
    kind       TEXT NOT NULL,
    message    TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX activity_recent_idx ON activity (created_at DESC);
CREATE INDEX activity_project_idx ON activity (project_id, created_at DESC);
