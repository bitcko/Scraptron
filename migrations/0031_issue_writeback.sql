-- Writing back to GitHub, per project and off by default: a chat's pull request closes the issue its task
-- came from, and accepting that task (or finishing its story) comments on the issue, once.
ALTER TABLE projects ADD COLUMN issue_writeback BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE tasks ADD COLUMN issue_commented_at TIMESTAMPTZ;
