-- A person's library of MCP servers (tools for agents beyond files and the shell). Given to agents, teams or
-- projects, they go with that person's own chats, on any tool (Claude Code, Codex, Gemini CLI). `secrets` holds
-- the values of environment variables (stdio) or headers (http), sealed with the server's key; the API returns
-- only their names.
CREATE TABLE mcp_servers (
    id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_id   UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    name       TEXT NOT NULL,
    transport  TEXT NOT NULL CHECK (transport IN ('stdio', 'http')),
    command    TEXT NOT NULL DEFAULT '',
    args       TEXT[] NOT NULL DEFAULT '{}',
    url        TEXT NOT NULL DEFAULT '',
    secrets    JSONB NOT NULL DEFAULT '{}',
    notes      TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (owner_id, name)
);

-- Where a server is used: an agent's chats, a team's agents' chats, or chats on a project.
CREATE TABLE agent_mcp_servers (
    agent_id  UUID NOT NULL REFERENCES agents (id) ON DELETE CASCADE,
    server_id UUID NOT NULL REFERENCES mcp_servers (id) ON DELETE CASCADE,
    PRIMARY KEY (agent_id, server_id)
);
CREATE TABLE team_mcp_servers (
    team_id   UUID NOT NULL REFERENCES teams (id) ON DELETE CASCADE,
    server_id UUID NOT NULL REFERENCES mcp_servers (id) ON DELETE CASCADE,
    PRIMARY KEY (team_id, server_id)
);
CREATE TABLE project_mcp_servers (
    project_id UUID NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
    server_id  UUID NOT NULL REFERENCES mcp_servers (id) ON DELETE CASCADE,
    PRIMARY KEY (project_id, server_id)
);
CREATE INDEX agent_mcp_servers_server ON agent_mcp_servers (server_id);
CREATE INDEX team_mcp_servers_server ON team_mcp_servers (server_id);
CREATE INDEX project_mcp_servers_server ON project_mcp_servers (server_id);

-- A shared machine runs the extra MCP servers (and skills with scripts) of the person it is shared with only
-- when its owner allows it.
ALTER TABLE worker_shares ADD COLUMN allow_mcp BOOLEAN NOT NULL DEFAULT false;
