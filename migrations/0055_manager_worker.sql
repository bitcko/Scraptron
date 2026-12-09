-- The worker a person's CEO Manager prefers: its chats start there when it is online and has the tool,
-- otherwise where they would anyway. NULL: Automatic. Only the manager uses it; the Product Owner and the
-- Scrum Master prefer their project's worker (projects.preferred_worker_id).
ALTER TABLE agents ADD COLUMN worker_id UUID REFERENCES workers (id) ON DELETE SET NULL;
