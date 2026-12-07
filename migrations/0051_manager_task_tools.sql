-- The CEO Manager's project and task tools (update_project, archive_project, reassign_task, cancel_task,
-- retry_task).

-- Archiving a project and changing its repository wait for the CEO, like hiring an agent.
ALTER TABLE manager_changes DROP CONSTRAINT manager_changes_kind_check;
ALTER TABLE manager_changes ADD CONSTRAINT manager_changes_kind_check
    CHECK (kind IN ('create_agent', 'delete_agent', 'delete_team', 'create_mcp_server', 'archive_project', 'update_project'));

-- The chats a task ran in before its current one (a retry or a hand-over starts a new chat), oldest first,
-- so its history survives.
ALTER TABLE tasks ADD COLUMN previous_sessions UUID[] NOT NULL DEFAULT '{}';

-- Why the manager cancelled it. A cancelled task is closed like a rejected one (status 'rejected');
-- this says it was cancelled, and why.
ALTER TABLE tasks ADD COLUMN cancel_reason TEXT;

-- A note for the agent that runs it next (why it took the task over, what to do differently on a retry);
-- it goes into that chat's brief.
ALTER TABLE tasks ADD COLUMN handover TEXT NOT NULL DEFAULT '';
