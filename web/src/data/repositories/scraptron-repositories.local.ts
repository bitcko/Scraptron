// In-memory repositories with the same rules as the API, for tests and `VITE_DATA_MODE=local`.
import { AppError } from '@/domain/errors/app-error'
import { PLAN_PAGE } from '@/domain/models'
import type {
  ChatMarks,
  ChatOptions,
  ChatPicks,
  HistoryFilter,
  ChatFilters,
  HistoryPage,
  Skill,
  SkillInput,
  McpServer,
  McpServerInput,
  McpUses,
  Activity,
  ActivityFilter,
  Agent,
  AgentInput,
  Dashboard,
  Diff,
  NewSession,
  Session,
  SessionDetail,
  SpeechInfo,
  Transcript,
  Attachment,
  SessionFilter,
  Worker,
  WorkerInput,
  NewWorker,
  WorkerNetwork,
  RepoCheck,
  FolderListing,
  ManagerSettings,
  Note,
  NoteFilter,
  ManagerInfo,
  ManagerChange,
  Plan,
  PlanFilter,
  PlanDecision,
  ImportResult,
  BranchDone,
  AgentTool,
  Project,
  ProjectInput,
  Task,
  Reviewed,
  Issue,
  Retro,
  Sprint,
  Schedule,
  ScheduleInput,
  ProjectFiles,
  IssueFilter,
  IssueList,
  NewIssue,
  OpenedIssue,
  Imported,
  Moved,
  TaskMove,
  TaskFilter,
  TaskInput,
  Team,
  TeamInput,
} from '@/domain/models'
import { APP_PERMISSIONS, MAX_ATTACHMENT_BYTES, TOOL_INFO, WORKER_PERMISSIONS, type AgentPermissions, type AssistantKind, type PermissionChange, type Provider } from '@/domain/models'
import type { AgentRepository, DashboardRepository, ProjectRepository, SessionRepository, TaskRepository, TeamRepository, WorkerRepository, ManagerRepository, MemoryRepository } from '@/domain/repositories'
import { err, ok, type Result } from '@/domain/result'
import { checkLocalModel, isLocalRepo, mayHold } from '@/domain/services'

const LOCAL_MODEL = 'Pick the local model this agent runs on, by its name in Ollama or LM Studio (like qwen3:8b).'
const TOOL_NAMES: Record<Provider, string> = { claude: 'Claude Code', codex: 'Codex', gemini: 'Gemini CLI', antigravity: 'Antigravity CLI' }
const noLocal = (p: Provider) => `${TOOL_NAMES[p]} can't run on Ollama or LM Studio. Let it use its own account, or pick another tool.`

/** A stored task: what the list shows about its place is worked out, and older fixtures may leave the backlog fields out. */
type TaskExtras = 'kind' | 'parent_id' | 'acceptance' | 'points' | 'source' | 'source_ref' | 'position' | 'labels' | 'due_at' | 'sprint_id'
type TaskRow = Omit<Row<Task>, TaskExtras | 'parent_title' | 'children' | 'children_done'> & Partial<Pick<Task, TaskExtras>>
type Row<T> = Omit<T, 'team_ids' | 'agent_ids' | 'member_ids' | 'project_ids' | 'open_tasks' | 'done_tasks' | 'project_name' | 'assignee_name' | 'member_roles' | 'people_count'>

export class LocalDb {
  /** A new retrospective of a sprint, as the server makes it when the sprint closes. */
  static retro(sprintId: string): Retro {
    return { id: `retro-${sprintId}`, sprint_id: sprintId, status: 'waiting', session_id: null, summary: '', went_well: [], to_improve: [], actions: [], report: '', plan_id: null, next_sprint_id: null, error: '', created_at: new Date().toISOString(), finished_at: null }
  }
  projects: Row<Project>[] = []
  teams: Row<Team>[] = []
  agents: Row<Agent>[] = []
  tasks: TaskRow[] = []
  activity: Activity[] = []
  /** When agents' turns started (ISO times): the dashboard's chart of turns per day. Only the demo fills it. */
  turnLog: string[] = []
  teamMembers: [string, string][] = [] // [team, agent]
  /** MCP servers, with their secrets' values (never returned). */
  mcp: (McpServer & { secrets: Record<string, string> })[] = []
  skills: Skill[] = []
  /** The machine of yours with speech to text (none: the browser's speech service is used). */
  speechWorker: { id: string; name: string } | null = null
  /** `${teamId}:${agentId}` → what the agent does in that team. */
  teamRoles: Record<string, string> = {}
  projectTeams: [string, string][] = [] // [project, team]
  projectAgents: [string, string][] = [] // [project, agent]
  /** The manager's plans (none until a test adds them). */
  plans: Plan[] = []
  /** Changes to the company the manager asked for (none until a test adds them). */
  managerChanges: ManagerChange[] = []
  sprints: Sprint[] = []
  /** The Scrum Master's suggestions: sprint id → item id → agent id (applied when the sprint starts). */
  sprintAssignees: Record<string, Record<string, string>> = {}
  schedules: Schedule[] = []
  /** Projects' files on the in-memory worker: project id → path → text. */
  files: Record<string, Record<string, string>> = {}
  /** GitHub issues the in-memory worker "lists" (tests and the demo put them here). */
  issues: Omit<Issue, 'imported'>[] = []
  /** Agents that aren't team members (the Product Owner): kept out of the agent list. */
  assistants: string[] = []
  /** What agents may do, where it was changed or isn't a team agent's usual (agent id → permissions). */
  access: Record<string, Pick<AgentPermissions, 'kind' | 'app_access' | 'worker_access'>> = {}
  private seq = 1

  id = () => `00000000-0000-4000-8000-${String(this.seq++).padStart(12, '0')}`
  now = () => new Date(Date.now() + this.seq).toISOString()

  log(e: Partial<Activity> & { kind: string; message: string }) {
    const p = this.projects.find((x) => x.id === e.project_id)
    const a = this.agents.find((x) => x.id === e.agent_id)
    this.activity.unshift({
      id: this.activity.length + 1,
      project_id: e.project_id ?? null,
      project_name: p?.name ?? null,
      agent_id: e.agent_id ?? null,
      agent_name: a?.name ?? null,
      task_id: e.task_id ?? null,
      kind: e.kind,
      message: e.message,
      created_at: this.now(),
    })
  }

  project(r: Row<Project>): Project {
    const tasks = this.tasks.filter((t) => t.project_id === r.id)
    return {
      ...r,
      team_ids: this.projectTeams.filter(([p]) => p === r.id).map(([, t]) => t),
      agent_ids: this.projectAgents.filter(([p]) => p === r.id).map(([, a]) => a),
      open_tasks: tasks.filter((t) => t.status !== 'done' && t.status !== 'rejected').length,
      done_tasks: tasks.filter((t) => t.status === 'done').length,
    }
  }
  team(r: Row<Team>): Team {
    return {
      ...r,
      member_ids: this.teamMembers.filter(([t]) => t === r.id).map(([, a]) => a),
      project_ids: this.projectTeams.filter(([, t]) => t === r.id).map(([p]) => p),
      member_roles: Object.fromEntries(Object.entries(this.teamRoles).filter(([k, v]) => k.startsWith(`${r.id}:`) && v).map(([k, v]) => [k.slice(r.id.length + 1), v])),
      people_count: 0,
    }
  }
  agent(r: Row<Agent>): Agent {
    return {
      ...r,
      team_ids: this.teamMembers.filter(([, a]) => a === r.id).map(([t]) => t),
      project_ids: this.projectAgents.filter(([, a]) => a === r.id).map(([p]) => p),
      open_tasks: this.tasks.filter((t) => t.assignee_id === r.id && t.status !== 'done' && t.status !== 'rejected').length,
    }
  }
  task(r: TaskRow): Task {
    const kids = this.tasks.filter((c) => c.parent_id && c.parent_id === r.id)
    return {
      kind: 'task', parent_id: null, acceptance: [], points: null, source: '', source_ref: '', position: 0, labels: [], due_at: null, sprint_id: null,
      ...r,
      parent_title: this.tasks.find((p) => r.parent_id && p.id === r.parent_id)?.title ?? null,
      children: kids.length,
      children_done: kids.filter((c) => c.status === 'done' || c.status === 'rejected').length,
      project_name: this.projects.find((p) => p.id === r.project_id)?.name ?? '',
      assignee_name: ((a) => (a ? a.display_name || a.name : null))(this.agents.find((a) => a.id === r.assignee_id)),
    }
  }
}

const notFound = (what: string) => err(new AppError('not_found', what, `${what} not found.`, 404))
const conflict = () => err(new AppError('conflict', 'name', 'That name is already used.', 409))
const invalid = (msg: string) => err(new AppError('validation', msg, msg, 400))

export class LocalProjectRepository implements ProjectRepository {
  private readonly db: LocalDb
  constructor(db: LocalDb) {
    this.db = db
  }
  list = async (): Promise<Result<Project[]>> => ok(this.db.projects.map((p) => this.db.project(p)))
  get = async (id: string): Promise<Result<Project>> => {
    const p = this.db.projects.find((x) => x.id === id)
    return p ? ok(this.db.project(p)) : notFound('Project')
  }
  create = async (i: ProjectInput): Promise<Result<Project>> => {
    const name = i.name?.trim() ?? ''
    if (!name) return invalid('Name is required.')
    if (this.db.projects.some((p) => p.name === name)) return conflict()
    const now = this.db.now()
    const kind = i.workspace_kind ?? 'git'
    const bad = this.checkWorkspace(kind, i.folder ?? '', i.preferred_worker_id ?? null) ?? this.checkInFolder(!!i.worktrees_in_folder, kind, i.repo_url ?? '')
    if (bad) return bad
    const row = { id: this.db.id(), name, description: i.description ?? '', status: i.status ?? 'active', repo_url: i.repo_url ?? '', default_branch: i.default_branch ?? 'main', workspace_kind: kind, folder: kind === 'folder' ? (i.folder ?? '').trim().replace(/\/+$/, '') : '', reviewer_id: i.reviewer_id ?? null, wip_limits: i.wip_limits ?? {}, issue_writeback: i.issue_writeback ?? false, worktrees_in_folder: i.worktrees_in_folder ?? false, template: i.template ?? '', preferred_worker_id: i.preferred_worker_id ?? null, created_at: now, updated_at: now } as Row<Project>
    this.db.projects.unshift(row)
    this.db.log({ project_id: row.id, kind: 'project.created', message: `Project ${name} created` })
    return ok(this.db.project(row))
  }
  update = async (id: string, i: ProjectInput): Promise<Result<Project>> => {
    const p = this.db.projects.find((x) => x.id === id)
    if (!p) return notFound('Project')
    const kind = i.workspace_kind ?? p.workspace_kind
    const repo = i.repo_url ?? p.repo_url
    const inFolder = i.worktrees_in_folder ?? (p.worktrees_in_folder && kind === 'git' && !!repo.trim() && isLocalRepo(repo))
    const bad = this.checkWorkspace(kind, i.folder ?? p.folder, i.preferred_worker_id === undefined ? p.preferred_worker_id : i.preferred_worker_id) ?? this.checkInFolder(inFolder, kind, repo)
    if (bad) return bad
    Object.assign(p, Object.fromEntries(Object.entries(i).filter(([, v]) => v !== undefined)), { worktrees_in_folder: inFolder, updated_at: this.db.now() })
    if (kind !== 'folder') p.folder = ''
    return ok(this.db.project(p))
  }
  /** The server's rule: worktrees in the project folder need a repository that is a folder. */
  private checkInFolder = (on: boolean, kind: string, repo: string) =>
    on && (kind !== 'git' || !repo.trim() || !isLocalRepo(repo)) ? invalid('Worktrees in the project folder need a git repository that is a folder on your machine (like ~/code/app). Set the repository to a folder, or turn this off.') : null
  /** The server's rules for a project without git: it lives on one machine, and a folder needs its path. */
  private checkWorkspace = (kind: string, folder: string, worker: string | null) => {
    if (kind === 'git') return null
    if (!worker) return invalid("Pick the machine this project's folder is on (Runs on).")
    if (kind === 'folder' && !folder.trim()) return invalid('Pick the folder the agents work in.')
    return null
  }
  remove = async (id: string): Promise<Result<void>> => {
    if (!this.db.projects.some((p) => p.id === id)) return notFound('Project')
    this.db.projects = this.db.projects.filter((p) => p.id !== id)
    this.db.tasks = this.db.tasks.filter((t) => t.project_id !== id)
    return ok(undefined)
  }
  setTeam = async (id: string, teamId: string, on: boolean) => {
    this.db.projectTeams = this.db.projectTeams.filter(([p, t]) => !(p === id && t === teamId))
    if (on) this.db.projectTeams.push([id, teamId])
    return this.get(id)
  }
  setAgent = async (id: string, agentId: string, on: boolean) => {
    this.db.projectAgents = this.db.projectAgents.filter(([p, a]) => !(p === id && a === agentId))
    if (on) this.db.projectAgents.push([id, agentId])
    return this.get(id)
  }
  linkRepo = async (id: string, i: { worker_id: string; owner: string; name: string; private: boolean }) => {
    const p = this.db.projects.find((x) => x.id === id)
    if (!p) return notFound('Project')
    return ok({ url: `git@github.com:${i.owner}/${i.name}.git`, github: `${i.owner}/${i.name}` })
  }
  sprints = async (id: string): Promise<Result<Sprint[]>> =>
    ok(this.db.sprints.filter((s) => s.project_id === id && s.status !== 'rejected').map((s) => ({ ...s, items: s.status === 'proposed' ? s.task_ids.map((t) => this.item(t, s.id)).filter((x) => !!x) : this.db.tasks.filter((t) => t.sprint_id === s.id && t.kind !== 'subtask').map((t) => this.item(t.id)!) })))
  private agentOf = (id: string | null | undefined) => this.db.agents.find((a) => a.id === id)
  /** A sprint's item; `suggestedIn`: a proposed sprint whose suggestion shows when nobody has it yet. */
  private item = (id: string, suggestedIn?: string) => {
    const t = this.db.tasks.find((x) => x.id === id)
    const a = this.agentOf(t?.assignee_id) ?? (suggestedIn ? this.agentOf(this.db.sprintAssignees[suggestedIn]?.[id]) : undefined)
    return t ? { id: t.id, title: t.title, kind: t.kind ?? 'task', status: t.status, points: t.points ?? null, agent: a ? a.display_name || a.name : null, agent_role: a?.role ?? null } : undefined
  }
  decideSprint = async (sid: string, approve: boolean, taskIds?: string[]): Promise<Result<Sprint>> => {
    const s = this.db.sprints.find((x) => x.id === sid)
    if (!s) return notFound('Sprint')
    if (s.status !== 'proposed') return err(new AppError('conflict', 'sprint', 'This sprint was already decided.', 409))
    if (!approve) {
      s.status = 'rejected'
      return ok(s)
    }
    if (this.db.sprints.some((x) => x.project_id === s.project_id && x.status === 'active')) return err(new AppError('conflict', 'sprint', 'This project has a sprint running. Close it first, then start the next.', 409))
    const keep = taskIds ? s.task_ids.filter((t) => taskIds.includes(t)) : s.task_ids
    if (!keep.length) return invalid('Keep at least one item, or reject the sprint.')
    Object.assign(s, { status: 'active', task_ids: keep })
    for (const t of this.db.tasks) {
      if ((keep.includes(t.id) || (t.parent_id && keep.includes(t.parent_id))) && t.status !== 'done' && t.status !== 'rejected') {
        t.sprint_id = sid
        if (t.status === 'backlog') t.status = 'approved'
      }
      const suggested = this.db.sprintAssignees[sid]?.[t.id]
      if (keep.includes(t.id) && !t.assignee_id && suggested && this.db.agents.some((a) => a.id === suggested)) t.assignee_id = suggested
    }
    return ok((await this.sprints(s.project_id)).ok ? { ...s, items: keep.map((t) => this.item(t)!).filter(Boolean) } : s)
  }
  closeSprint = async (sid: string): Promise<Result<{ message: string }>> => {
    const s = this.db.sprints.find((x) => x.id === sid)
    if (!s) return notFound('Sprint')
    if (s.status !== 'active') return err(new AppError('conflict', 'sprint', 'Only a running sprint can be closed.', 409))
    const items = this.db.tasks.filter((t) => t.sprint_id === sid && t.kind !== 'subtask')
    const done = items.filter((t) => t.status === 'done').length
    for (const t of this.db.tasks) if (t.sprint_id === sid && t.status !== 'done' && t.status !== 'rejected') t.sprint_id = null
    s.status = 'done'
    s.retro = { ...LocalDb.retro(sid), status: 'running' }
    return ok({ message: `Sprint "${s.name}" closed: ${done} done, ${items.length - done} carried over. The Scrum Master is running its retrospective with the team.` })
  }
  startRetro = async (sid: string): Promise<Result<Retro>> => {
    const s = this.db.sprints.find((x) => x.id === sid)
    if (!s) return notFound('Sprint')
    if (s.status !== 'done') return err(new AppError('conflict', 'sprint', "A sprint's retrospective starts when the sprint is closed.", 409))
    if (s.retro?.status === 'done') return err(new AppError('conflict', 'sprint', 'This retrospective is already finished.', 409))
    s.retro = { ...(s.retro ?? LocalDb.retro(sid)), status: 'running', error: '' }
    return ok(s.retro)
  }
  schedules = async (id: string): Promise<Result<Schedule[]>> => ok(this.db.schedules.filter((s) => s.project_id === id))
  addSchedule = async (id: string, i: ScheduleInput): Promise<Result<Schedule>> => {
    if (!i.title.trim()) return invalid('Title is required.')
    if (i.kind === 'task' && !i.assignee_id) return invalid('Pick the agent who does it each time.')
    const s: Schedule = { id: this.db.id(), project_id: id, kind: i.kind, title: i.title.trim(), description: i.description ?? '', assignee_id: i.assignee_id ?? null, every: i.every, hour: i.hour, weekday: i.weekday ?? 0, enabled: true, next_run: this.db.now(), last_run: null }
    this.db.schedules.push(s)
    return ok(s)
  }
  setSchedule = async (sid: string, enabled: boolean): Promise<Result<void>> => {
    const s = this.db.schedules.find((x) => x.id === sid)
    if (!s) return notFound('Schedule')
    s.enabled = enabled
    return ok(undefined)
  }
  removeSchedule = async (sid: string): Promise<Result<void>> => {
    this.db.schedules = this.db.schedules.filter((x) => x.id !== sid)
    return ok(undefined)
  }
  /** Like the worker: the project's files kept in `db.files` (path → text). */
  files = async (id: string, path: string, read: boolean): Promise<Result<ProjectFiles>> => {
    const all = this.db.files[id] ?? {}
    const dir = path.replace(/^\/+|\/+$/g, '')
    if (dir.split('/').includes('..')) return invalid("That path isn't inside the project.")
    if (read) {
      const text = all[dir]
      if (text === undefined) return invalid(`${dir} doesn't exist.`)
      const bytes = new TextEncoder().encode(text)
      const ext = dir.split('.').pop() ?? ''
      const mime = ext === 'md' ? 'text/markdown' : ext === 'svg' ? 'image/svg+xml' : ext === 'png' ? 'image/png' : ext === 'pdf' ? 'application/pdf' : ['txt', 'json', 'csv'].includes(ext) ? 'text/plain' : 'application/octet-stream'
      return ok({ file: { path: dir, size: bytes.length, mime, data: btoa(String.fromCharCode(...bytes)) } })
    }
    const prefix = dir ? `${dir}/` : ''
    const seen = new Map<string, { name: string; dir: boolean; size: number }>()
    for (const [p, text] of Object.entries(all)) {
      if (!p.startsWith(prefix)) continue
      const [head, ...rest] = p.slice(prefix.length).split('/')
      if (head) seen.set(head, { name: head, dir: rest.length > 0, size: rest.length ? 0 : text.length })
    }
    const entries = [...seen.values()].sort((a, b) => Number(b.dir) - Number(a.dir) || a.name.localeCompare(b.name))
    return ok({ listing: { path: dir, entries, truncated: false } })
  }
  /** Like `gh issue list` on a worker: the project's GitHub issues (in `db.issues`), marked when imported. */
  issues = async (id: string, f: IssueFilter): Promise<Result<IssueList>> => {
    const p = this.db.projects.find((x) => x.id === id)
    if (!p) return notFound('Project')
    if (p.workspace_kind !== 'git' || !p.repo_url) return invalid('Only a project with a GitHub repository has issues to import.')
    const repo = 'acme/' + p.name.toLowerCase().replace(/\s+/g, '-')
    const taken = this.db.tasks.filter((t) => t.project_id === id && t.source === 'github').map((t) => t.source_ref)
    const list = this.db.issues
      .filter((x) => (f.state ?? 'open') === 'all' || x.state === (f.state ?? 'open'))
      .filter((x) => !f.label || x.labels.includes(f.label))
      .map((x) => ({ ...x, imported: taken.includes(`${repo}#${x.number}`) }))
    return ok({ repo, issues: list })
  }
  /** Like `gh issue create` on a worker of yours: the new issue joins `db.issues`, with the next number. */
  createIssue = async (id: string, i: NewIssue): Promise<Result<OpenedIssue>> => {
    const p = this.db.projects.find((x) => x.id === id)
    if (!p) return notFound('Project')
    if (p.workspace_kind !== 'git' || !p.repo_url) return invalid('Only a project with a GitHub repository has issues.')
    const title = i.title.trim()
    if (!title) return invalid('Give the issue a title.')
    if ([...title].length > 256 || [...title].some((c) => c.charCodeAt(0) < 32)) return invalid('The title is one line of 256 characters at most.')
    const labels = [...new Set(i.labels.map((l) => l.trim()).filter(Boolean))]
    if (labels.length > 10) return invalid('Keep it to 10 labels at most.')
    const repo = 'acme/' + p.name.toLowerCase().replace(/\s+/g, '-')
    const number = Math.max(0, ...this.db.issues.map((x) => x.number)) + 1
    const url = `https://github.com/${repo}/issues/${number}`
    this.db.issues.push({ number, title, body: i.body, labels, state: 'open', url, milestone: '', assignees: [] })
    this.db.log({ project_id: id, kind: 'issue.created', message: `Opened ${repo}#${number}: "${title}"` })
    return ok({ repo, number, url, message: `Opened ${repo}#${number} on GitHub.` })
  }
  importIssues = async (id: string, i: { repo: string; mode: 'as_is' | 'refine'; issues: Issue[] }): Promise<Result<Imported>> => {
    if (!i.issues.length) return invalid('Import 1 to 50 issues at a time.')
    if (i.mode === 'as_is') {
      let added = 0
      for (const x of i.issues) {
        const ref = `${i.repo}#${x.number}`
        if (this.db.tasks.some((t) => t.project_id === id && t.source_ref === ref)) continue
        const now = this.db.now()
        this.db.tasks.unshift({ id: this.db.id(), project_id: id, title: x.title, description: `${x.body}\n\nFrom GitHub: ${x.url}`, status: 'backlog', priority: 'normal', assignee_id: null, worker_id: null, worker_name: null, session_id: null, depends_on: [], waiting_for: [], chats: [], work: null, review_rounds: 0, review_verdict: '', review_note: '', review_by: '', labels: x.labels.map((l) => l.toLowerCase()), source: 'github', source_ref: ref, created_at: now, updated_at: now, completed_at: null })
        added++
      }
      const skipped = i.issues.length - added
      return ok({ added, skipped, message: skipped ? `${added} added to the backlog; ${skipped} were already there.` : `${added} added to the backlog.` })
    }
    // In memory there is no Product Owner to ask: one story per issue stands in for its proposal.
    const now = this.db.now()
    const p = this.db.projects.find((x) => x.id === id)
    this.db.plans.unshift({ id: this.db.id(), project_id: id, project_name: p?.name ?? '', pm_session_id: null, request: '', summary: `Stories from ${i.issues.length} issues`, status: 'pending', kind: 'stories', user_name: null, created_at: now,
      tasks: i.issues.map((x) => ({ id: this.db.id(), title: `As a user: ${x.title}`, description: x.body, status: 'proposed', assignee_id: null, assignee_name: null, session_id: null, session_status: null, depends_on: [], kind: 'story', parent_id: null, acceptance: [`${x.title} works`], points: 3, source_ref: `${i.repo}#${x.number}`, optional: false })) })
    return ok({ session_id: 'po-chat', message: `The Product Owner is turning ${i.issues.length} issues into stories. They'll wait for your approval on the project page.` })
  }
}

export class LocalTeamRepository implements TeamRepository {
  private readonly db: LocalDb
  constructor(db: LocalDb) {
    this.db = db
  }
  list = async (): Promise<Result<Team[]>> => ok(this.db.teams.map((t) => this.db.team(t)))
  create = async (i: TeamInput): Promise<Result<Team>> => {
    const name = i.name?.trim() ?? ''
    if (!name) return invalid('Name is required.')
    if (this.db.teams.some((t) => t.name === name)) return conflict()
    const now = this.db.now()
    const row = { id: this.db.id(), name, description: i.description ?? '', color: i.color ?? '#4f6bed', created_at: now, updated_at: now }
    this.db.teams.push(row)
    return ok(this.db.team(row))
  }
  update = async (id: string, i: TeamInput): Promise<Result<Team>> => {
    const t = this.db.teams.find((x) => x.id === id)
    if (!t) return notFound('Team')
    Object.assign(t, Object.fromEntries(Object.entries(i).filter(([, v]) => v !== undefined)))
    return ok(this.db.team(t))
  }
  remove = async (id: string): Promise<Result<void>> => {
    this.db.teams = this.db.teams.filter((t) => t.id !== id)
    this.db.teamMembers = this.db.teamMembers.filter(([t]) => t !== id)
    this.db.projectTeams = this.db.projectTeams.filter(([, t]) => t !== id)
    return ok(undefined)
  }
  setMember = async (id: string, agentId: string, on: boolean): Promise<Result<Team>> => {
    this.db.teamMembers = this.db.teamMembers.filter(([t, a]) => !(t === id && a === agentId))
    if (on) this.db.teamMembers.push([id, agentId])
    const t = this.db.teams.find((x) => x.id === id)
    return t ? ok(this.db.team(t)) : notFound('Team')
  }
  setMemberRole = async (id: string, agentId: string, role: string): Promise<Result<Team>> => {
    if (!this.db.teamMembers.some(([t, a]) => t === id && a === agentId)) this.db.teamMembers.push([id, agentId])
    this.db.teamRoles[`${id}:${agentId}`] = role.trim()
    const t = this.db.teams.find((x) => x.id === id)
    return t ? ok(this.db.team(t)) : notFound('Team')
  }
}

export class LocalAgentRepository implements AgentRepository {
  private readonly db: LocalDb
  constructor(db: LocalDb) {
    this.db = db
  }
  list = async (): Promise<Result<Agent[]>> => ok([...this.db.agents].filter((a) => !this.db.assistants.includes(a.id)).sort((a, b) => a.name.localeCompare(b.name)).map((a) => this.db.agent(a)))
  get = async (id: string): Promise<Result<Agent>> => {
    const a = this.db.agents.find((x) => x.id === id)
    return a ? ok(this.db.agent(a)) : notFound('Agent')
  }
  create = async (i: AgentInput): Promise<Result<Agent>> => {
    const name = i.name?.trim() ?? ''
    if (!name) return invalid('Name is required.')
    if (this.db.agents.some((a) => a.name === name)) return conflict()
    if (i.local && !TOOL_INFO[i.provider ?? 'claude'].localModels) return invalid(noLocal(i.provider ?? 'claude'))
    if (i.local && checkLocalModel(i.model ?? '')) return invalid(LOCAL_MODEL)
    const now = this.db.now()
    const row: Row<Agent> = {
      id: this.db.id(), name, display_name: i.display_name ?? '', avatar: i.avatar ?? '', color: i.color ?? '#6366f1', role: i.role ?? '', description: i.description ?? '',
      instructions: i.instructions ?? '', provider: i.provider ?? 'claude', model: i.model ?? '', default_model: '', permission_mode: i.permission_mode ?? 'acceptEdits', git_access: i.git_access ?? false,
      local: i.local ?? '', source: 'app', created_at: now, updated_at: now,
    }
    this.db.agents.push(row)
    for (const t of i.team_ids ?? []) this.db.teamMembers.push([t, row.id])
    this.db.log({ agent_id: row.id, kind: 'agent.created', message: `Agent ${name} hired` })
    return ok(this.db.agent(row))
  }
  update = async (id: string, i: AgentInput): Promise<Result<Agent>> => {
    const a = this.db.agents.find((x) => x.id === id)
    if (!a) return notFound('Agent')
    const { team_ids, ...rest } = i
    if ((i.local ?? a.local) && !TOOL_INFO[i.provider ?? a.provider].localModels) return invalid(noLocal(i.provider ?? a.provider))
    if ((i.local ?? a.local) && checkLocalModel(i.model ?? a.model)) return invalid(LOCAL_MODEL)
    Object.assign(a, Object.fromEntries(Object.entries(rest).filter(([, v]) => v !== undefined)))
    if (team_ids) {
      this.db.teamMembers = this.db.teamMembers.filter(([, x]) => x !== id)
      for (const t of team_ids) this.db.teamMembers.push([t, id])
    }
    return ok(this.db.agent(a))
  }
  remove = async (id: string): Promise<Result<void>> => {
    this.db.agents = this.db.agents.filter((a) => a.id !== id)
    this.db.teamMembers = this.db.teamMembers.filter(([, a]) => a !== id)
    this.db.projectAgents = this.db.projectAgents.filter(([, a]) => a !== id)
    for (const t of this.db.tasks) if (t.assignee_id === id) t.assignee_id = null
    return ok(undefined)
  }
  private permissionsOf = (a: Row<Agent>): AgentPermissions => ({
    ...(this.db.access[a.id] ?? { kind: 'agent', app_access: [], worker_access: ['browser', 'phones'] }),
    id: a.id, name: a.name, display_name: a.display_name, avatar: a.avatar, color: a.color, role: a.role, permission_mode: a.permission_mode, git_access: a.git_access,
  })
  permissions = async (): Promise<Result<AgentPermissions[]>> => {
    const own = this.db.agents.map(this.permissionsOf)
    return ok([...own.filter((a) => a.kind !== 'agent'), ...own.filter((a) => a.kind === 'agent')])
  }
  setPermissions = async (id: string, c: PermissionChange): Promise<Result<AgentPermissions>> => {
    const a = this.db.agents.find((x) => x.id === id)
    if (!a) return notFound('Agent')
    const now = this.permissionsOf(a)
    if (c.on?.includes('company') && now.kind !== 'manager') return invalid('Only the CEO Manager changes projects, teams and agents.')
    const next = (all: readonly string[], had: string[]) => all.filter((w) => !c.off?.some((x) => x === w) && (had.includes(w) || c.on?.some((x) => x === w)))
    this.db.access[id] = { kind: now.kind, app_access: next(APP_PERMISSIONS, now.app_access), worker_access: next(WORKER_PERMISSIONS, now.worker_access) }
    if (c.on?.includes('git')) a.git_access = true
    if (c.off?.includes('git')) a.git_access = false
    if (c.mode) a.permission_mode = c.mode
    return ok(this.permissionsOf(a))
  }
  /** In memory there are no files: Claude Code's folder is empty, and Codex's brings in one agent once, so screens can be tried. */
  importAgents = async (workerId: string, tool: AgentTool): Promise<Result<ImportResult>> => {
    if (!workerId) return notFound('Worker')
    if (tool === 'claude') return ok({ folder: '~/.claude/agents', added: [], updated: [], skipped: [] })
    if (this.db.agents.some((a) => a.name === 'codex-reviewer')) return ok({ folder: '~/.codex/agents', added: [], updated: ['codex-reviewer'], skipped: [] })
    const r = await this.create({ name: 'codex-reviewer', role: 'Reviews diffs', provider: 'codex' })
    if (!r.ok) return r
    this.db.agents.find((a) => a.id === r.value.id)!.source = 'codex-agents'
    return ok({ folder: '~/.codex/agents', added: ['codex-reviewer'], updated: [], skipped: [] })
  }
  mcpServers = async (): Promise<Result<McpServer[]>> => ok(this.db.mcp.map(({ secrets: _s, ...m }) => m).sort((a, b) => a.name.localeCompare(b.name)))
  saveMcpServer = async (id: string | null, i: McpServerInput): Promise<Result<McpServer>> => {
    const old = id ? this.db.mcp.find((m) => m.id === id) : undefined
    if (id && !old) return notFound('MCP server')
    const name = (i.name ?? old?.name ?? '').trim()
    if (!/^[a-z0-9][a-z0-9-]{0,39}$/.test(name)) return invalid('Name the server with lowercase letters, digits and dashes (like github or browser), 40 at most.')
    if (name === 'scraptron') return invalid("scraptron is Scraptron's own server. Pick another name.")
    if (this.db.mcp.some((m) => m.name === name && m.id !== id)) return conflict()
    const transport = i.transport ?? old?.transport ?? 'stdio'
    const command = (i.command ?? old?.command ?? '').trim()
    const url = (i.url ?? old?.url ?? '').trim()
    if (transport === 'stdio' && (!command || command.startsWith('-'))) return invalid('Say which program starts the server (like npx or /usr/local/bin/my-server).')
    if (transport === 'http' && !/^(https:\/\/|http:\/\/(localhost|127\.0\.0\.1)([:/]|$))/.test(url)) return invalid("A remote server's address starts with https:// (or http://localhost for one on the same machine).")
    const secrets = { ...(old?.secrets ?? {}) }
    for (const [k, v] of Object.entries(i.secrets ?? {})) {
      if (v === null) delete secrets[k]
      else secrets[k] = v
    }
    const row = {
      id: old?.id ?? this.db.id(), name, transport, command: transport === 'stdio' ? command : '', args: transport === 'stdio' ? (i.args ?? old?.args ?? []) : [], url: transport === 'http' ? url : '',
      notes: i.notes ?? old?.notes ?? '', secret_names: Object.keys(secrets).sort(), secrets,
      agent_ids: old?.agent_ids ?? [], team_ids: old?.team_ids ?? [], project_ids: old?.project_ids ?? [],
    }
    this.db.mcp = [...this.db.mcp.filter((m) => m.id !== row.id), row]
    const { secrets: _s, ...out } = row
    return ok(out)
  }
  deleteMcpServer = async (id: string): Promise<Result<void>> => {
    if (!this.db.mcp.some((m) => m.id === id)) return notFound('MCP server')
    this.db.mcp = this.db.mcp.filter((m) => m.id !== id)
    return ok(undefined)
  }
  setMcpUses = async (id: string, u: McpUses): Promise<Result<McpServer>> => {
    const m = this.db.mcp.find((x) => x.id === id)
    if (!m) return notFound('MCP server')
    Object.assign(m, { agent_ids: [...u.agent_ids], team_ids: [...u.team_ids], project_ids: [...u.project_ids] })
    const { secrets: _s, ...out } = m
    return ok(out)
  }
  skills = async (): Promise<Result<Skill[]>> => ok([...this.db.skills].sort((a, b) => a.name.localeCompare(b.name)))
  saveSkill = async (id: string | null, i: SkillInput): Promise<Result<Skill>> => {
    const old = id ? this.db.skills.find((k) => k.id === id) : undefined
    if (id && !old) return notFound('Skill')
    let { name, description, body } = { name: i.name ?? old?.name ?? '', description: i.description ?? old?.description ?? '', body: i.body ?? old?.body ?? '' }
    if (i.skill_md !== undefined) {
      const m = /^---\n([\s\S]*?)\n---\n?([\s\S]*)$/.exec(i.skill_md.replace(/\r\n/g, '\n'))
      const field = (k: string) => m?.[1]!.split('\n').find((l) => l.startsWith(`${k}:`))?.slice(k.length + 1).trim().replace(/^["']|["']$/g, '')
      if (!m || !field('name') || !field('description')) return invalid('A SKILL.md starts with front matter: ---, then name: and description:, then ---.')
      ;({ name, description, body } = { name: field('name')!, description: field('description')!, body: m[2]!.trim() })
    }
    name = name.trim()
    if (!/^[a-z0-9][a-z0-9-]{0,63}$/.test(name)) return invalid('Name the skill with lowercase letters, digits and dashes (like release-steps), 64 at most.')
    if (!description.trim()) return invalid('Say when an agent should use the skill: its description is how the agent decides.')
    if (this.db.skills.some((k) => k.name === name && k.id !== id)) return conflict()
    const row: Skill = { id: old?.id ?? this.db.id(), name, description: description.trim(), body: body.trim(), files: i.files ?? old?.files ?? {}, version: (old?.version ?? 0) + 1, agent_ids: old?.agent_ids ?? [], team_ids: old?.team_ids ?? [], project_ids: old?.project_ids ?? [] }
    this.db.skills = [...this.db.skills.filter((k) => k.id !== row.id), row]
    return ok(row)
  }
  deleteSkill = async (id: string): Promise<Result<void>> => {
    if (!this.db.skills.some((k) => k.id === id)) return notFound('Skill')
    this.db.skills = this.db.skills.filter((k) => k.id !== id)
    return ok(undefined)
  }
  setSkillUses = async (id: string, u: McpUses): Promise<Result<Skill>> => {
    const k = this.db.skills.find((x) => x.id === id)
    if (!k) return notFound('Skill')
    Object.assign(k, { agent_ids: [...u.agent_ids], team_ids: [...u.team_ids], project_ids: [...u.project_ids] })
    return ok(k)
  }

}

export class LocalTaskRepository implements TaskRepository {
  private readonly db: LocalDb
  constructor(db: LocalDb) {
    this.db = db
  }
  list = async (f: TaskFilter = {}): Promise<Result<Task[]>> =>
    ok(
      this.db.tasks
        .filter((t) => (!f.project_id || t.project_id === f.project_id) && (!f.assignee_id || t.assignee_id === f.assignee_id) && (!f.status || t.status === f.status))
        .map((t) => this.db.task(t)),
    )
  create = async (i: TaskInput): Promise<Result<Task>> => {
    if (!i.project_id) return invalid('Pick a project.')
    if (!i.title?.trim()) return invalid('Title is required.')
    const kind = i.kind ?? 'task'
    const placed = this.checkPlace(i.project_id, undefined, kind, i.parent_id ?? null)
    if (placed) return placed
    const now = this.db.now()
    const status = i.status ?? 'approved'
    const row: TaskRow = {
      kind, parent_id: i.parent_id ?? null, acceptance: (i.acceptance ?? []).map((a) => a.trim()).filter(Boolean), points: i.points ?? null,
      labels: [...new Set((i.labels ?? []).map((l) => l.trim().toLowerCase()).filter(Boolean))], due_at: i.due_at ?? null,
      // A new card goes on top of its column.
      position: Math.min(0, ...this.db.tasks.filter((x) => x.project_id === i.project_id && x.status === (i.status ?? 'approved')).map((x) => x.position ?? 0)) - 1000,
      id: this.db.id(), project_id: i.project_id, title: i.title.trim(), description: i.description ?? '', status, priority: i.priority ?? 'normal',
      assignee_id: i.assignee_id ?? null, worker_id: i.worker_id ?? null, worker_name: null, session_id: null, depends_on: [], waiting_for: [], chats: [], work: null, review_rounds: 0, review_verdict: '' as const, review_note: '', review_by: '', created_at: now, updated_at: now, completed_at: status === 'done' ? now : null,
    }
    this.db.tasks.unshift(row)
    this.rollup(row.parent_id ?? null)
    this.db.log({ project_id: row.project_id, agent_id: row.assignee_id ?? undefined, task_id: row.id, kind: 'task.created', message: `Task created: ${row.title}` })
    return ok(this.db.task(row))
  }
  update = async (id: string, i: TaskInput): Promise<Result<Task>> => {
    const t = this.db.tasks.find((x) => x.id === id)
    if (!t) return notFound('Task')
    if (i.kind !== undefined || i.parent_id !== undefined) {
      const placed = this.checkPlace(t.project_id, id, i.kind ?? t.kind ?? 'task', i.parent_id === undefined ? (t.parent_id ?? null) : i.parent_id)
      if (placed) return placed
    }
    const oldParent = t.parent_id ?? null
    if (i.status && i.status !== t.status) {
      t.completed_at = i.status === 'done' ? this.db.now() : null
      this.db.log({ project_id: t.project_id, task_id: id, kind: 'task.status', message: `${t.title} → ${i.status}` })
    }
    Object.assign(t, Object.fromEntries(Object.entries(i).filter(([k, v]) => v !== undefined && k !== 'project_id')), { updated_at: this.db.now() })
    this.rollup(t.parent_id ?? null)
    if (oldParent !== (t.parent_id ?? null)) this.rollup(oldParent)
    return ok(this.db.task(t))
  }
  /** The server's rules: an epic holds stories and tasks, a story or task holds subtasks, same project. */
  private checkPlace = (project: string, me: string | undefined, kind: string, parent: string | null) => {
    if (!parent) return kind === 'subtask' ? invalid('A subtask belongs to a story or a task: pick which.') : null
    const p = this.db.tasks.find((x) => x.id === parent)
    if (!p || p.id === me) return invalid("That epic or story doesn't exist.")
    if (p.project_id !== project) return invalid('It can only belong to an epic or story of the same project.')
    if (!mayHold(p.kind ?? 'task', kind)) return invalid(`A ${p.kind ?? 'task'} can't hold a ${kind}. Epics hold stories and tasks; stories and tasks hold subtasks.`)
    return null
  }
  /** A story (and its epic) is done once everything under it is finished with something done, open again when not. */
  private rollup = (parent: string | null) => {
    let cur = parent
    while (cur) {
      const p = this.db.tasks.find((x) => x.id === cur)
      if (!p) return
      const kids = this.db.tasks.filter((x) => x.parent_id === p.id)
      const all = kids.length > 0 && kids.every((x) => x.status === 'done' || x.status === 'rejected')
      if (all && kids.some((x) => x.status === 'done')) {
        if (p.status !== 'done') Object.assign(p, { status: 'done', completed_at: this.db.now() })
      } else if (kids.length > 0 && p.status === 'done') {
        Object.assign(p, { status: 'approved', completed_at: null })
      }
      cur = p.parent_id ?? null
    }
  }
  remove = async (id: string): Promise<Result<void>> => {
    this.db.tasks = this.db.tasks.filter((t) => t.id !== id)
    return ok(undefined)
  }
  start = async (id: string): Promise<Result<Task>> => {
    const t = this.db.tasks.find((x) => x.id === id)
    if (!t) return notFound('Task')
    if (!t.assignee_id) return invalid('Assign an agent first.')
    t.status = 'running'
    return ok(this.db.task(t))
  }
  /** The server's board rules, in short: order, what a column means, limits. */
  move = async (id: string, m: TaskMove): Promise<Result<Moved>> => {
    const t = this.db.tasks.find((x) => x.id === id)
    if (!t) return notFound('Task')
    const col = this.db.tasks.filter((x) => x.project_id === t.project_id && x.status === m.status && x.id !== id)
    const pos = (n?: string) => col.find((x) => x.id === n)?.position ?? 0
    const position = m.before && m.after ? (pos(m.before) + pos(m.after)) / 2 : m.before ? pos(m.before) + 1000 : m.after ? pos(m.after) - 1000 : Math.min(0, ...col.map((x) => x.position ?? 0)) - 1000
    let message = ''
    if (m.status !== t.status) {
      if (t.status === 'running') return err(new AppError('conflict', 'move', 'Its agent is working on it. Stop its chat first, then move it.', 409))
      const limit = this.db.projects.find((p) => p.id === t.project_id)?.wip_limits?.[m.status]
      if (limit !== undefined && col.length >= limit) return err(new AppError('conflict', 'move', `${m.status === 'approved' ? 'To do' : m.status[0]!.toUpperCase() + m.status.slice(1)} is full (${col.length} of ${limit}). Finish or move a card out first.`, 409))
      if (t.status === 'review' && m.status === 'running') {
        const r = await this.requestChanges(id, m.comment ?? '')
        if (!r.ok) return r
        message = r.value.message
      } else if (t.status === 'review' && m.status === 'done') {
        const r = await this.accept(id, false)
        if (!r.ok) return r
        message = r.value.message
      } else {
        if ((m.status === 'running' || m.status === 'queued') && !t.assignee_id) return invalid('Assign an agent first.')
        Object.assign(t, { status: m.status, completed_at: m.status === 'done' ? this.db.now() : null, updated_at: this.db.now() })
        if (m.status === 'running') message = 'Started.'
      }
      this.rollup(t.parent_id ?? null)
    }
    t.position = position
    return ok({ message, task: this.db.task(t) })
  }
  accept = async (id: string, merge: boolean): Promise<Result<Reviewed>> => {
    const t = this.db.tasks.find((x) => x.id === id)
    if (!t) return notFound('Task')
    if (t.status !== 'review') return err(new AppError('conflict', 'review', 'Only a task in review can be accepted.', 409))
    this.rollup(t.parent_id ?? null)
    t.status = 'done'
    t.completed_at = this.db.now()
    this.db.log({ project_id: t.project_id, task_id: id, kind: 'task.accepted', message: `Accepted "${t.title}"` })
    return ok({ message: `${merge ? 'Merged into main. ' : ''}"${t.title}" is done.`, task: this.db.task(t) })
  }
  requestChanges = async (id: string, comment: string): Promise<Result<Reviewed>> => {
    const t = this.db.tasks.find((x) => x.id === id)
    if (!t) return notFound('Task')
    if (t.status !== 'review') return err(new AppError('conflict', 'review', 'Only a task in review can be sent back.', 409))
    if (!comment.trim()) return invalid('Say what to change.')
    Object.assign(t, { status: 'running', review_verdict: 'changes', review_note: comment.trim(), review_by: 'You', updated_at: this.db.now() })
    return ok({ message: 'Sent back to its chat with your comment.', task: this.db.task(t) })
  }
  reviewAgain = async (id: string): Promise<Result<Task>> => {
    const t = this.db.tasks.find((x) => x.id === id)
    if (!t) return notFound('Task')
    if (t.status !== 'review') return err(new AppError('conflict', 'review', "The task isn't waiting for review any more.", 409))
    Object.assign(t, { review_verdict: '', review_note: '', review_by: '', updated_at: this.db.now() })
    return ok(this.db.task(t))
  }
}

export class LocalDashboardRepository implements DashboardRepository {
  private readonly db: LocalDb
  private readonly workers?: LocalWorkerRepository
  private readonly sessions?: LocalSessionRepository
  constructor(db: LocalDb, workers?: LocalWorkerRepository, sessions?: LocalSessionRepository) {
    this.db = db
    this.workers = workers
    this.sessions = sessions
  }
  get = async (): Promise<Result<Dashboard>> => {
    const tasks = this.db.tasks.map((t) => this.db.task(t))
    const by = (...s: string[]) => tasks.filter((t) => s.includes(t.status))
    const online = (this.workers?.workers ?? []).filter((w) => w.online)
    return ok({
      counts: {
        projects: this.db.projects.length,
        active_projects: this.db.projects.filter((p) => p.status === 'active').length,
        teams: this.db.teams.length,
        agents: this.db.agents.length,
        tasks_pending: by('proposed', 'approved', 'queued').length,
        tasks_running: by('running').length,
        tasks_review: by('review').length,
        tasks_done: by('done').length,
      },
      daily: Array.from({ length: 14 }, (_, i) => {
        const date = new Date(Date.now() - (13 - i) * 86_400_000).toISOString().slice(0, 10)
        return {
          date,
          turns: this.db.turnLog.filter((at) => at.slice(0, 10) === date).length,
          done: tasks.filter((t) => t.status === 'done' && t.completed_at?.slice(0, 10) === date).length,
        }
      }),
      setup: {
        worker: online.length > 0,
        agent_tool: online.some((w) => !!(w.tools.claude || w.tools.codex)),
        agents: this.db.agents.some((a) => !this.db.assistants.includes(a.id)),
        projects: this.db.projects.length > 0,
        chats: (this.sessions?.sessions.length ?? 0) > 0,
      },
      active_sessions: (this.sessions?.sessions ?? []).filter((s) => s.status === 'running' || s.status === 'starting'),
      pending: by('proposed', 'approved', 'queued').slice(0, 8),
      in_progress: by('running', 'review').slice(0, 8),
      completed: by('done').slice(0, 8),
      activity: this.db.activity.slice(0, 20),
    })
  }
  activity = async (f: ActivityFilter = {}): Promise<Result<Activity[]>> =>
    ok(this.db.activity.filter((a) => (!f.project_id || a.project_id === f.project_id) && (!f.agent_id || a.agent_id === f.agent_id)).slice(0, f.limit ?? 50))
}

/** Sessions in memory: a "reply" is added right away so screens can be tested without a worker. */
export class LocalSessionRepository implements SessionRepository {
  private readonly db: LocalDb
  sessions: SessionDetail[] = []
  constructor(db: LocalDb) {
    this.db = db
  }
  list = async (f: SessionFilter = {}): Promise<Result<Session[]>> =>
    ok(this.sessions.filter((s) => (!f.agent_id || s.agent_id === f.agent_id) && (!f.project_id || s.project_id === f.project_id) && (!f.active || s.status === 'running' || s.status === 'starting')))
  get = async (id: string): Promise<Result<SessionDetail>> => {
    const s = this.sessions.find((x) => x.id === id)
    return s ? ok({ ...s, ...this.marksOf(id) }) : notFound('Session')
  }
  /** Your pins and archive, by chat. */
  marks = new Map<string, ChatMarks>()
  private marksOf = (id: string): ChatMarks => this.marks.get(id) ?? { pinned: false, archived: false }
  /** The machines `options` knows; the container hands it the workers' repository. */
  machines: { list(): Promise<Result<Worker[]>> } | null = null
  history = async (f: HistoryFilter = {}): Promise<Result<HistoryPage>> => {
    const origins = f.origin?.split(',')
    const statuses = f.status?.split(',')
    const nameOf = (s: Session) => this.db.agents.find((a) => a.id === s.agent_id)?.display_name ?? ''
    const q = (f.q ?? '').trim().toLowerCase()
    const all = this.sessions
      .map((s) => ({ ...s, ...this.marksOf(s.id) }))
      .filter((s) =>
        (!f.mine || !s.user_id || s.user_id === 'me') && (!origins || origins.includes(s.origin ?? 'person')) && (!f.agent_id || s.agent_id === f.agent_id) &&
        (!f.project_id || s.project_id === f.project_id) && (!f.worker_id || s.worker_id === f.worker_id) && (!f.user_id || s.user_id === f.user_id) && (!statuses || statuses.includes(s.status)) &&
        s.archived === !!f.archived && (!f.pinned || s.pinned) && (!q || [s.title, s.agent_name, nameOf(s), s.project_name].some((x) => x.toLowerCase().includes(q))))
      .sort((a, b) => b.updated_at.localeCompare(a.updated_at))
    const from = f.before ? all.findIndex((s) => s.id === f.before) + 1 : 0
    const limit = f.limit ?? 60
    const items = all.slice(from, from + limit)
    return ok({ items, next: all.length > from + limit ? items[items.length - 1]!.id : null })
  }
  filters = async (projectId: string): Promise<Result<ChatFilters>> => {
    const here = this.sessions.filter((s) => s.project_id === projectId)
    const named = (of: (s: Session) => [string | null | undefined, string | null | undefined]) =>
      [...new Map(here.map(of).filter((x): x is [string, string] => !!x[0] && !!x[1]))].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name))
    return ok({
      agents: named((s) => [s.agent_id, this.db.agents.find((a) => a.id === s.agent_id)?.display_name || s.agent_name]),
      people: named((s) => [s.user_id, s.user_name]),
      workers: named((s) => [s.worker_id, s.worker_name]),
    })
  }
  options = async (agentId: string, projectId?: string, model?: string): Promise<Result<ChatOptions>> => {
    const agent = this.db.agents.find((a) => a.id === agentId)
    if (!agent) return notFound('Agent')
    if (!projectId && !this.db.assistants.includes(agentId)) return invalid('Pick a project.')
    if (model && /\s|^-/.test(model)) return invalid("A model name has no spaces and doesn't start with -.")
    const listed = await this.machines?.list()
    const workers = (listed?.ok ? listed.value : []).map((w) => {
      const why = !w.online ? `${w.name} is offline.` : !w.tools[agent.provider] ? `${TOOL_NAMES[agent.provider]} isn't installed on ${w.name}.` : ''
      const models = w.tools.models?.[agent.provider] ?? [...TOOL_INFO[agent.provider].models]
      return { id: w.id, name: w.name, online: w.online, ok: !why, why, tool: agent.provider, models }
    })
    const can = workers.some((w) => w.ok)
    const at = this.db.projects.find((p) => p.id === projectId && p.workspace_kind === 'folder')?.preferred_worker_id
    const fixed = workers.find((w) => w.id === at)
    return ok({ default_model: agent.model || agent.default_model, local: agent.local, any: { ok: can, why: can ? '' : 'No worker is online. Start one on the Workers page.' }, fixed: fixed ? { worker_id: fixed.id, worker_name: fixed.name, why: 'The project\'s folder is on this machine.' } : null, workers })
  }
  update = async (id: string, b: { title?: string; model?: string | null }): Promise<Result<Session>> => {
    const s = this.sessions.find((x) => x.id === id)
    if (!s) return notFound('Session')
    if (b.title !== undefined && !b.title.trim()) return invalid('Give the chat a name.')
    if (b.model !== undefined && s.model_lock) return err(new AppError('conflict', 'model', s.model_lock, 409))
    if (b.title !== undefined) s.title = b.title.trim()
    if (b.model !== undefined) s.model = b.model
    return ok({ ...s })
  }
  mark = async (id: string, b: Partial<ChatMarks>): Promise<Result<ChatMarks>> => {
    if (!this.sessions.some((x) => x.id === id)) return notFound('Session')
    const next = { ...this.marksOf(id), ...b }
    this.marks.set(id, next)
    return ok(next)
  }
  /** The machine and model a new chat was started with, or why it can't start there (as the server refuses it). */
  private placed = async (agentId: string, projectId: string | undefined, picks: ChatPicks): Promise<Result<Pick<Session, 'worker_id' | 'worker_name' | 'model'>>> => {
    const none = { worker_id: null, worker_name: null, model: picks.model ?? null }
    if (!picks.worker_id) return ok(none)
    const o = await this.options(agentId, projectId, picks.model)
    if (!o.ok) return o
    const w = o.value.workers.find((x) => x.id === picks.worker_id)
    if (!w) return notFound('Worker')
    return w.ok ? ok({ ...none, worker_id: w.id, worker_name: w.name }) : err(new AppError('conflict', 'worker', w.why, 409))
  }
  /** Files kept for a message: yours until sent, then the chat's. */
  files: { attachment: Attachment; blob: Blob; session: string | null; sent: boolean }[] = []
  upload = async (file: File, sessionId?: string): Promise<Result<Attachment>> => {
    if (sessionId && !this.sessions.some((x) => x.id === sessionId)) return notFound('Session')
    if (!file.size) return invalid('That file is empty.')
    if (file.size > MAX_ATTACHMENT_BYTES) return invalid("That file is over 20 MB. Send a smaller one, or put it in the project's folder.")
    if (this.files.filter((f) => !f.session).length >= 20) return err(new AppError('conflict', 'upload', '20 files are waiting to be sent. Send them, or remove some.', 409))
    const name = file.name.split(/[\\/]/).pop()!.replace(/^[.\- ]+/, '') || 'file'
    const attachment: Attachment = { id: this.db.id(), name, size: file.size, mime: /\.png$/i.test(name) ? 'image/png' : /\.jpe?g$/i.test(name) ? 'image/jpeg' : /\.md$/i.test(name) ? 'text/markdown' : /\.txt$/i.test(name) ? 'text/plain' : /\.pdf$/i.test(name) ? 'application/pdf' : 'application/octet-stream' }
    this.files.push({ attachment, blob: file, session: null, sent: false })
    return ok(attachment)
  }
  removeUpload = async (id: string): Promise<Result<void>> => {
    const i = this.files.findIndex((f) => f.attachment.id === id && !f.session)
    if (i < 0) return notFound('File')
    this.files.splice(i, 1)
    return ok(undefined)
  }
  fileUrl = (id: string) => {
    const f = this.files.find((x) => x.attachment.id === id)
    return f && typeof URL.createObjectURL === 'function' ? URL.createObjectURL(f.blob) : `/api/uploads/${id}`
  }
  /** Your files not sent yet, now the chat's; refused like the server when one isn't. */
  private take = (ids: readonly string[] = [], session: string): Result<Attachment[]> => {
    const found = ids.map((id) => this.files.find((f) => f.attachment.id === id && !f.session))
    if (found.some((f) => !f)) return invalid('One of the attached files was sent already or is gone. Attach it again.')
    if (found.length > 10) return invalid('A message can carry 10 files at most.')
    for (const f of found) f!.session = session
    return ok(found.map((f) => f!.attachment))
  }
  start = async (b: NewSession): Promise<Result<Session>> => {
    const agent = this.db.agents.find((a) => a.id === b.agent_id)
    const project = this.db.projects.find((p) => p.id === b.project_id)
    if (!agent || !project) return notFound('Agent')
    if (project.workspace_kind === 'git' && !project.repo_url) return invalid(`Set the repository of ${project.name} first (Projects → Edit).`)
    const now = this.db.now()
    const s: SessionDetail = {
      id: this.db.id(), agent_id: agent.id, agent_name: agent.name, project_id: project.id, project_name: project.name, task_id: null, worker_id: null, worker_name: null,
      provider: agent.provider, title: b.prompt.slice(0, 80), status: 'idle', ...(project.workspace_kind === 'git' ? { branch: `scraptron/${agent.name}/1`, worktree: '/tmp/wt', base_commit: '' } : { branch: '', worktree: project.folder || `~/.scraptron/workspaces/${project.name}/files`, base_commit: 'a1b2c3d' }), cost_usd: 0, error: '', merged_at: null, pr_url: '', asleep: false,
      created_at: now, updated_at: now, live: '', queued: [], apps: [],
      messages: [{ id: 1, role: 'user', text: b.prompt || 'Here are some files.', created_at: now }, { id: 2, role: 'assistant', text: `Hi, I am ${agent.display_name || agent.name}.`, created_at: now }],
    }
    const at = await this.placed(agent.id, project.id, b)
    if (!at.ok) return at
    Object.assign(s, at.value)
    const taken = this.take(b.uploads, s.id)
    if (!taken.ok) return taken
    if (taken.value.length) s.messages[0] = { ...s.messages[0]!, data: { attachments: taken.value } }
    this.sessions.unshift(s)
    return ok(s)
  }
  /** A CEO Manager conversation (no project), with the files the person attached, like `/manager/chat`. */
  startManager = async (agentId: string, prompt: string, uploads: readonly string[] = [], picks: ChatPicks = {}): Promise<Result<Session>> => {
    const at = await this.placed(agentId, undefined, picks)
    if (!at.ok) return at
    const now = this.db.now()
    const s: SessionDetail = {
      id: this.db.id(), agent_id: agentId, agent_name: 'ceo-manager', project_id: null, project_name: '', task_id: null, worker_id: null, worker_name: null,
      provider: 'claude', title: (prompt || 'Here are some files.').slice(0, 80), status: 'idle', branch: '', worktree: '', base_commit: '', cost_usd: 0, error: '', merged_at: null, pr_url: '', asleep: false,
      created_at: now, updated_at: now, live: '', queued: [], apps: [],
      messages: [{ id: 1, role: 'user', text: prompt || 'Here are some files.', created_at: now }, { id: 2, role: 'assistant', text: 'Hi, I am your CEO Manager.', created_at: now }],
    }
    Object.assign(s, at.value)
    const taken = this.take([...uploads], s.id)
    if (!taken.ok) return taken
    if (taken.value.length) s.messages[0] = { ...s.messages[0]!, data: { attachments: taken.value } }
    this.sessions.unshift(s)
    return ok(s)
  }
  send = async (id: string, prompt: string, uploads?: string[]): Promise<Result<Session>> => {
    const s = this.sessions.find((x) => x.id === id)
    if (!s) return notFound('Session')
    const taken = this.take(uploads, id)
    if (!taken.ok) return taken
    const text = prompt.trim() || (taken.value.length ? 'Here are some files.' : prompt)
    // Like the server: while the agent works, messages wait; the next turn takes them all.
    if (s.status === 'running' || s.status === 'starting') {
      s.queued = [...s.queued, { id: ++this.q, text, created_at: this.db.now(), attachments: taken.value }]
      return ok(s)
    }
    return this.turn(s, [...s.queued, { text, attachments: taken.value }])
  }
  private q = 0
  private turn = (s: SessionDetail, items: { text: string; attachments: Attachment[] }[]): Result<Session> => {
    for (const { text, attachments } of items) s.messages = [...s.messages, { id: s.messages.length + 1, role: 'user', text, created_at: this.db.now(), ...(attachments.length ? { data: { attachments } } : {}) }]
    s.messages = [...s.messages, { id: s.messages.length + 1, role: 'assistant', text: 'Done.', created_at: this.db.now() }]
    s.queued = []
    return ok(s)
  }
  sendQueued = async (id: string): Promise<Result<Session>> => {
    const s = this.sessions.find((x) => x.id === id)
    if (!s) return notFound('Session')
    if (!s.queued.length) return invalid('Nothing is waiting to be sent.')
    s.status = 'idle'
    return this.turn(s, s.queued)
  }
  stopApp = async (id: string, app: string): Promise<Result<void>> => {
    const s = this.sessions.find((x) => x.id === id)
    if (!s?.apps.some((a) => a.id === app)) return notFound('App')
    s.apps = s.apps.filter((a) => a.id !== app)
    return ok(undefined)
  }
  pictureUrl = (id: string, picture: string) => `/api/sessions/${id}/pictures/${picture}`
  removeQueued = async (id: string, q: number): Promise<Result<void>> => {
    const s = this.sessions.find((x) => x.id === id)
    if (s) s.queued = s.queued.filter((x) => x.id !== q)
    return ok(undefined)
  }
  stop = async (id: string): Promise<Result<void>> => {
    const s = this.sessions.find((x) => x.id === id)
    if (s) s.status = 'stopped'
    return ok(undefined)
  }
  diff = async (id: string): Promise<Result<Diff>> => ok({ ok: true, stat: '', patch: '', error: '', work: this.db.tasks.find((t) => t.session_id === id)?.work ?? null })
  /**
   * In memory: a chat with a branch merges (once), committing what its task's card says is uncommitted first;
   * merging a chat whose task waits in review accepts that task. One whose agent lacks git access can't open
   * a pull request.
   */
  merge = async (id: string): Promise<Result<BranchDone>> => {
    const s = this.sessions.find((x) => x.id === id)
    if (!s) return notFound('Session')
    if (!s.branch) return invalid("This chat has no branch yet: the agent hasn't started working in it.")
    if (s.merged_at) return err(new AppError('conflict', 'merge', `Nothing to merge: ${s.branch} has no commits that main doesn't have.`, 409))
    const done: string[] = []
    const task = this.db.tasks.find((x) => x.session_id === id)
    if (task?.work?.dirty) {
      task.work = { ...task.work, dirty: false, commits: task.work.commits + 1 }
      done.push(`Committed your changes on ${s.branch}.`)
    }
    s.merged_at = this.db.now()
    done.push(`Merged ${s.branch} into main (fast-forward).`)
    if (task?.status === 'review') {
      task.status = 'done'
      task.completed_at = this.db.now()
      done.push(`"${task.title}" is done.`)
    }
    return ok({ message: done.join(' '), session: s })
  }
  undo = async (id: string): Promise<Result<BranchDone>> => {
    const s = this.sessions.find((x) => x.id === id)
    if (!s) return notFound('Session')
    const project = this.db.projects.find((p) => p.id === s.project_id)
    if (!project || project.workspace_kind === 'git') return invalid("This project uses git: its changes are on the chat's branch, so leave them unmerged instead.")
    if (!s.base_commit) return invalid('There is no turn to undo in this chat yet.')
    return ok({ message: 'The folder is back as it was before the last turn.', session: s })
  }
  /** In memory: commits what its task's card says is uncommitted. */
  commit = async (id: string): Promise<Result<BranchDone>> => {
    const s = this.sessions.find((x) => x.id === id)
    if (!s) return notFound('Session')
    if (!s.branch) return invalid("This chat has no branch yet: the agent hasn't started working in it.")
    const t = this.db.tasks.find((x) => x.session_id === id)
    if (!t?.work?.dirty) return err(new AppError('conflict', 'commit', "Nothing to commit: everything in the chat's worktree is committed already.", 409))
    t.work = { ...t.work, dirty: false, commits: t.work.commits + 1 }
    return ok({ message: `Committed your changes on ${s.branch}.`, session: s })
  }
  pullRequest = async (id: string): Promise<Result<BranchDone>> => {
    const s = this.sessions.find((x) => x.id === id)
    if (!s) return notFound('Session')
    const agent = this.db.agents.find((a) => a.id === s.agent_id)
    if (!agent?.git_access) return err(new AppError('forbidden', 'git', `Turn on git access for ${agent?.display_name || agent?.name || 'this agent'} first (Agents → Edit): its work then may go to GitHub.`, 403))
    s.pr_url = 'https://github.com/acme/app/pull/1'
    return ok({ message: `Pull request: ${s.pr_url}`, session: s })
  }
  /** What every recording says, in memory. */
  heard = 'Fix the login page.'
  speech = async (sessionId?: string): Promise<Result<SpeechInfo>> => {
    if (sessionId && !this.sessions.some((x) => x.id === sessionId)) return notFound('Session')
    return ok({ worker: this.db.speechWorker })
  }
  transcribe = async (audio: Blob, sessionId?: string): Promise<Result<Transcript>> => {
    if (sessionId && !this.sessions.some((x) => x.id === sessionId)) return notFound('Session')
    if (!this.db.speechWorker) return err(new AppError('conflict', 'speech', 'None of your machines can turn speech into text. Install whisper.cpp (with a model in ~/.scraptron/speech) or Whisper on one, or use your browser\'s speech service.', 409))
    if (audio.type !== 'audio/wav') return invalid("That recording isn't a WAV file.")
    return ok({ text: this.heard, worker_name: this.db.speechWorker.name })
  }
}

/** Workers in memory: this Mac plus any added in a test. */
export class LocalWorkerRepository implements WorkerRepository {
  workers: Worker[] = [{ id: 'w1', name: 'This Mac', hostname: 'this-mac', os: 'macos', version: '0.1.0', is_local: true, tools: { claude: '2.1', codex: null, git: '2.50', local: [{ provider: 'ollama', name: 'qwen3:8b' }] }, max_sessions: 4, idle_minutes: 30, notify: true, allow_machine: true, allow_simulator_apps: false, last_seen: null, online: true, running: 0 }]
  net: WorkerNetwork = { enabled: false, address: '0.0.0.0:4781', urls: [], hosted: false }
  private n = 1
  /** Builds the server has, as `make worker-binaries` names them. */
  platforms = ['Darwin-arm64', 'Linux-x86_64']
  private urls = () => (this.net.enabled ? ['http://192.168.1.5:4781'] : [])
  private secret = (worker: Worker, token: string): NewWorker => ({
    worker,
    token,
    install: this.urls().map((u) => `curl -fsSL ${u}/install.sh | SCRAPTRON_SERVER=${u} SCRAPTRON_WORKER_TOKEN=${token} bash`),
    install_windows: this.urls().map((u) => `$env:SCRAPTRON_SERVER='${u}'; $env:SCRAPTRON_WORKER_TOKEN='${token}'; irm ${u}/install.ps1 | iex`),
    platforms: this.platforms,
  })
  list = async (): Promise<Result<Worker[]>> => ok(this.workers)
  create = async (i: WorkerInput): Promise<Result<NewWorker>> => {
    const name = (i.name ?? '').trim()
    if (!name) return invalid('Name is required.')
    const w: Worker = { id: `w${++this.n}`, name, hostname: '', os: '', version: '', is_local: false, tools: {}, max_sessions: i.max_sessions ?? 4, idle_minutes: 30, notify: true, allow_machine: true, allow_simulator_apps: false, last_seen: null, online: false, running: 0 }
    this.workers.push(w)
    const token = `tok${this.n}`
    return ok(this.secret(w, token))
  }
  update = async (id: string, i: WorkerInput): Promise<Result<Worker>> => {
    const w = this.workers.find((x) => x.id === id)
    if (!w) return notFound('Worker')
    if (i.max_sessions !== undefined && (i.max_sessions < 1 || i.max_sessions > 64)) return invalid('Capacity must be 1 to 64 sessions.')
    if (i.idle_minutes !== undefined && (i.idle_minutes < 0 || i.idle_minutes > 1440)) return invalid('Close idle agents after 0 to 1440 minutes (0 keeps them open).')
    Object.assign(w, Object.fromEntries(Object.entries(i).filter(([, v]) => v !== undefined)))
    return ok(w)
  }
  rotate = async (id: string): Promise<Result<NewWorker>> => {
    const w = this.workers.find((x) => x.id === id)
    if (!w) return notFound('Worker')
    w.online = false
    const token = `tok${++this.n}`
    return ok(this.secret(w, token))
  }
  remove = async (id: string): Promise<Result<void>> => {
    this.workers = this.workers.filter((x) => x.id !== id || x.is_local)
    return ok(undefined)
  }
  /** In memory: a small home folder with two projects. */
  folders: Record<string, { name: string; dir: boolean; git?: boolean }[]> = {
    '~': [{ name: 'Documents', dir: true }, { name: '.zshrc', dir: false }],
    '~/Documents': [{ name: 'projects', dir: true }, { name: 'notes.txt', dir: false }],
    '~/Documents/projects': [{ name: 'myapp', dir: true, git: true }, { name: 'sketches', dir: true }],
    '~/Documents/projects/myapp': [{ name: 'src', dir: true }, { name: 'README.md', dir: false }],
    '~/Documents/projects/sketches': [],
  }
  browse = async (id: string, path: string, hidden = false): Promise<Result<FolderListing>> => {
    const w = this.workers.find((x) => x.id === id)
    if (!w) return notFound('Worker')
    const p = path.trim().replace(/\/+$/, '') || '~'
    const list = this.folders[p]
    const parent = p === '~' ? '/Users' : p.slice(0, p.lastIndexOf('/'))
    const git = Object.entries(this.folders).some(([k, v]) => k === parent && v.some((e) => e.git && `${parent}/${e.name}` === p))
    if (!list) return ok({ worker_id: w.id, worker_name: w.name, path: p, parent, git: false, entries: [], truncated: false, error: `Can't open ${p}: No such file or directory` })
    return ok({ worker_id: w.id, worker_name: w.name, path: p, parent, git, entries: list.filter((e) => hidden || !e.name.startsWith('.')).map((e) => ({ git: false, ...e })), truncated: false, error: '' })
  }
  /** In memory: `~/missing` doesn't exist, `~/local` is local only, anything else is linked to GitHub. */
  checkRepo = async (i: { repo_url: string; branch?: string; worker_id?: string | null }): Promise<Result<RepoCheck>> => {
    const w = this.workers.find((x) => x.id === (i.worker_id ?? 'w1')) ?? this.workers[0]!
    const missing = i.repo_url.includes('missing')
    const localOnly = i.repo_url.includes('local')
    return ok({
      worker_id: w.id,
      worker_name: w.name,
      info: missing
        ? { ok: false, error: `${i.repo_url} does not exist on this machine.`, local: true, branch_found: false, default_branch: '', remote_url: '', github: '', gh_ready: false, gh_user: '', gh_orgs: [] }
        : { ok: true, error: '', local: !i.repo_url.startsWith('git@'), branch_found: true, default_branch: 'main', remote_url: localOnly ? '' : 'git@github.com:me/app.git', github: localOnly ? '' : 'me/app', gh_ready: true, gh_user: localOnly ? 'baqer' : '', gh_orgs: localOnly ? ['myapp'] : [] },
    })
  }
  network = async (): Promise<Result<WorkerNetwork>> => ok(this.net)
  setNetwork = async (enabled: boolean, address?: string): Promise<Result<WorkerNetwork>> => {
    this.net = { enabled, address: address ?? this.net.address, urls: enabled ? ['http://192.168.1.5:4781'] : [], hosted: false }
    return ok(this.net)
  }
}

/** Like the server's lists: every waiting one (on the first page), then a page of decided ones. */
function planPage<T extends { id: string; status: string; pm_session_id: string | null }>(all: readonly T[], f: PlanFilter): T[] {
  const found = all.filter((x) => (!f.status || x.status === f.status) && (!f.session_id || x.pm_session_id === f.session_id))
  const decided = found.filter((x) => x.status !== 'pending')
  const from = f.before ? decided.findIndex((x) => x.id === f.before) + 1 : 0
  const page = decided.slice(from, from + PLAN_PAGE)
  return found.filter((x) => (x.status === 'pending' ? !f.before : page.includes(x)))
}

/** The manager in memory: no plans until a test adds them. */
export class LocalManagerRepository implements ManagerRepository {
  private readonly sessions: LocalSessionRepository
  private readonly managerId: string
  private readonly db: LocalDb
  constructor(sessions: LocalSessionRepository, managerId = 'manager', db = new LocalDb()) {
    this.sessions = sessions
    this.managerId = managerId
    this.db = db
  }
  get plans_(): Plan[] {
    return this.db.plans
  }
  info = async (): Promise<Result<ManagerInfo>> => {
    // Like the server, which makes each person's manager when it is first asked for.
    if (!this.db.agents.some((a) => a.id === this.managerId)) {
      const now = this.db.now()
      this.db.agents.push({ id: this.managerId, name: 'ceo-manager', display_name: 'CEO Manager', avatar: '👑', color: '#7c3aed', role: 'CEO Manager', description: '', instructions: '', provider: 'claude', model: '', default_model: '', permission_mode: 'manual', git_access: false, local: '', source: 'app', created_at: now, updated_at: now })
      this.db.assistants.push(this.managerId)
      this.db.access[this.managerId] = { kind: 'manager', app_access: [...APP_PERMISSIONS], worker_access: [...WORKER_PERMISSIONS] }
    }
    return ok({ agent_id: this.managerId, sessions: [] })
  }
  chat = async (prompt: string, sessionId?: string, uploads?: readonly string[], picks?: ChatPicks): Promise<Result<Session>> =>
    sessionId ? this.sessions.send(sessionId, prompt, uploads ? [...uploads] : undefined) : this.sessions.startManager(this.managerId, prompt, uploads, picks)
  plans = async (f: PlanFilter = {}): Promise<Result<Plan[]>> => ok(planPage(this.plans_, f))
  decide = async (id: string, d: PlanDecision[]): Promise<Result<Plan>> => {
    const p = this.plans_.find((x) => x.id === id)
    if (!p) return notFound('Plan')
    if (p.kind === 'stories') {
      // Like the server: kept stories (and kept steps of kept stories) go to the backlog; nothing starts.
      const yes = (tid: string | null) => !!tid && d.some((y) => y.task_id === tid && y.approve)
      for (const t of p.tasks) {
        if (!d.some((y) => y.task_id === t.id) || t.status !== 'proposed') continue
        t.status = yes(t.id) && (!t.parent_id || yes(t.parent_id)) ? 'backlog' : 'rejected'
        if (t.status === 'backlog') {
          const now = this.db.now()
          this.db.tasks.unshift({ id: t.id, project_id: p.project_id, title: t.title, description: t.description, status: 'backlog', priority: 'normal', assignee_id: t.assignee_id, worker_id: null, worker_name: null, session_id: null, depends_on: [], waiting_for: [], chats: [], work: null, review_rounds: 0, review_verdict: '', review_note: '', review_by: '', kind: t.kind, parent_id: t.parent_id, acceptance: t.acceptance, points: t.points, source: t.source_ref ? 'github' : '', source_ref: t.source_ref, created_at: now, updated_at: now, completed_at: null })
        }
      }
      p.status = p.tasks.some((t) => t.status === 'proposed') ? 'pending' : p.tasks.some((t) => t.status !== 'rejected') ? 'approved' : 'rejected'
      return ok(p)
    }
    for (const t of p.tasks) {
      const x = d.find((y) => y.task_id === t.id)
      // Like the server: a task that waits for others of the plan stays queued until they finish.
      if (x && t.status === 'proposed') t.status = !x.approve ? 'rejected' : t.depends_on.length ? 'queued' : 'running'
    }
    p.status = p.tasks.some((t) => t.status === 'proposed') ? 'pending' : p.tasks.some((t) => t.status !== 'rejected') ? 'approved' : 'rejected'
    return ok(p)
  }
  changes = async (f: PlanFilter = {}): Promise<Result<ManagerChange[]>> => ok(planPage(this.db.managerChanges, f))
  decideChange = async (id: string, approve: boolean): Promise<Result<ManagerChange>> => {
    const c = this.db.managerChanges.find((x) => x.id === id)
    if (!c) return notFound('Change')
    if (c.status !== 'pending') return err(new AppError('conflict', 'change', 'This change was already decided.', 409))
    // Like the server for a hire: the agent joins the company (other kinds are only marked here).
    if (approve && c.kind === 'create_agent') {
      const a = (c.payload.agent ?? {}) as { name?: string; role?: string; description?: string; display_name?: string }
      const now = this.db.now()
      this.db.agents.push({ id: this.db.id(), name: a.name ?? 'agent', display_name: a.display_name ?? '', avatar: '', color: '#6366f1', role: a.role ?? '', description: a.description ?? '', instructions: '', provider: 'claude', model: '', default_model: '', permission_mode: 'acceptEdits', git_access: false, local: '', source: 'app', created_at: now, updated_at: now })
      c.result = `The agent ${a.name} was hired.`
    }
    // Like the server for an issue: opened on the project's repository with the CEO's own sign-in.
    if (approve && c.kind === 'create_issue') {
      const issue = (c.payload.issue ?? {}) as NewIssue
      const opened = await new LocalProjectRepository(this.db).createIssue(String(c.payload.project_id ?? ''), { title: issue.title ?? '', body: issue.body ?? '', labels: issue.labels ?? [] })
      if (!opened.ok) return opened
      c.result = `Opened ${opened.value.repo}#${opened.value.number} on GitHub: ${opened.value.url}`
    }
    // Like the server for archiving: the project keeps its history and is marked archived.
    if (approve && c.kind === 'archive_project') {
      const p = this.db.projects.find((x) => x.id === c.payload.project_id)
      if (p) {
        p.status = 'archived'
        c.result = `The project ${p.name} was archived.`
      }
    }
    c.status = approve ? 'approved' : 'rejected'
    c.decided_at = this.db.now()
    return ok(c)
  }
  scrumMaster = async (): Promise<Result<{ agent_id: string }>> => {
    let id = this.db.assistants.find((a) => this.db.agents.find((x) => x.id === a)?.name === 'scrum-master')
    if (!id) {
      const now = this.db.now()
      id = this.db.id()
      this.db.agents.push({ id, name: 'scrum-master', display_name: 'Scrum Master', avatar: '🏁', color: '#ea580c', role: 'Scrum Master', description: '', instructions: '', provider: 'claude', model: '', default_model: '', permission_mode: 'manual', git_access: false, local: '', source: 'app', created_at: now, updated_at: now })
      this.db.assistants.push(id)
    }
    return ok({ agent_id: id })
  }
  productOwner = async (): Promise<Result<{ agent_id: string }>> => {
    let id = this.db.assistants.find((a) => this.db.agents.find((x) => x.id === a)?.name === 'product-owner')
    if (!id) {
      const now = this.db.now()
      id = this.db.id()
      this.db.agents.push({ id, name: 'product-owner', display_name: 'Product Owner', avatar: '🧩', color: '#0d9488', role: 'Product Owner', description: '', instructions: '', provider: 'claude', model: '', default_model: '', permission_mode: 'manual', git_access: false, local: '', source: 'app', created_at: now, updated_at: now })
      this.db.assistants.push(id)
    }
    return ok({ agent_id: id })
  }
  /** Each assistant's settings, as the server keeps them. */
  settings_: Record<AssistantKind, ManagerSettings> = {
    manager: { display_name: 'Manager', model: '', custom_instructions: '', tool: 'auto', local: '', runs_on: 'claude', worker: 'auto', account: 'default', plan_approval: 'ask' },
    product_owner: { display_name: 'Product Owner', model: '', custom_instructions: '', tool: 'auto', local: '', runs_on: 'claude', worker: 'auto', account: 'default' },
    scrum_master: { display_name: 'Scrum Master', model: '', custom_instructions: '', tool: 'auto', local: '', runs_on: 'claude', worker: 'auto', account: 'default' },
  }
  settings = async (who: AssistantKind = 'manager'): Promise<Result<ManagerSettings>> => ok(this.settings_[who])
  /** The server's rules: a model belongs to one tool, and only Claude Code and Codex run on local models. */
  updateSettings = async (b: Partial<ManagerSettings>, who: AssistantKind = 'manager'): Promise<Result<ManagerSettings>> => {
    const was = this.settings_[who]
    const name = { manager: 'manager', product_owner: 'Product Owner', scrum_master: 'Scrum Master' }[who]
    const moved = b.tool !== undefined && b.tool !== was.tool
    const next = { ...was, ...b, model: b.model ?? (moved ? '' : was.model), local: b.local ?? (moved ? '' : was.local) }
    if (/\s|^-/.test(next.model)) return invalid("A model name has no spaces and doesn't start with -. Pick one from the list, or leave it empty for the tool's default.")
    if (next.tool === 'auto' && (next.model || next.local)) return invalid(`Pick the ${name}'s tool first: a model belongs to one tool.`)
    if (next.tool !== 'auto' && !TOOL_INFO[next.tool].assistants) return invalid(`${TOOL_NAMES[next.tool]} can't run an assistant (it can't be held to Scraptron's tools only). Pick another tool.`)
    if (next.local && next.tool !== 'auto' && !TOOL_INFO[next.tool].localModels) return invalid("Gemini CLI can't run on a local model. Pick Claude Code or Codex for that.")
    if (next.local && !next.model) return invalid(`Pick the local model the ${name} runs on.`)
    if (who !== 'manager' && next.worker !== 'auto') return invalid(`The ${name} prefers its project's worker. Pick it on the project (Edit → Preferred worker).`)
    if (who !== 'manager' && b.account && b.account !== 'default') return invalid(`The ${name} uses its project's accounts. Pick them on the project (Accounts).`)
    if (who !== 'manager' && b.plan_approval) return invalid(`The ${name}'s proposals always wait for your approval.`)
    // An account fits only the tool it was picked with.
    if (b.account === undefined && moved) next.account = 'default'
    this.settings_[who] = { ...next, runs_on: next.tool === 'auto' ? 'claude' : next.tool }
    return ok(this.settings_[who])
  }
}

/** Notes in memory, like the server keeps them. */
export class LocalMemoryRepository implements MemoryRepository {
  notes: Note[] = []
  private n = 0
  list = async (f: NoteFilter): Promise<Result<Note[]>> =>
    ok(
      this.notes.filter((x) =>
        f.manager
          ? x.scope === 'manager'
          : x.scope !== 'manager' && (!f.project_id || x.project_id === f.project_id) && (!f.agent_id || x.agent_id === f.agent_id || (!!f.project_id && x.agent_id === null)),
      ),
    )
  add = async (i: NoteFilter & { text: string }): Promise<Result<Note>> => {
    const text = i.text.trim()
    if (!text) return invalid('Write the note first.')
    const now = new Date().toISOString()
    const note: Note = { id: `note${++this.n}`, agent_id: i.manager ? 'manager' : i.agent_id ?? null, project_id: i.manager ? null : i.project_id ?? null, author: 'Baqer', text, scope: i.manager ? 'manager' : i.agent_id ? 'agent' : 'project', created_at: now, updated_at: now }
    this.notes = [note, ...this.notes]
    return ok(note)
  }
  edit = async (id: string, text: string): Promise<Result<Note>> => {
    const n = this.notes.find((x) => x.id === id)
    if (!n) return notFound('Note')
    n.text = text.trim()
    return ok(n)
  }
  remove = async (id: string): Promise<Result<void>> => {
    this.notes = this.notes.filter((x) => x.id !== id)
    return ok(undefined)
  }
}
