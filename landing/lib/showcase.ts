/**
 * What the app frame on the home page shows: a still of Scraptron's own screens, one tab per thing people do
 * there. Plain data so the markup stays readable and the tests can check every tab has something to show.
 */

export type ShowcaseTab = {
  id: 'run' | 'plan' | 'review' | 'machines'
  label: string
  /** One sentence under the frame that says what the screen is for. */
  caption: string
  /** The page the sidebar marks as open. */
  nav: string
}

export const SHOWCASE_TABS: readonly ShowcaseTab[] = [
  { id: 'run', label: 'Run agents', nav: 'Chats', caption: 'Every agent works in its own chat, on its own branch. You see each step as it happens and can step in at any time.' },
  { id: 'plan', label: 'Approve plans', nav: 'CEO Manager', caption: 'The CEO Manager turns a goal into tasks for your agents. Nothing starts until you approve the plan.' },
  { id: 'review', label: 'Review changes', nav: 'Tasks', caption: 'Finished work waits for you: the files changed, the checks, and a reviewer agent’s notes. Merge it or send it back.' },
  { id: 'machines', label: 'Your machines', nav: 'Workers', caption: 'Each machine shows what it can run and how busy it is. Agents go where there is room.' },
]

export const SHOWCASE_NAV = ['Dashboard', 'CEO Manager', 'Tasks', 'Chats', 'Projects', 'Workers'] as const

/** The sidebar's "Running now" tree: machine, then project, then chats. */
export const SHOWCASE_TREE = [
  {
    machine: 'MacBook Pro',
    projects: [
      { name: 'Shop', chats: [{ title: 'Sign in with GitHub', status: 'running', meta: 'ada/3 · 2m' }, { title: 'Cart totals', status: 'idle', meta: 'linus/1 · 18m' }] },
    ],
  },
  {
    machine: 'mac-mini',
    projects: [{ name: 'Docs site', chats: [{ title: 'Install guide', status: 'running', meta: 'grace/2 · now' }] }],
  },
] as const

export const SHOWCASE_CHAT = [
  { who: 'you', text: 'Add sign in with GitHub to the shop. Keep the email sign-in.' },
  { who: 'agent', text: 'I’ll add a GitHub button next to the email form and a callback route that links the account by email.' },
  { who: 'tool', text: 'Read src/auth/session.ts' },
  { who: 'tool', text: 'Edited src/auth/github.ts  +84' },
  { who: 'tool', text: 'Ran npm test  ·  42 passed' },
  { who: 'agent', text: 'Done. Sign in works with both, and the tests cover a new and a returning GitHub user. Ready for review.' },
] as const

export const SHOWCASE_PLAN = {
  goal: 'Add sign in with GitHub to the shop',
  tasks: [
    { title: 'GitHub sign-in button and callback', agent: 'Ada', tool: 'Claude Code' },
    { title: 'Link accounts that share an email', agent: 'Linus', tool: 'Codex' },
    { title: 'Document the new sign-in', agent: 'Grace', tool: 'Gemini CLI' },
  ],
} as const

export const SHOWCASE_REVIEW = {
  title: 'GitHub sign-in button and callback',
  branch: 'scraptron/ada/3',
  files: [
    { path: 'src/auth/github.ts', add: 84, del: 0 },
    { path: 'src/auth/session.ts', add: 12, del: 3 },
    { path: 'src/pages/sign-in.tsx', add: 21, del: 2 },
    { path: 'tests/auth.test.ts', add: 48, del: 0 },
  ],
  checks: ['Tests pass (42)', 'Type check clean', 'Reviewer: looks right, one note on error text'],
} as const

export const SHOWCASE_MACHINES = [
  { name: 'MacBook Pro', os: 'macOS', tools: 'Claude Code, Codex', busy: 3, slots: 4 },
  { name: 'mac-mini', os: 'macOS', tools: 'Claude Code, Gemini CLI', busy: 1, slots: 4 },
  { name: 'build-box', os: 'Linux', tools: 'Codex, Ollama', busy: 0, slots: 6 },
] as const
