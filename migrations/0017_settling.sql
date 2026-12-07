-- Turns whose end was dealt with (task, person, waiting teammates). One that ended just before a restart
-- is dealt with after it.
ALTER TABLE sessions ADD COLUMN settled BIGINT NOT NULL DEFAULT 0;
UPDATE sessions SET settled = turn;

-- The turn a question or a kept message went into: an answer belongs to its own turn, and a message whose
-- turn never reached the agent waits again.
ALTER TABLE agent_messages ADD COLUMN turn BIGINT;
ALTER TABLE agent_inbox ADD COLUMN turn BIGINT;

-- Old worktrees: when the worker was last asked to remove it, and when it did.
ALTER TABLE sessions ADD COLUMN clean_asked_at TIMESTAMPTZ;
ALTER TABLE sessions ADD COLUMN cleaned_at TIMESTAMPTZ;
