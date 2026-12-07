-- The CEO Manager's tools for the company's structure (teams, agents, who works where).

-- Team names are unique per person, not on the whole server (as agents' names since 0021): two people may
-- each have a "Backend" team, and one person's names say nothing to another.
ALTER TABLE teams DROP CONSTRAINT teams_name_key;
CREATE UNIQUE INDEX teams_name_per_owner ON teams (owner_id, name) NULLS NOT DISTINCT;

-- What a structural change was, before and after (who did it, when and what are the other columns).
ALTER TABLE activity ADD COLUMN detail JSONB;

-- A change to the company the manager asked for that waits for its person's approval on the CEO Manager
-- page, like a plan: hiring or removing an agent, deleting a team, adding an MCP server (a program that runs
-- on the person's machines). It is applied as that person when they
-- approve, after everything is checked again.
CREATE TABLE manager_changes (
    id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id       UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    pm_session_id UUID REFERENCES sessions (id) ON DELETE SET NULL,
    kind          TEXT NOT NULL CHECK (kind IN ('create_agent', 'delete_agent', 'delete_team', 'create_mcp_server')),
    summary       TEXT NOT NULL,
    payload       JSONB NOT NULL DEFAULT '{}',
    status        TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
    -- What applying it did (told to the manager too).
    result        TEXT NOT NULL DEFAULT '',
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    decided_at    TIMESTAMPTZ
);
CREATE INDEX manager_changes_user_idx ON manager_changes (user_id, status, created_at DESC);
