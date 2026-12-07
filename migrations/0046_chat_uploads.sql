-- Files people attach to their messages in a chat. A file is its person's until it is sent with a message
-- (session_id set), then the chat's, and goes with it. The chat's worker fetches it with its own token and
-- writes it into the chat's working folder (.scraptron/uploads/…), out of git.
CREATE TABLE chat_uploads (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    session_id UUID REFERENCES sessions(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    mime TEXT NOT NULL,
    size BIGINT NOT NULL,
    sha256 TEXT NOT NULL,
    data BYTEA NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    sent_at TIMESTAMPTZ
);
-- A person's files waiting to be sent (limits, clean-up).
CREATE INDEX chat_uploads_waiting_idx ON chat_uploads (user_id, created_at) WHERE session_id IS NULL;
-- A chat's files (a worker fetching one, the chat's deletion).
CREATE INDEX chat_uploads_session_idx ON chat_uploads (session_id) WHERE session_id IS NOT NULL;

-- Files that go with a message waiting in the queue.
ALTER TABLE session_queue ADD COLUMN upload_ids UUID[] NOT NULL DEFAULT '{}';
