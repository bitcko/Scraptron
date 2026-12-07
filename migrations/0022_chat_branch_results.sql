-- What became of a chat's branch: merged into the project's base branch, or proposed as a pull request.
ALTER TABLE sessions ADD COLUMN merged_at TIMESTAMPTZ;
ALTER TABLE sessions ADD COLUMN pr_url TEXT NOT NULL DEFAULT '';
