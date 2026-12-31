-- What each agent may do in the app and on the machine its chats run on, as its owner sets it (Settings →
-- Permissions). `app_access`: the board, GitHub issues, the company (projects, teams, agents, skills), starting
-- work. `worker_access`: commands (an assistant's; a team agent's follow its permission mode), a browser, phones.
ALTER TABLE agents
    ADD COLUMN app_access TEXT[] NOT NULL DEFAULT '{}' CHECK (app_access <@ ARRAY['board', 'issues', 'company', 'start']),
    ADD COLUMN worker_access TEXT[] NOT NULL DEFAULT '{browser,phones}' CHECK (worker_access <@ ARRAY['commands', 'browser', 'phones']);

UPDATE agents SET app_access = '{board,issues,company,start}', worker_access = '{commands,browser,phones}', git_access = true WHERE kind = 'manager';
UPDATE agents SET app_access = '{board,issues}', worker_access = '{}' WHERE kind = 'product_owner';
UPDATE agents SET app_access = '{board}', worker_access = '{}' WHERE kind = 'scrum_master';

-- What else the CEO Manager asks its person for.
ALTER TABLE manager_changes DROP CONSTRAINT manager_changes_kind_check;
ALTER TABLE manager_changes ADD CONSTRAINT manager_changes_kind_check
    CHECK (kind IN ('create_agent', 'delete_agent', 'delete_team', 'create_mcp_server', 'archive_project', 'update_project', 'create_issue',
                    'change_permissions', 'change_instructions', 'delete_skill', 'update_mcp_server', 'delete_mcp_server', 'delete_card', 'merge_chat', 'open_pull_request',
                    'close_sprint', 'create_schedule', 'resume_schedule', 'delete_schedule'));
