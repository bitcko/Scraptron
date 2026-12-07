-- The review step. A finished task waits in review for the CEO (Accept, or Request changes back into its
-- chat). A project's reviewer agent, when set, looks first; after 3 rounds of its requests the person decides.
ALTER TABLE projects ADD COLUMN reviewer_id UUID REFERENCES agents (id) ON DELETE SET NULL;
ALTER TABLE tasks ADD COLUMN review_rounds INT NOT NULL DEFAULT 0;
-- The last word on it: '' (none yet), 'accepted' (by the reviewer agent; the person still accepts), 'changes'.
ALTER TABLE tasks ADD COLUMN review_verdict TEXT NOT NULL DEFAULT '' CHECK (review_verdict IN ('', 'accepted', 'changes'));
ALTER TABLE tasks ADD COLUMN review_note TEXT NOT NULL DEFAULT '';
-- Who said it, as shown (a person's or an agent's name).
ALTER TABLE tasks ADD COLUMN review_by TEXT NOT NULL DEFAULT '';
-- The reviewer agent's chat about this task (one per task, continued each round).
ALTER TABLE tasks ADD COLUMN review_session_id UUID REFERENCES sessions (id) ON DELETE SET NULL;
