-- Agents that may commit, pull, merge, push and use the GitHub CLI without asking.
ALTER TABLE agents ADD COLUMN git_access BOOLEAN NOT NULL DEFAULT false;
