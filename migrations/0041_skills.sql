-- A person's library of skills (the Agent Skills format: a SKILL.md with a name and a description, and small
-- files beside it). Given to agents, teams or projects, they go with that person's own chats, on any tool.
CREATE TABLE skills (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_id    UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    name        TEXT NOT NULL,
    description TEXT NOT NULL,
    -- The instructions under SKILL.md's front matter.
    body        TEXT NOT NULL DEFAULT '',
    -- Other files of the skill, by path inside its folder: {"scripts/check.sh": "..."}.
    files       JSONB NOT NULL DEFAULT '{}',
    version     INT NOT NULL DEFAULT 1,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (owner_id, name)
);
CREATE TABLE agent_skills (
    agent_id UUID NOT NULL REFERENCES agents (id) ON DELETE CASCADE,
    skill_id UUID NOT NULL REFERENCES skills (id) ON DELETE CASCADE,
    PRIMARY KEY (agent_id, skill_id)
);
CREATE TABLE team_skills (
    team_id  UUID NOT NULL REFERENCES teams (id) ON DELETE CASCADE,
    skill_id UUID NOT NULL REFERENCES skills (id) ON DELETE CASCADE,
    PRIMARY KEY (team_id, skill_id)
);
CREATE TABLE project_skills (
    project_id UUID NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
    skill_id   UUID NOT NULL REFERENCES skills (id) ON DELETE CASCADE,
    PRIMARY KEY (project_id, skill_id)
);
CREATE INDEX agent_skills_skill ON agent_skills (skill_id);
CREATE INDEX team_skills_skill ON team_skills (skill_id);
CREATE INDEX project_skills_skill ON project_skills (skill_id);
