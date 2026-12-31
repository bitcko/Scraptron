/** The public docs, where each guide's "Read more" goes. */
export const DOCS = 'https://scraptron.com/docs/'

/** Each page with a quick guide, and the docs page that says more (`landing/content/docs/<slug>.md`). */
export const GUIDE_DOCS = {
  home: 'guides/chat',
  dashboard: 'get-started/what-is-scraptron',
  projects: 'get-started/first-project',
  project: 'get-started/first-project',
  teams: 'get-started/what-is-scraptron',
  agents: 'get-started/first-project',
  agent: 'guides/chat',
  permissions: 'guides/permissions',
  tasks: 'guides/board',
  ceo: 'guides/ceo-manager',
  office: 'guides/office',
  workers: 'get-started/second-machine',
  tools: 'guides/tools',
  usage: null,
  people: 'running/people',
  demoRequests: null,
  notifications: 'guides/notifications',
  account: 'running/people',
  security: 'security/sign-in',
} as const satisfies Record<string, string | null>

export type GuidePage = keyof typeof GUIDE_DOCS
