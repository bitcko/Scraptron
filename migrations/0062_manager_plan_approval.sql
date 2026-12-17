-- How the CEO Manager's plans start (only the manager's row uses it):
--   ask          every task waits for the CEO's approval (as before);
--   recommended  the tasks it recommends start at once, the ones it marks optional wait;
--   all          the whole plan starts at once.
-- Either way a task starts only for a person who manages its project; the rest waits as before.
ALTER TABLE agents ADD COLUMN plan_approval TEXT NOT NULL DEFAULT 'ask' CHECK (plan_approval IN ('ask', 'recommended', 'all'));

-- A task the manager proposed as nice to have: with plan approval 'recommended' it still waits for the CEO.
ALTER TABLE tasks ADD COLUMN optional BOOLEAN NOT NULL DEFAULT false;
