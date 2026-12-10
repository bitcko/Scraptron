-- Agents run headless: nobody can answer a permission prompt, so "manual" (ask) refused every file
-- change on Claude Code, kept Codex read-only and stalled Gemini CLI. New agents now start in
-- "acceptEdits" (files in their own worktree), and agents still on the old default move to it.
-- The template's code reviewer asks before changes on purpose, so it keeps "manual".
-- Assistants (manager, Product Owner, Scrum Master) only have Scraptron's tools, so they stay as they are.
ALTER TABLE agents ALTER COLUMN permission_mode SET DEFAULT 'acceptEdits';

UPDATE agents SET permission_mode = 'acceptEdits', updated_at = now()
WHERE kind = 'agent' AND permission_mode = 'manual' AND name <> 'code-reviewer';
