-- The model each tool's default turned out to be on a worker, as its last chat there without a picked model
-- reported it: so people see a name instead of "default". It outlives the chat it came from.
CREATE TABLE worker_default_models (
    worker_id UUID NOT NULL REFERENCES workers (id) ON DELETE CASCADE,
    provider  TEXT NOT NULL,
    model     TEXT NOT NULL,
    seen_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (worker_id, provider)
);
