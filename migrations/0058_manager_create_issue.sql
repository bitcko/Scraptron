-- The CEO Manager can ask to open a GitHub issue on a project's repository; like hiring an agent, it waits
-- for the CEO's approval, and is then opened with the CEO's own GitHub sign-in.
ALTER TABLE manager_changes DROP CONSTRAINT manager_changes_kind_check;
ALTER TABLE manager_changes ADD CONSTRAINT manager_changes_kind_check
    CHECK (kind IN ('create_agent', 'delete_agent', 'delete_team', 'create_mcp_server', 'archive_project', 'update_project', 'create_issue'));
