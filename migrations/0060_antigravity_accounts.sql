-- Antigravity CLI accounts: run with the account's folder as its home, it keeps that account's login there.
ALTER TABLE worker_accounts DROP CONSTRAINT worker_accounts_tool_check;
ALTER TABLE worker_accounts ADD CONSTRAINT worker_accounts_tool_check CHECK (tool IN ('claude', 'codex', 'gemini', 'antigravity'));
ALTER TABLE project_accounts DROP CONSTRAINT project_accounts_tool_check;
ALTER TABLE project_accounts ADD CONSTRAINT project_accounts_tool_check CHECK (tool IN ('claude', 'codex', 'gemini', 'antigravity'));
