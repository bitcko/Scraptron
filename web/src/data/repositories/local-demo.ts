// Sample data for `VITE_DATA_MODE=local VITE_DEMO=1`: enough projects, agents, tasks and one chat to review every screen
// without a server. Never used against the API.
import type { UsageReport, UsageRow } from '@/domain/models'
import type { UsageRepository } from '@/domain/repositories'
import { ok, type Result } from '@/domain/result'
import type { LocalDb, LocalSessionRepository } from './scraptron-repositories.local'

export function seedDemo(db: LocalDb, sessions: LocalSessionRepository) {
  const now = db.now()
  const stamp = { created_at: now, updated_at: now }
  const projects = ['Billing service', 'Mobile app', 'Docs site', 'Data pipeline', 'Admin console', 'Marketing site', 'Search', 'Payments API', 'Onboarding'].map((name, i) => ({
    id: db.id(), name, description: `Work on the ${name.toLowerCase()}.`, status: i === 4 ? ('paused' as const) : ('active' as const),
    repo_url: `git@github.com:acme/${name.toLowerCase().replace(/\s+/g, '-')}.git`, default_branch: 'main', workspace_kind: 'git' as const, folder: '', reviewer_id: null, wip_limits: {}, issue_writeback: false, worktrees_in_folder: false, template: '', preferred_worker_id: null, ...stamp,
  }))
  db.projects.push(...projects)
  const names = [['ada', 'Ada', '🦊', '#7c5cff', 'Backend engineer'], ['linus', 'Linus', '', '#0ea5e9', 'Reviewer'], ['grace', 'Grace', '🐙', '#10b981', 'Frontend engineer'],
    ['ken', 'Ken', '', '#f59e0b', 'Release manager'], ['margaret', 'Margaret', '🚀', '#ef4444', 'QA'], ['barbara', 'Barbara', '', '#8b5cf6', 'Architect'],
    ['dennis', 'Dennis', '', '#14b8a6', 'DevOps'], ['frances', 'Frances', '', '#ec4899', 'Data engineer'], ['alan', 'Alan', '🧠', '#6366f1', 'Researcher']] as const
  const agents = names.map(([name, display_name, avatar, color, role], i) => ({
    id: db.id(), name, display_name, avatar, color, role, description: '', instructions: '', provider: i % 3 === 2 ? ('codex' as const) : ('claude' as const),
    model: i % 3 === 2 ? 'gpt-5-codex' : 'sonnet', default_model: '', permission_mode: 'acceptEdits' as const, git_access: i < 2, local: '' as const, source: 'app' as const, ...stamp,
  }))
  db.agents.push(...agents)
  const team = { id: db.id(), name: 'Platform', description: 'Core services.', color: '#5038d7', ...stamp }
  db.teams.push(team)
  for (const a of agents.slice(0, 5)) db.teamMembers.push([team.id, a.id])
  for (const p of projects) {
    db.projectTeams.push([p.id, team.id])
    for (const a of agents.slice(0, 4)) db.projectAgents.push([p.id, a.id])
  }
  const titles = ['Add retry to invoice sync', 'Fix login redirect loop', 'Write the API reference', 'Speed up the nightly import', 'Dark mode for settings']
  titles.forEach((title, i) =>
    db.tasks.push({ id: db.id(), project_id: projects[i % projects.length]!.id, title, description: '', status: (['approved', 'running', 'review', 'done', 'proposed'] as const)[i]!,
      priority: (['high', 'normal', 'low'] as const)[i % 3]!, assignee_id: agents[i]!.id, worker_id: null, worker_name: null, session_id: null, depends_on: [], waiting_for: [], chats: [], work: null, review_rounds: 0, review_verdict: '' as const, review_note: '', review_by: '', completed_at: i === 3 ? now : null, ...stamp }),
  )
  // Two weeks of history for the dashboard's charts: tasks finished on earlier days, and agents' turns each day.
  const daysAgo = (d: number, h = 0) => new Date(Date.now() - d * 86_400_000 - h * 3_600_000).toISOString()
  ;['Rotate the API keys', 'Cache the search index', 'Fix flaky upload test', 'Add CSV export', 'Split the billing module', 'Upgrade the router'].forEach((title, i) => {
    const at = daysAgo([1, 2, 4, 5, 8, 11][i]!)
    db.tasks.push({ id: db.id(), project_id: projects[i % projects.length]!.id, title, description: '', status: 'done', priority: 'normal', assignee_id: agents[i % agents.length]!.id,
      worker_id: null, worker_name: null, session_id: null, depends_on: [], waiting_for: [], chats: [], work: null, review_rounds: 0, review_verdict: '' as const, review_note: '', review_by: '',
      completed_at: at, created_at: at, updated_at: at })
  })
  ;[6, 9, 4, 12, 15, 7, 3, 10, 14, 18, 11, 16, 13, 8].forEach((n, d) => {
    for (let k = 0; k < n; k++) db.turnLog.push(daysAgo(13 - d, k % 6))
  })
  const ada = agents[0]!
  const p = projects[0]!
  sessions.sessions.push({
    id: db.id(), agent_id: ada.id, agent_name: ada.name, project_id: p.id, project_name: p.name, task_id: null, worker_id: null, worker_name: 'MacBook Pro',
    provider: 'claude', title: 'Add retry to invoice sync', status: 'idle', branch: 'scraptron/ada/3', worktree: '/tmp/wt', base_commit: '', cost_usd: 0.42, error: '', merged_at: null, pr_url: '', asleep: false, ...stamp, live: '', queued: [], apps: [],
    messages: [
      { id: 1, role: 'user', text: 'The invoice sync fails when Stripe times out. Add a retry with backoff and a test.', created_at: now },
      { id: 2, role: 'assistant', text: "I'll look at the sync job first, then add the retry.", created_at: now },
      { id: 3, role: 'tool', text: 'Read src/billing/sync.rs', data: { name: 'Read', input: { file_path: 'src/billing/sync.rs' } }, created_at: now },
      { id: 4, role: 'tool', text: 'cargo test billing', data: { name: 'Bash', input: { command: 'cargo test billing', description: 'Run the billing tests' } }, created_at: now },
      { id: 5, role: 'todos', text: '', data: [{ content: 'Read the sync job', status: 'completed' }, { content: 'Add retry with backoff', status: 'in_progress', activeForm: 'Adding retry' }, { content: 'Write a test', status: 'pending' }], created_at: now },
      { id: 6, role: 'assistant', text: 'Done. `sync_invoices` now retries **3 times** with exponential backoff (1s, 2s, 4s).\n\n```rust\nretry(3, Duration::from_secs(1), || client.sync()).await?\n```\n\n- [ ] Ship it now\n- [ ] Add a metric first', created_at: now },
    ],
  })
  // Two more chats, working now, so the sidebar's tree shows more than one machine.
  const ago = (min: number) => new Date(Date.now() - min * 60_000).toISOString()
  const working = [
    [agents[1]!, projects[1]!, null, 'MacBook Pro', 'Fix login redirect loop', 'scraptron/linus/7', 'claude', 12],
    [agents[2]!, projects[2]!, 'w-mini', 'mac-mini', 'Write the API reference', 'scraptron/grace/2', 'codex', 41],
  ] as const
  for (const [a, pr, wid, wname, title, branch, provider, min] of working)
    sessions.sessions.push({
      id: db.id(), agent_id: a.id, agent_name: a.name, project_id: pr.id, project_name: pr.name, task_id: null, task_title: title, worker_id: wid, worker_name: wname,
      provider, title, status: 'running', branch, worktree: '/tmp/wt', base_commit: '', cost_usd: 0.18, error: '', merged_at: null, pr_url: '', asleep: false,
      created_at: ago(min), updated_at: ago(min), live: '', queued: [], apps: [], messages: [{ id: 1, role: 'user', text: title, created_at: ago(min) }],
    })
}

/** Made-up usage for the demo: 30 days, spread over the projects and agents there are (or sample names). */
export class DemoUsageRepository implements UsageRepository {
  readonly demo = true
  private readonly db: LocalDb
  constructor(db: LocalDb) {
    this.db = db
  }
  report = async (): Promise<Result<UsageReport>> => {
    // The same numbers every time: a small hash in place of Math.random.
    const wave = (i: number) => ((Math.sin(i * 12.9898) * 43758.5453) % 1 + 1) % 1
    const today = new Date()
    const days = Array.from({ length: 30 }, (_, i) => {
      const d = new Date(today)
      d.setDate(d.getDate() - (29 - i))
      const weekend = d.getDay() === 0 || d.getDay() === 6
      const cost = round((weekend ? 0.8 : 3.5) + wave(i) * (weekend ? 1.5 : 6))
      return { date: d.toISOString().slice(0, 10), cost, turns: Math.round(cost * 6), hours: round(cost * 0.4) }
    })
    const total = days.reduce((s, d) => s + d.cost, 0)
    const split = (names: string[], shared: (i: number) => boolean = () => false): UsageRow[] => {
      const weights = names.map((_, i) => 1 + wave(i + 7) * 4)
      const sum = weights.reduce((a, b) => a + b, 0)
      return names.map((name, i) => { const cost = round((total * weights[i]!) / sum); return { name, cost, turns: Math.round(cost * 6), hours: round(cost * 0.4), shared: shared(i) } }).sort((a, b) => b.cost - a.cost)
    }
    const projects = this.db.projects.length ? this.db.projects.slice(0, 6).map((p) => p.name) : ['Billing service', 'Mobile app', 'Docs site']
    const agents = this.db.agents.length ? this.db.agents.slice(0, 6).map((a) => a.display_name || a.name) : ['Ada', 'Linus', 'Grace']
    const workers = ['MacBook Pro', 'Studio Mac', "Sam's Linux box"]
    const by_worker = split(workers, (i) => i === 2)
    const turns = days.reduce((s, d) => s + d.turns, 0)
    const hours = round(days.reduce((s, d) => s + d.hours, 0))
    return ok({
      days, by_project: split(projects), by_agent: split(agents), by_worker, turns, hours, cost: round(total),
      on_my_machines: [{ worker: 'Studio Mac', person: 'Sam', turns: 42, hours: 6.5, cap_turns: 100, cap_hours: null }],
      my_shares: [{ worker: "Sam's Linux box", person: 'Sam', turns: 18, hours: 2.1, cap_turns: null, cap_hours: 10 }],
    })
  }
}

const round = (n: number) => Math.round(n * 100) / 100

/** Usage in memory, outside the demo: nothing used yet. */
export class LocalUsageRepository implements UsageRepository {
  readonly demo = false
  report = async (): Promise<Result<UsageReport>> => {
    const today = new Date()
    const days = Array.from({ length: 30 }, (_, i) => {
      const d = new Date(today)
      d.setDate(d.getDate() - (29 - i))
      return { date: d.toISOString().slice(0, 10), turns: 0, hours: 0, cost: 0 }
    })
    return ok({ days, by_project: [], by_agent: [], by_worker: [], turns: 0, hours: 0, cost: 0, on_my_machines: [], my_shares: [] })
  }
}
