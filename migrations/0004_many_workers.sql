-- Many workers: capacity per worker, a preferred worker per project, and app settings.

ALTER TABLE workers ADD COLUMN max_sessions INTEGER NOT NULL DEFAULT 4 CHECK (max_sessions BETWEEN 1 AND 64);
ALTER TABLE projects ADD COLUMN preferred_worker_id UUID REFERENCES workers (id) ON DELETE SET NULL;

-- Small key/value settings (e.g. the worker network listener).
CREATE TABLE settings (
    key        TEXT PRIMARY KEY,
    value      JSONB NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
