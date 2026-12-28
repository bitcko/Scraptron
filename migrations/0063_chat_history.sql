-- The chat-first app: chats are listed, searched, pinned and archived, and each may have a model of its own.

-- The model this chat runs on, and the model server it is on ('' for the tool's own account). NULL: the agent's
-- own. Always set together.
ALTER TABLE sessions ADD COLUMN model TEXT;
ALTER TABLE sessions ADD COLUMN local_server TEXT;
ALTER TABLE sessions ADD CONSTRAINT sessions_model_check CHECK ((model IS NULL) = (local_server IS NULL));

-- Who began it: a person typing, a task, a teammate's question, or Scraptron itself (a review, a retrospective,
-- issues being refined).
ALTER TABLE sessions ADD COLUMN origin TEXT NOT NULL DEFAULT 'person' CHECK (origin IN ('person', 'task', 'agent', 'auto'));

-- A person's own pins and archive: on a shared project, archiving a chat hides it from nobody else.
CREATE TABLE session_marks (
    session_id  UUID NOT NULL REFERENCES sessions (id) ON DELETE CASCADE,
    user_id     UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    pinned_at   TIMESTAMPTZ,
    archived_at TIMESTAMPTZ,
    PRIMARY KEY (session_id, user_id)
);
CREATE INDEX session_marks_user_idx ON session_marks (user_id);
CREATE INDEX sessions_user_recent_idx ON sessions (user_id, updated_at DESC, id DESC);

-- What the worker's program can do beyond the first version, from its Hello (`protocol::CHANGE_MODEL`). Kept, so
-- it is known while the worker is away.
ALTER TABLE workers ADD COLUMN can TEXT[] NOT NULL DEFAULT '{}';

-- Chats from before. Reviews that are no longer linked and issue refining can't be told from a person's chats.
UPDATE sessions s SET origin = 'agent' WHERE (SELECT m.role FROM session_messages m WHERE m.session_id = s.id ORDER BY m.id LIMIT 1) = 'agent';
-- A task's chat was titled with the first line of its prompt.
UPDATE sessions s SET origin = 'task', title = t.title FROM tasks t WHERE t.id = s.task_id;
UPDATE sessions s SET origin = 'auto' WHERE s.id IN (SELECT review_session_id FROM tasks UNION SELECT session_id FROM retrospectives);
