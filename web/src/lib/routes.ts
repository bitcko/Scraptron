// Route constants (no string-literal paths in features).
export const routes = {
  /** A new chat: where the app opens. */
  home: '/',
  /** A new chat with this agent (in this project) picked. */
  newChat: (agentId: string, projectId?: string) => `/?agent=${agentId}${projectId ? `&project=${projectId}` : ''}`,
  /** A new chat in this project, with the agent you used last. */
  newChatIn: (projectId: string) => `/?project=${projectId}`,
  chat: (id: string) => `/chat/${id}`,
  settings: '/settings',
  overview: '/settings/overview',
  projects: '/projects',
  project: (id: string) => `/projects/${id}`,
  projectBoard: (id: string) => `/projects/${id}?tab=board`,
  teams: '/settings/teams',
  agents: '/settings/agents',
  permissions: '/settings/permissions',
  agent: (id: string) => `/settings/agents/${id}`,
  tasks: '/tasks',
  ceo: '/ceo',
  office: '/office',
  projectOffice: (id: string) => `/office?project=${id}`,
  workers: '/settings/workers',
  tools: '/settings/tools',
  usage: '/settings/usage',
  people: '/settings/people',
  demoRequests: '/settings/demo-requests',
  notifications: '/settings/notifications',
  account: '/settings/account',
  security: '/settings/security',
  appearance: '/settings/appearance',
  forgot: '/forgot',
  invite: (token: string) => `/invite/${token}`,
} as const

/**
 * Pages that lived at the top before they moved under Settings. Saved notifications, bookmarks and messages keep
 * those addresses, so they lead on for good.
 */
export const MOVED_TO_SETTINGS = ['overview', 'agents', 'teams', 'tools', 'workers', 'people', 'usage', 'demo-requests', 'account', 'notifications'] as const

/** Where such an address leads now. */
export const movedTo = (path: string) => (path.replace(/\/$/, '') === '/account/security' ? routes.security : `${routes.settings}${path}`)
