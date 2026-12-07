/** What the "Project status" page says works and what doesn't yet, kept apart so it can be checked. */

/** What has been built and checked, from the project's own notes (README and HANDOFF). */
export const WORKS = [
  'Projects, teams, agents and a Kanban board with a backlog, stories and sprints',
  'Agents on Claude Code, Codex and Gemini CLI, or a local model in Ollama or LM Studio',
  'The CEO Manager, Product Owner and Scrum Master, on the tool you pick',
  'Review by you or a reviewer agent, then merge or a pull request',
  'More machines as workers, shared with others within limits',
  'People with roles per project or for a whole workspace',
  'Your MCP servers and skills, and Scraptron in your own agent apps',
  'One-line install, backups to one file, and restore',
] as const

/** What hasn't been tried for real yet, or isn't there yet (README, "Known limits"). */
export const NOT_YET = [
  'Public downloads: the repository is private for now, so the one-line install needs the files hosted first',
  'A hosted server: it is built, but none has been deployed',
  'A real Windows PC, and a Linux machine outside Docker',
  'A second physical machine since the latest changes',
  'A real Gemini CLI chat with a sign-in (it was checked with a stand-in)',
  'A sandbox for agents on Linux and Windows (macOS has one)',
] as const
