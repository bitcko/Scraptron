-- The Product Owner: an agent of each person (like the CEO Manager) that turns features and issues into
-- user stories with acceptance criteria and subtasks. Its proposals are plans of kind `stories`: approved,
-- they land in the backlog instead of starting.
ALTER TABLE agents DROP CONSTRAINT agents_kind_check;
ALTER TABLE agents ADD CONSTRAINT agents_kind_check CHECK (kind IN ('agent', 'manager', 'product_owner'));
CREATE UNIQUE INDEX agents_product_owner_per_person ON agents (owner_id) WHERE kind = 'product_owner';
ALTER TABLE plans ADD COLUMN kind TEXT NOT NULL DEFAULT 'work' CHECK (kind IN ('work', 'stories'));
