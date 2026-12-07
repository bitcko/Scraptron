-- Agents idle longer than this on a worker have their process closed to free the machine; the next
-- message resumes the same conversation. 0 keeps them open.
ALTER TABLE workers ADD COLUMN idle_minutes INT NOT NULL DEFAULT 30 CHECK (idle_minutes BETWEEN 0 AND 1440);
-- The chat's process was closed for being idle: the next message takes a few seconds longer to start.
ALTER TABLE sessions ADD COLUMN asleep BOOLEAN NOT NULL DEFAULT false;
