-- The CEO Manager (and the other assistants) may run on Claude Code, Codex or Gemini CLI.
-- auto_tool: let Scraptron pick, Claude Code first when the machine has it. Team agents ignore it:
-- they always run on their `provider`.
ALTER TABLE agents ADD COLUMN auto_tool BOOLEAN NOT NULL DEFAULT true;
-- A model set before there was a choice is a Claude model: those stay on Claude Code.
UPDATE agents SET auto_tool = false WHERE kind <> 'agent' AND model <> '';
