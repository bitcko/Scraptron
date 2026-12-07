-- Where a task's work stood in git when its chat last finished (commits, changes not committed, pushed), so a
-- task in review that has nothing committed or pushed doesn't look done. NULL: not known.
ALTER TABLE tasks ADD COLUMN work JSONB;
