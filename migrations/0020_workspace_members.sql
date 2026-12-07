-- People someone lets into their whole workspace: the role counts on every project the owner has,
-- now and later, and they see the owner's agents and teams. Running on the owner's workers still
-- needs a worker share.
CREATE TABLE workspace_members (
    owner_id   UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    user_id    UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    role       TEXT NOT NULL CHECK (role IN ('viewer', 'editor', 'manager')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (owner_id, user_id),
    CHECK (owner_id <> user_id)
);
-- "Whose workspaces am I in", for every access check.
CREATE INDEX workspace_members_user_idx ON workspace_members (user_id);

-- An invite into someone's workspace (target_id: the workspace's owner).
ALTER TABLE invites DROP CONSTRAINT invites_kind_check;
ALTER TABLE invites ADD CONSTRAINT invites_kind_check CHECK (kind IN ('account', 'project', 'worker', 'workspace'));
