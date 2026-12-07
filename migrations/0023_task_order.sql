-- Tasks that wait for others in the same plan ("review after the build"): a task starts only once every
-- task listed here has finished (review or done) or was rejected.
ALTER TABLE tasks ADD COLUMN depends_on UUID[] NOT NULL DEFAULT '{}';
