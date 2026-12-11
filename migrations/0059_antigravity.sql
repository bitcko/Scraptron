-- Antigravity CLI (`agy`, Google's successor to Gemini CLI for Google sign-in) as a fourth tool an agent (and so a
-- chat) can run on. Shares keep the tools they had: an owner ticks Antigravity CLI on a share for it to be allowed
-- there. Extra accounts stay with the three tools that keep their login in a folder.
ALTER TABLE agents DROP CONSTRAINT agents_provider_check;
ALTER TABLE agents ADD CONSTRAINT agents_provider_check CHECK (provider IN ('claude', 'codex', 'gemini', 'antigravity'));
ALTER TABLE sessions DROP CONSTRAINT sessions_provider_check;
ALTER TABLE sessions ADD CONSTRAINT sessions_provider_check CHECK (provider IN ('claude', 'codex', 'gemini', 'antigravity'));
