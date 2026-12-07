-- Which turn a chat is in: what a worker says about an earlier one no longer counts.
ALTER TABLE sessions ADD COLUMN turn BIGINT NOT NULL DEFAULT 1;
-- Stop was asked for in this turn. Asked again when a worker comes back that may not have heard it.
ALTER TABLE sessions ADD COLUMN stop_wanted BOOLEAN NOT NULL DEFAULT false;
-- The agent has answered at least once, so there is a conversation to resume.
ALTER TABLE sessions ADD COLUMN begun BOOLEAN NOT NULL DEFAULT false;
UPDATE sessions SET begun = worktree <> '';
