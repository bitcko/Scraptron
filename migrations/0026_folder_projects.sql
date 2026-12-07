-- Projects without git: agents work right in a folder you picked on a worker (`folder`), or in one the
-- worker makes for the project (`scratch`). `git` keeps a clone and a worktree per chat. A folder lives on
-- one machine, so those projects run on their `preferred_worker_id` only.
ALTER TABLE projects ADD COLUMN workspace_kind TEXT NOT NULL DEFAULT 'git' CHECK (workspace_kind IN ('git', 'folder', 'scratch'));
ALTER TABLE projects ADD COLUMN folder TEXT NOT NULL DEFAULT '';
