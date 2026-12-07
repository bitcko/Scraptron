-- The worker a task should run on (chosen when assigning it); NULL lets Agent HQ pick.
ALTER TABLE tasks ADD COLUMN worker_id UUID REFERENCES workers (id) ON DELETE SET NULL;
