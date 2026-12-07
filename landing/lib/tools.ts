/**
 * The apps `scraptron connect <app>` sets up (`src/connect.rs`), and what it changes in each. The landing page's
 * "Your tools" chapter lets the reader pick one.
 */
export interface ConnectApp {
  /** The name `scraptron connect` takes. */
  id: string
  name: string
  /** What connecting changes, in plain words. */
  how: string
}

export const CONNECT_APPS: readonly ConnectApp[] = [
  { id: 'claude', name: 'Claude Code', how: 'Adds the tools with claude mcp add, and a Scraptron skill in ~/.claude/skills.' },
  { id: 'codex', name: 'Codex', how: 'Adds the tools with codex mcp add, and a Scraptron skill in ~/.agents/skills.' },
  { id: 'gemini', name: 'Gemini CLI', how: 'Adds the tools with gemini mcp add, and a Scraptron skill in ~/.agents/skills.' },
  { id: 'claude-desktop', name: 'Claude Desktop', how: 'Adds Scraptron to claude_desktop_config.json, and keeps a .scraptron-backup of the file first.' },
  { id: 'cursor', name: 'Cursor', how: 'Adds Scraptron to ~/.cursor/mcp.json, and keeps a .scraptron-backup of the file first.' },
  { id: 'vscode', name: 'VS Code', how: 'Adds Scraptron to your VS Code mcp.json, and keeps a .scraptron-backup of the file first.' },
]

/** The command for an app, as the reader would type it. */
export const connectCommand = (id: string) => `scraptron connect ${id}`

/** An app by its id; the first one when the id is unknown. */
export const connectApp = (id: string): ConnectApp => CONNECT_APPS.find((a) => a.id === id) ?? CONNECT_APPS[0]!
