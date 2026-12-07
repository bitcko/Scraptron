-- Step 7: people. Accounts and sign-in sessions, owners, project members, worker shares, invites.

CREATE TABLE users (
    id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    email         TEXT NOT NULL,
    name          TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    role          TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('admin', 'member')),
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX users_email_key ON users (lower(email));

-- Signed-in browsers. Only a hash of the cookie value is stored.
CREATE TABLE auth_sessions (
    token_hash TEXT PRIMARY KEY,
    user_id    UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    expires_at TIMESTAMPTZ NOT NULL,
    last_seen  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX auth_sessions_user_idx ON auth_sessions (user_id);

-- Everything someone made belongs to them. Rows from before accounts get the first admin.
ALTER TABLE projects ADD COLUMN owner_id UUID REFERENCES users (id) ON DELETE SET NULL;
ALTER TABLE teams    ADD COLUMN owner_id UUID REFERENCES users (id) ON DELETE SET NULL;
ALTER TABLE agents   ADD COLUMN owner_id UUID REFERENCES users (id) ON DELETE SET NULL;
ALTER TABLE workers  ADD COLUMN owner_id UUID REFERENCES users (id) ON DELETE SET NULL;
-- Who started a session (a manager conversation belongs to that person) and who made a plan.
ALTER TABLE sessions ADD COLUMN user_id UUID REFERENCES users (id) ON DELETE SET NULL;
ALTER TABLE plans    ADD COLUMN user_id UUID REFERENCES users (id) ON DELETE SET NULL;
ALTER TABLE activity ADD COLUMN user_id UUID REFERENCES users (id) ON DELETE SET NULL;

-- Project members (the owner is always a manager and is not listed here).
CREATE TABLE project_members (
    project_id UUID NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
    user_id    UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    role       TEXT NOT NULL CHECK (role IN ('viewer', 'editor', 'manager')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (project_id, user_id)
);
CREATE INDEX project_members_user_idx ON project_members (user_id);

-- A worker shared with one person, with what they may do there.
CREATE TABLE worker_shares (
    worker_id           UUID NOT NULL REFERENCES workers (id) ON DELETE CASCADE,
    user_id             UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    access              TEXT NOT NULL DEFAULT 'run' CHECK (access IN ('view', 'run')),
    providers           TEXT[] NOT NULL DEFAULT '{claude,codex}',
    max_permission_mode TEXT NOT NULL DEFAULT 'acceptEdits' CHECK (max_permission_mode IN ('manual', 'plan', 'acceptEdits', 'auto')),
    -- NULL: any project.
    project_ids         UUID[],
    max_sessions        INTEGER NOT NULL DEFAULT 2 CHECK (max_sessions BETWEEN 1 AND 64),
    created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (worker_id, user_id)
);
CREATE INDEX worker_shares_user_idx ON worker_shares (user_id);

-- Invites by link: to an account, a project (role) or a worker (share). Only a hash of the link's secret is kept.
CREATE TABLE invites (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    kind        TEXT NOT NULL CHECK (kind IN ('account', 'project', 'worker')),
    target_id   UUID,
    email       TEXT NOT NULL,
    role        TEXT NOT NULL DEFAULT '',
    share       JSONB NOT NULL DEFAULT '{}',
    token_hash  TEXT NOT NULL UNIQUE,
    created_by  UUID REFERENCES users (id) ON DELETE CASCADE,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    expires_at  TIMESTAMPTZ NOT NULL,
    accepted_at TIMESTAMPTZ,
    accepted_by UUID REFERENCES users (id) ON DELETE SET NULL
);
CREATE INDEX invites_target_idx ON invites (kind, target_id);
