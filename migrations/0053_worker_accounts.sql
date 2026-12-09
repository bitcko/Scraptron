-- More than one account for a tool on a worker (a personal and a work Claude Code account, say). The login
-- itself stays on the worker, in its own folder; the server keeps the name and the email it reports.
CREATE TABLE worker_accounts (
    id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    worker_id  UUID NOT NULL REFERENCES workers (id) ON DELETE CASCADE,
    tool       TEXT NOT NULL CHECK (tool IN ('claude', 'codex', 'gemini')),
    label      TEXT NOT NULL,
    email      TEXT NOT NULL DEFAULT '',
    status     TEXT NOT NULL DEFAULT 'signing_in' CHECK (status IN ('signing_in', 'ready', 'signed_out', 'removing')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (worker_id, tool, label)
);

-- The account a project's chats use for a tool. RESTRICT: an account a project uses can't disappear and
-- leave the project quietly on another one.
CREATE TABLE project_accounts (
    project_id UUID NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
    tool       TEXT NOT NULL CHECK (tool IN ('claude', 'codex', 'gemini')),
    account_id UUID NOT NULL REFERENCES worker_accounts (id) ON DELETE RESTRICT,
    PRIMARY KEY (project_id, tool)
);
CREATE INDEX project_accounts_account ON project_accounts (account_id);
