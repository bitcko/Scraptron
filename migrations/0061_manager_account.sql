-- The CEO Manager's own account for its tool (one of its person's, on one of their machines). NULL: the
-- machine's default login. A project's agents, Product Owner and Scrum Master use the project's accounts.
ALTER TABLE agents ADD COLUMN account_id UUID REFERENCES worker_accounts(id) ON DELETE SET NULL;
