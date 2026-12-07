-- Gemini CLI as a third tool an agent (and so a chat) can run on. Shares keep the tools they had: an owner
-- ticks Gemini CLI on a share for it to be allowed there.
ALTER TABLE agents DROP CONSTRAINT agents_provider_check;
ALTER TABLE agents ADD CONSTRAINT agents_provider_check CHECK (provider IN ('claude', 'codex', 'gemini'));
ALTER TABLE sessions DROP CONSTRAINT sessions_provider_check;
ALTER TABLE sessions ADD CONSTRAINT sessions_provider_check CHECK (provider IN ('claude', 'codex', 'gemini'));
