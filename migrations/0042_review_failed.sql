-- A reviewer agent's turn can fail (not signed in, out of quota): 'failed' says the review didn't happen,
-- with why in review_note, so the person isn't left thinking the task was reviewed.
ALTER TABLE tasks DROP CONSTRAINT tasks_review_verdict_check;
ALTER TABLE tasks ADD CONSTRAINT tasks_review_verdict_check CHECK (review_verdict IN ('', 'accepted', 'changes', 'failed'));
