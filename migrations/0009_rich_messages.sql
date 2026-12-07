-- Richer chat: structured data on messages (tool details, the agent's to-do list, questions with options).
ALTER TABLE session_messages ADD COLUMN data JSONB;
ALTER TABLE session_messages DROP CONSTRAINT session_messages_role_check;
ALTER TABLE session_messages ADD CONSTRAINT session_messages_role_check
    CHECK (role IN ('user', 'assistant', 'tool', 'error', 'meta', 'todos', 'question'));
