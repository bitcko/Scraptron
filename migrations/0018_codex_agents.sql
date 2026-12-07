-- Agents can also come from Codex (`~/.codex/agents/*.toml`, "Import from Codex").
ALTER TABLE agents DROP CONSTRAINT agents_source_check;
ALTER TABLE agents ADD CONSTRAINT agents_source_check CHECK (source IN ('app', 'claude-agents', 'codex-agents'));
