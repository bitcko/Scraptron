import { describe, expect, it } from 'vitest'
import type { Agent, Project, Task, Team } from '@/domain/models'
import { byPriority, installCommand, missingTools, neighbours, personInitials, workWarning } from '..'
import { agentsByTeam, assignableAgents, checkAgentName, checkBranch, checkColor, checkModel, checkName, checkRepo, displayName, groupTasksByStatus, initials, officeRooms, reduceSession, suggestName, workingAgents, planOutcome } from '..'

const task = (id: string, status: Task['status'], priority: Task['priority'] = 'normal', created_at = '2026-01-01T00:00:00Z'): Task => ({
  id, project_id: 'p', project_name: 'P', title: id, description: '', status, priority, assignee_id: null, assignee_name: null, created_at, updated_at: created_at, worker_id: null, worker_name: null, depends_on: [], waiting_for: [], chats: [], work: null, review_rounds: 0, review_verdict: '' as const, review_note: '', review_by: '', kind: 'task' as const, parent_id: null, parent_title: null, acceptance: [], points: null, source: '', source_ref: '', children: 0, children_done: 0, position: 0, sprint_id: null, labels: [], due_at: null, session_id: null, completed_at: null,
})
const agent = (id: string): Agent => ({
  id, name: id, display_name: '', avatar: '', color: '#000000', role: '', description: '', instructions: '', provider: 'claude', model: '', default_model: '', permission_mode: 'manual', git_access: false, local: '', source: 'app',
  created_at: '', updated_at: '', team_ids: [], project_ids: [], open_tasks: 0,
})
const team = (id: string, members: string[]): Team => ({ id, name: id, description: '', color: '#000000', created_at: '', updated_at: '', member_ids: members, project_ids: [], member_roles: {}, people_count: 0 })
const project = (teams: string[], agents: string[]): Project => ({
  id: 'p', name: 'P', description: '', status: 'active', repo_url: '', default_branch: 'main', workspace_kind: 'git', folder: '', reviewer_id: null, wip_limits: {}, issue_writeback: false, worktrees_in_folder: false, template: '', preferred_worker_id: null, created_at: '', updated_at: '', team_ids: teams, agent_ids: agents, open_tasks: 0, done_tasks: 0,
})

describe('task board', () => {
  it('keeps the seven main columns (backlog first) and adds closed ones only when used', () => {
    const cols = groupTasksByStatus([task('a', 'done'), task('b', 'failed')])
    expect(cols.map((c) => c.status)).toEqual(['backlog', 'proposed', 'approved', 'queued', 'running', 'review', 'done', 'failed'])
  })

  it('keeps the order cards were put in, then newest first', () => {
    const cols = groupTasksByStatus([
      { ...task('old', 'approved', 'normal', '2026-01-01T00:00:00Z'), position: -1000 },
      task('new', 'approved', 'normal', '2026-02-01T00:00:00Z'),
      task('newer', 'approved', 'high', '2026-03-01T00:00:00Z'),
    ])
    expect(cols.find((c) => c.status === 'approved')!.tasks.map((t) => t.id)).toEqual(['old', 'newer', 'new'])
    expect(byPriority(cols.find((c) => c.status === 'approved')!.tasks).map((t) => t.id)).toEqual(['newer', 'new', 'old'])
  })

  it('finds the cards around a drop', () => {
    const col = [task('a', 'approved'), task('b', 'approved'), task('c', 'approved')]
    expect(neighbours(col, 0)).toEqual({ before: undefined, after: 'a' })
    expect(neighbours(col, 2)).toEqual({ before: 'b', after: 'c' })
    expect(neighbours(col, 3)).toEqual({ before: 'c', after: undefined })
  })
})

describe('agents and teams', () => {
  it('groups agents under their teams and keeps the loose ones', () => {
    const groups = agentsByTeam([team('dev', ['a'])], [agent('a'), agent('b')])
    expect(groups.map((g) => [g.team?.id ?? null, g.agents.map((a) => a.id)])).toEqual([['dev', ['a']], [null, ['b']]])
  })

  it('offers the project team members and direct agents for a task', () => {
    const all = [agent('a'), agent('b'), agent('c')]
    expect(assignableAgents(project(['dev'], ['c']), [team('dev', ['a'])], all).map((a) => a.id)).toEqual(['a', 'c'])
    expect(assignableAgents(project([], []), [], all)).toHaveLength(3)
  })

  it('makes initials', () => {
    expect(initials('backend-dev')).toBe('BD')
    expect(initials('caveman:cavecrew-builder')).toBe('CC')
  })

  it('skips brackets and other marks in display names', () => {
    expect(initials('Bea (Business analyst)')).toBe('BB')
    expect(initials('Uma (UX/UI)')).toBe('UU')
    expect(initials('"Sam" & co.')).toBe('SC')
    expect(initials('سارة (مبيعات)')).toBe('سم')
    expect(initials('(( ))')).toBe('?')
  })

  it('makes person initials from the first and last word', () => {
    expect(personInitials('Sara Nasser')).toBe('SN')
    expect(personInitials('Sara (Sales) Nasser')).toBe('SN')
    expect(personInitials('Test CEO (admin)')).toBe('TA')
    expect(personInitials('  ')).toBe('?')
  })
})

describe('form checks mirror the server', () => {
  it('names', () => {
    expect(checkName('  ')).toBe('required')
    expect(checkName('x'.repeat(121))).toBe('tooLong')
    expect(checkAgentName('backend-dev')).toBeNull()
    expect(checkAgentName('--dangerously-skip-permissions')).toBe('agentName')
  })
  it('repos, branches, colours, models', () => {
    expect(checkRepo('')).toBeNull()
    expect(checkRepo('~/Documents/projects/myapp')).toBeNull()
    expect(checkRepo('git@github.com:a/b.git')).toBeNull()
    expect(checkRepo('--upload-pack=x')).toBe('repo')
    expect(checkBranch('feature/auth')).toBeNull()
    expect(checkBranch('a..b')).toBe('branch')
    expect(checkColor('#4f6bed')).toBeNull()
    expect(checkColor('blue')).toBe('color')
    expect(checkModel('')).toBeNull()
    expect(checkModel('-x')).toBe('model')
  })
})

describe('office and live sessions', () => {
  const session = (id: string, agent_id: string, status: 'running' | 'idle', title = 't'): import('@/domain/models').Session => ({
    id, agent_id, agent_name: agent_id, project_id: 'p', project_name: 'MyApp', task_id: null, worker_id: null, worker_name: null, provider: 'claude', title, status,
    branch: '', worktree: '', base_commit: '', cost_usd: 0, error: '', merged_at: null, pr_url: '', asleep: false, created_at: '', updated_at: '',
  })

  it('puts each agent in one room: the project teams, then direct agents', () => {
    const agents = [agent('a'), agent('b'), agent('c')]
    const p = project(['dev'], ['c'])
    const rooms = officeRooms([team('dev', ['a', 'b']), team('sales', ['b'])], agents, p)
    expect(rooms.map((r) => [r.id, r.agents.map((a) => a.id)])).toEqual([['dev', ['a', 'b']], ['other', ['c']]])
    expect(officeRooms([team('dev', ['a'])], agents).map((r) => r.agents.length)).toEqual([1, 2])
  })

  it('marks agents working from active sessions only', () => {
    const w = workingAgents([session('1', 'a', 'running', 'Auth API'), session('2', 'a', 'running'), session('3', 'b', 'idle')])
    expect(w.get('a')).toMatchObject({ count: 2, title: 'Auth API' })
    expect(w.has('b')).toBe(false)
  })

  it('streams text and keeps saved messages once', () => {
    let d: import('@/domain/models').SessionDetail = { ...session('s', 'a', 'running'), messages: [], live: '', queued: [], apps: [] }
    d = reduceSession(d, { type: 'delta', session_id: 's', text: 'Hel' })
    d = reduceSession(d, { type: 'delta', session_id: 's', text: 'lo' })
    expect(d.live).toBe('Hello')
    const msg = { id: 7, role: 'assistant' as const, text: 'Hello', created_at: '' }
    d = reduceSession(d, { type: 'message', session_id: 's', message: msg })
    d = reduceSession(d, { type: 'message', session_id: 's', message: msg })
    expect(d.messages).toHaveLength(1)
    expect(d.live).toBe('')
    d = reduceSession(d, { type: 'delta', session_id: 'other', text: 'x' })
    expect(d.live).toBe('')
  })

  it('names and suggestions', () => {
    expect(displayName({ name: 'backend-dev', display_name: 'Sara' })).toBe('Sara')
    expect(displayName({ name: 'backend-dev', display_name: '  ' })).toBe('backend-dev')
    expect(suggestName(['Sara'])).toBe('Omar')
  })
})

describe('What a decision on a plan led to', () => {
  const t = (status: string, depends_on: string[] = []) => ({ status, depends_on }) as import('@/domain/models').Plan['tasks'][number]
  it('says what started, what waits for other tasks or a worker, and what is still open', () => {
    expect(planOutcome({ status: 'approved', tasks: [t('running'), t('rejected')] })).toEqual({ key: 'started', started: 1, waiting: 0, after: 0 })
    expect(planOutcome({ status: 'approved', tasks: [t('running'), t('queued'), t('queued')] })).toEqual({ key: 'startedWaiting', started: 1, waiting: 2, after: 0 })
    expect(planOutcome({ status: 'approved', tasks: [t('running'), t('queued', ['a'])] })).toEqual({ key: 'startedAfter', started: 1, waiting: 0, after: 1 })
    expect(planOutcome({ status: 'approved', tasks: [t('running'), t('queued', ['a']), t('queued')] })).toEqual({ key: 'startedAfterWaiting', started: 1, waiting: 1, after: 1 })
    expect(planOutcome({ status: 'pending', tasks: [t('running'), t('proposed')] })).toEqual({ key: 'partly', started: 1, waiting: 0, after: 0 })
    expect(planOutcome({ status: 'rejected', tasks: [t('rejected')] })).toEqual({ key: 'rejected', started: 0, waiting: 0, after: 0 })
  })
})

describe('worker tools', () => {
  it('lists what a connected worker lacks, nothing before it connected', () => {
    expect(missingTools({ os: '', tools: {} })).toEqual([])
    expect(missingTools({ os: 'linux', tools: { git: '2.47' } })).toEqual(['claude', 'codex'])
    expect(missingTools({ os: 'macos', tools: { claude: '2', codex: '1', git: '2' } })).toEqual([])
  })
  it('gives each system its own install line', () => {
    expect(installCommand('claude', 'windows')).toBe('irm https://claude.ai/install.ps1 | iex')
    expect(installCommand('claude', 'linux')).toBe('curl -fsSL https://claude.ai/install.sh | bash')
    expect(installCommand('git', 'macos')).toBe('xcode-select --install')
    expect(installCommand('git', 'linux')).toBe('sudo apt install -y git')
    expect(installCommand('git', 'windows')).toBe('winget install --id Git.Git -e')
    expect(installCommand('codex', 'windows')).toBe('npm install -g @openai/codex')
  })
})

describe('What a task in review still lacks in git', () => {
  const w = (status: string, work: { commits: number; dirty: boolean; pushed: boolean | null } | null) => workWarning({ status, work })
  it('warns about nothing done, changes not committed, and commits not pushed', () => {
    expect(w('review', { commits: 0, dirty: false, pushed: null })).toBe('nothing')
    expect(w('review', { commits: 2, dirty: true, pushed: true })).toBe('uncommitted')
    expect(w('review', { commits: 1, dirty: false, pushed: false })).toBe('notPushed')
    expect(w('review', { commits: 1, dirty: false, pushed: true })).toBeNull()
    expect(w('review', { commits: 1, dirty: false, pushed: null })).toBeNull()
    expect(w('review', null)).toBeNull()
    expect(w('done', { commits: 0, dirty: true, pushed: null })).toBeNull()
  })
})
