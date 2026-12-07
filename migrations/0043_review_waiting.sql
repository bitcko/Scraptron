-- A task's reviewer couldn't start yet (its machine was full or away): the scheduler asks it again when
-- there is room, like a queued task, instead of the review silently not happening.
ALTER TABLE tasks ADD COLUMN review_waiting BOOLEAN NOT NULL DEFAULT false;
