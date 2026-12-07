-- Who the Scrum Master suggests for each item of a proposed sprint ({item id: agent id}). Approving the
-- sprint assigns the items nobody has yet.
ALTER TABLE sprints ADD COLUMN assignees JSONB NOT NULL DEFAULT '{}';
