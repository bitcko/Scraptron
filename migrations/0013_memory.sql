-- What agents remember between chats.
--   agent_id + project_id: one agent's notes about one project;
--   project_id only:       notes shared by every agent on the project;
--   agent_id only:         the CEO Manager's notes, one set per person (user_id).
CREATE TABLE memories (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    agent_id    UUID REFERENCES agents (id) ON DELETE CASCADE,
    project_id  UUID REFERENCES projects (id) ON DELETE CASCADE,
    user_id     UUID REFERENCES users (id) ON DELETE CASCADE,
    -- Who wrote it ("Sara", "Manager", or a person's name), and from which chat.
    author      TEXT NOT NULL DEFAULT '',
    session_id  UUID REFERENCES sessions (id) ON DELETE SET NULL,
    text        TEXT NOT NULL,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK (agent_id IS NOT NULL OR project_id IS NOT NULL)
);
CREATE INDEX memories_project_idx ON memories (project_id, agent_id);
CREATE INDEX memories_agent_idx ON memories (agent_id, user_id);

-- The CEO's own instructions for the manager (its built-in ones are reset at every start).
ALTER TABLE agents ADD COLUMN custom_instructions TEXT NOT NULL DEFAULT '';
