/** The public docs, where each guide's "Read more" goes. */
export const DOCS = 'https://scraptron.com/docs/'

/** Each page with a quick guide, and the docs page that says more (`landing/content/docs/<slug>.md`). */
export const GUIDE_DOCS = {
  dashboard: 'get-started/what-is-scraptron',
  projects: 'get-started/first-project',
  project: 'get-started/first-project',
  teams: 'get-started/what-is-scraptron',
  agents: 'get-started/first-project',
  agent: 'get-started/first-project',
  tasks: 'guides/board',
  ceo: 'guides/ceo-manager',
  office: 'get-started/what-is-scraptron',
  workers: 'get-started/second-machine',
  tools: 'guides/tools',
  usage: null,
  people: 'running/hosting',
  demoRequests: null,
  notifications: null,
  account: 'security/overview',
  security: 'security/overview',
} as const satisfies Record<string, string | null>

export type GuidePage = keyof typeof GUIDE_DOCS
