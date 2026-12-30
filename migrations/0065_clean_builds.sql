-- When a finished task's chat was last asked to give up its build folders, and when its worker had done so:
-- asked again only after the chat was used since.
ALTER TABLE sessions ADD COLUMN builds_asked_at TIMESTAMPTZ;
ALTER TABLE sessions ADD COLUMN builds_cleaned_at TIMESTAMPTZ;
