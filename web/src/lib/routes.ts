// Route constants (no string-literal paths in features).
export const routes = {
  /** A new chat: where the app opens. */
  home: '/',
  /** A new chat with this agent (in this project) picked. */
  newChat: (agentId: string, projectId?: string) => `/?agent=${agentId}${projectId ? `&project=${projectId}` : ''}`,
  chat: (id: string) => `/chat/${id}`,
  overview: '/overview',
  projects: '/projects',
  project: (id: string) => `/projects/${id}`,
  teams: '/teams',
  agents: '/agents',
  agent: (id: string) => `/agents/${id}`,
  tasks: '/tasks',
  ceo: '/ceo',
  office: '/office',
  projectOffice: (id: string) => `/office?project=${id}`,
  workers: '/workers',
  tools: '/tools',
  usage: '/usage',
  people: '/people',
  demoRequests: '/demo-requests',
  notifications: '/notifications',
  account: '/account',
  security: '/account/security',
  forgot: '/forgot',
  invite: (token: string) => `/invite/${token}`,
} as const
