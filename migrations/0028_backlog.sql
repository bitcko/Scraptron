-- The backlog: epics hold stories and tasks, stories and tasks hold subtasks. Stories wait in `backlog`
-- until someone schedules them. A story (or epic) is done once everything under it is.
ALTER TABLE tasks DROP CONSTRAINT tasks_status_check;
ALTER TABLE tasks ADD CONSTRAINT tasks_status_check
    CHECK (status IN ('backlog', 'proposed', 'approved', 'queued', 'running', 'review', 'done', 'rejected', 'failed'));
ALTER TABLE tasks ADD COLUMN kind TEXT NOT NULL DEFAULT 'task' CHECK (kind IN ('task', 'epic', 'story', 'subtask'));
-- Deleting a story deletes its subtasks with it.
ALTER TABLE tasks ADD COLUMN parent_id UUID REFERENCES tasks (id) ON DELETE CASCADE;
CREATE INDEX tasks_parent_idx ON tasks (parent_id);
-- "Done when" criteria, one per line.
ALTER TABLE tasks ADD COLUMN acceptance TEXT[] NOT NULL DEFAULT '{}';
ALTER TABLE tasks ADD COLUMN points INT CHECK (points BETWEEN 0 AND 100);
-- Where it came from, for imports (e.g. `github` and `owner/repo#42`): never twice in a project.
ALTER TABLE tasks ADD COLUMN source TEXT NOT NULL DEFAULT '';
ALTER TABLE tasks ADD COLUMN source_ref TEXT NOT NULL DEFAULT '';
CREATE UNIQUE INDEX tasks_source_ref ON tasks (project_id, source, source_ref) WHERE source_ref <> '';
