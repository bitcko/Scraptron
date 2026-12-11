/**
 * The docs' pages, in reading order, grouped as the sidebar shows them. Each page is a Markdown file at
 * `landing/content/docs/<slug>.md`; its title and summary come from the file (`load.ts`).
 */

export interface DocSection {
  title: string
  pages: readonly string[]
}

export const DOC_SECTIONS: readonly DocSection[] = [
  { title: 'Get started', pages: ['get-started/what-is-scraptron', 'get-started/install', 'get-started/first-project', 'get-started/second-machine', 'get-started/more-accounts'] },
  { title: 'Planning and review', pages: ['guides/ceo-manager', 'guides/sprints', 'guides/board', 'guides/review'] },
  { title: 'Agents’ tools', pages: ['guides/tools'] },
  { title: 'Running it for a team', pages: ['running/hosting'] },
  { title: 'Security', pages: ['security/overview'] },
]

/**
 * What search engines and share cards show for each page: its name (the page's own heading), a `<title>` of
 * about 60 characters at most, and a description of 140 to 160. The page's first paragraph is often shorter,
 * so these are written apart from it.
 */
export const DOC_META: Readonly<Record<string, { name: string; title: string; description: string }>> = {
  'get-started/what-is-scraptron': {
    name: 'What Scraptron is',
    title: 'What Scraptron is: AI coding agents on your machines',
    description: 'Scraptron runs a company of AI coding agents on machines you own: the server, workers, agents, projects, the CEO Manager, and how work flows to review.',
  },
  'get-started/install': {
    name: 'Install on your machine',
    title: 'Install Scraptron on your machine · Scraptron docs',
    description: 'One line installs Scraptron and starts the server, the web app and this machine’s worker, with a database of its own. What you need first, and what it does.',
  },
  'get-started/first-project': {
    name: 'Your first project and agent',
    title: 'Your first project and agent · Scraptron docs',
    description: 'Make a project from a repository or folder, add a Claude Code, Codex, Gemini CLI or Antigravity CLI agent, chat in its own worktree, then review and merge.',
  },
  'get-started/second-machine': {
    name: 'Add a second machine',
    title: 'Add a second machine to run agents · Scraptron docs',
    description: 'Let any Mac, Linux machine or Windows PC run agents for you. It connects out to your server after a one-line install, and nothing else is opened on it.',
  },
  'get-started/more-accounts': {
    name: 'Work and personal accounts',
    title: 'Use a work and a personal tool account · Scraptron docs',
    description: 'Sign a worker in to more Claude Code, Codex or Gemini CLI accounts from the app, a work one and a personal one, and pick per project which one its agents use.',
  },
  'guides/ceo-manager': {
    name: 'The CEO Manager and plans',
    title: 'The CEO Manager and plans · Scraptron docs',
    description: 'Tell the CEO Manager a goal and it proposes tasks and who does each. Nothing starts until you approve, and queued tasks start when a machine has room.',
  },
  'guides/sprints': {
    name: 'Stories, sprints and retrospectives',
    title: 'Stories, sprints and retrospectives · Scraptron docs',
    description: 'The Product Owner turns features into stories, the Scrum Master plans sprints from the backlog, and when a sprint closes the agents run a retrospective.',
  },
  'guides/board': {
    name: 'The board',
    title: 'The Kanban board · Scraptron docs',
    description: 'Every Scraptron project has a Kanban board: moving a card starts, queues, accepts or sends back an agent’s work. Columns, stories, limits, rows and filters.',
  },
  'guides/review': {
    name: 'Review and merge',
    title: 'Review and merge agents’ work · Scraptron docs',
    description: 'A finished task waits in Review. Accept it and merge its branch, send it back with what to change, or let a reviewer agent look first. You decide last.',
  },
  'guides/tools': {
    name: 'Skills and MCP servers',
    title: 'Skills and MCP servers for agents · Scraptron docs',
    description: 'Give agents skills and MCP servers once and use them on Claude Code, Codex or Gemini CLI. Start from a library of well-known ones, keys kept encrypted.',
  },
  'running/hosting': {
    name: 'One server, workers anywhere',
    title: 'One server, workers anywhere · Scraptron docs',
    description: 'Run the Scraptron server in the cloud in hosted mode while each person’s machines connect out over wss://. Terraform on one EC2 instance, or Docker Compose.',
  },
  'security/overview': {
    name: 'What runs where',
    title: 'What runs where: security · Scraptron docs',
    description: 'What runs on your server and on your workers, what leaves your network, how sign-in and roles are checked, and how agents are kept to what they need.',
  },
}

/** Every page's slug, in reading order. */
export const DOC_SLUGS: readonly string[] = DOC_SECTIONS.flatMap((s) => s.pages)

/** The address of a page. */
export const docHref = (slug: string) => `/docs/${slug}`

/** The section a page is in. */
export const sectionOf = (slug: string) => DOC_SECTIONS.find((s) => s.pages.includes(slug))

/** The pages before and after one, for the links at its bottom. */
export function neighbours(slug: string): { prev?: string; next?: string } {
  const i = DOC_SLUGS.indexOf(slug)
  if (i < 0) return {}
  return { prev: DOC_SLUGS[i - 1], next: DOC_SLUGS[i + 1] }
}
