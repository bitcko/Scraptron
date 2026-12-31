// Domain models. Schemas strip unknown fields and default the optional ones, so older and newer servers parse.
import { z } from 'zod'
import { ShareSchema } from './people'

export const PROJECT_STATUSES = ['active', 'paused', 'done', 'archived'] as const
export const TASK_STATUSES = ['backlog', 'proposed', 'approved', 'queued', 'running', 'review', 'done', 'rejected', 'failed'] as const
export const PRIORITIES = ['high', 'normal', 'low'] as const
/** The tools an agent can run on, in the order people see them (the server's `tools::Tool`). */
export const PROVIDERS = ['claude', 'codex', 'gemini', 'antigravity'] as const
export type Provider = (typeof PROVIDERS)[number]
/** What differs by tool. Typed for every tool, so adding one fails the type check until it is described here. */
export const TOOL_INFO: Record<Provider, {
  modelExample: string
  /** Models to offer before any worker has listed the tool's own (Claude Code takes these aliases). */
  models: readonly string[]
  /** `agents.source` of agents imported from its own agent files; `null`: not imported yet. */
  importSource: string | null
  /** Can run on Ollama or LM Studio on the worker. */
  localModels: boolean
  /** A worker without it is told to install it (Gemini CLI and Antigravity CLI are extras). */
  expected: boolean
  /** Can run the CEO Manager, the Product Owner and the Scrum Master (held to Scraptron's tools only). */
  assistants: boolean
  /** Can sign in to more accounts on one machine (Antigravity CLI keeps one login, in the keychain). */
  extraAccounts: boolean
}> = {
  claude: { modelExample: 'sonnet', models: ['fable', 'opus', 'sonnet', 'haiku'], importSource: 'claude-agents', localModels: true, expected: true, assistants: true, extraAccounts: true },
  codex: { modelExample: 'gpt-5-codex', models: [], importSource: 'codex-agents', localModels: true, expected: true, assistants: true, extraAccounts: true },
  gemini: { modelExample: 'gemini-2.5-pro', models: [], importSource: null, localModels: false, expected: false, assistants: true, extraAccounts: true },
  antigravity: { modelExample: 'gemini-4-neon-high', models: [], importSource: null, localModels: false, expected: false, assistants: false, extraAccounts: true },
}
/** A tool that can have more accounts on a machine (`TOOL_INFO[p].extraAccounts`). */
export type AccountProvider = Provider
/** The tools that can have more accounts on a machine, in order. */
export const ACCOUNT_PROVIDERS = PROVIDERS.filter((p): p is AccountProvider => TOOL_INFO[p].extraAccounts)
/** Nobody can answer a permission prompt in a headless run, so the mode decides what an agent may do. No bypass mode. */
export const PERMISSION_MODES = ['manual', 'plan', 'acceptEdits', 'auto'] as const

export type ProjectStatus = (typeof PROJECT_STATUSES)[number]
export type TaskStatus = (typeof TASK_STATUSES)[number]
/** A piece of work, a group of stories (epic), a user story, or a step of a story or task. */
export const TASK_KINDS = ['task', 'epic', 'story', 'subtask'] as const
export type TaskKind = (typeof TASK_KINDS)[number]
export type Priority = (typeof PRIORITIES)[number]
export type PermissionMode = (typeof PERMISSION_MODES)[number]

const ids = z.array(z.string()).default([])
const count = z.number().default(0)

/** Where a project's agents work: a git repository, a folder picked on a machine (no git), or a new folder. */
export const WORKSPACE_KINDS = ['git', 'folder', 'scratch'] as const
export type WorkspaceKind = (typeof WORKSPACE_KINDS)[number]

export const ProjectSchema = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string().default(''),
  status: z.enum(PROJECT_STATUSES).catch('active'),
  repo_url: z.string().default(''),
  default_branch: z.string().default('main'),
  workspace_kind: z.enum(WORKSPACE_KINDS).catch('git'),
  /** The folder of a `folder` project, on its machine (`preferred_worker_id`). */
  folder: z.string().default(''),
  /** Chats' worktrees go in the repository's own folder (`.claude/worktrees/`), not a clone of Scraptron's. */
  worktrees_in_folder: z.boolean().default(false),
  /** An agent that reviews finished tasks before you do (null: you alone). */
  reviewer_id: z.string().nullable().default(null),
  /** How many cards a board column may hold, by status. */
  wip_limits: z.record(z.string(), z.number()).catch({}).default({}),
  /** Pull requests close the GitHub issue a task came from, and accepting it comments there. */
  issue_writeback: z.boolean().default(false),
  /** The template it started from (software, design, …; empty for older projects). */
  template: z.string().default(''),
  preferred_worker_id: z.string().nullable().default(null),
  owner_id: z.string().nullish(),
  owner_name: z.string().nullish(),
  /** The signed-in person's role here (missing in local mode: treat as manager). */
  my_role: z.enum(['viewer', 'editor', 'manager']).optional(),
  created_at: z.string(),
  updated_at: z.string(),
  team_ids: ids,
  agent_ids: ids,
  open_tasks: count,
  done_tasks: count,
})
export type Project = z.infer<typeof ProjectSchema>

export const TeamSchema = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string().default(''),
  color: z.string().default('#4f6bed'),
  owner_id: z.string().nullish(),
  created_at: z.string(),
  updated_at: z.string(),
  member_ids: ids,
  project_ids: ids,
  /** What each agent does in this team: agent id → role (only those with one). */
  member_roles: z.record(z.string(), z.string()).default({}),
  people_count: z.number().default(0),
})
export type Team = z.infer<typeof TeamSchema>

/** Model servers on a worker an agent can run on instead of its tool's own account ('' for none). */
export const LOCAL_SERVERS = ['', 'ollama', 'lmstudio'] as const
export type LocalServer = (typeof LOCAL_SERVERS)[number]

export const AgentSchema = z.object({
  id: z.string(),
  name: z.string(),
  display_name: z.string().default(''),
  avatar: z.string().default(''),
  color: z.string().default('#6366f1'),
  role: z.string().default(''),
  description: z.string().default(''),
  instructions: z.string().default(''),
  provider: z.enum(PROVIDERS).catch('claude'),
  model: z.string().default(''),
  /** What its tool's default model turned out to be, when it names none; '' until a chat ran on it. */
  default_model: z.string().default(''),
  permission_mode: z.enum(PERMISSION_MODES).catch('manual'),
  /** May commit, pull, merge, push and open pull requests without asking. */
  git_access: z.boolean().default(false),
  /** Runs on this model server on the worker, with `model`; '' uses the tool's own account. */
  local: z.enum(LOCAL_SERVERS).catch(''),
  source: z.enum(['app', 'claude-agents', 'codex-agents']).catch('app'),
  owner_id: z.string().nullish(),
  created_at: z.string(),
  updated_at: z.string(),
  team_ids: ids,
  project_ids: ids,
  open_tasks: count,
})
export type Agent = z.infer<typeof AgentSchema>

/** What an agent may do in the app, and on the machine its chats run on (git has its own field). */
export const APP_PERMISSIONS = ['board', 'issues', 'company', 'start'] as const
export const WORKER_PERMISSIONS = ['commands', 'browser', 'phones'] as const
export type PermissionName = (typeof APP_PERMISSIONS)[number] | (typeof WORKER_PERMISSIONS)[number] | 'git'

/** One of your agents (or your CEO Manager, Product Owner or Scrum Master) and what it may do. */
export const AgentPermissionsSchema = z.object({
  id: z.string(),
  name: z.string(),
  display_name: z.string().default(''),
  avatar: z.string().default(''),
  color: z.string().default('#6366f1'),
  role: z.string().default(''),
  kind: z.enum(['agent', 'manager', 'product_owner', 'scrum_master']).catch('agent'),
  permission_mode: z.enum(PERMISSION_MODES).catch('manual'),
  git_access: z.boolean().default(false),
  app_access: z.array(z.string()).default([]),
  worker_access: z.array(z.string()).default([]),
})
export type AgentPermissions = z.infer<typeof AgentPermissionsSchema>
export interface PermissionChange {
  on?: PermissionName[]
  off?: PermissionName[]
  /** A team agent's permission mode. */
  mode?: PermissionMode
}

/** Where a chat's work stands in git: commits on its branch, changes not committed, pushed or not. */
export const WorkStateSchema = z.object({ commits: z.number(), dirty: z.boolean(), pushed: z.boolean().nullable().default(null) })

export const TaskSchema = z.object({
  id: z.string(),
  project_id: z.string(),
  project_name: z.string().default(''),
  title: z.string(),
  description: z.string().default(''),
  status: z.enum(TASK_STATUSES).catch('approved'),
  priority: z.enum(PRIORITIES).catch('normal'),
  assignee_id: z.string().nullable().default(null),
  assignee_name: z.string().nullable().default(null),
  /** The worker it should run on (null: Scraptron picks), and its latest session. */
  worker_id: z.string().nullable().default(null),
  worker_name: z.string().nullable().default(null),
  session_id: z.string().nullable().default(null),
  /** Tasks of the same plan it waits for, and of those the ones not finished yet (titles). */
  depends_on: z.array(z.string()).default([]),
  waiting_for: z.array(z.string()).default([]),
  /** Every chat that worked on it, newest first. */
  chats: z.array(z.object({ id: z.string(), agent_id: z.string(), agent_name: z.string(), status: z.string(), created_at: z.string() })).default([]),
  /** Where its work stood in git when its chat last finished (null: not known). */
  work: WorkStateSchema.nullable().default(null),
  /** The review: times the reviewer agent sent it back, its last word ('' / accepted / changes), what was said and by whom. */
  review_rounds: z.number().default(0),
  review_verdict: z.enum(['', 'accepted', 'changes', 'failed']).catch(''),
  /** Its reviewer waits for room on the machine; it is asked when there is. */
  review_waiting: z.boolean().optional(),
  review_note: z.string().default(''),
  review_by: z.string().default(''),
  kind: z.enum(TASK_KINDS).catch('task'),
  /** The epic, story or task it belongs to. */
  parent_id: z.string().nullable().default(null),
  parent_title: z.string().nullable().default(null),
  /** "Done when" criteria. */
  acceptance: z.array(z.string()).default([]),
  points: z.number().nullable().default(null),
  /** Where it came from (an import), e.g. `github` and `owner/repo#42`. */
  source: z.string().default(''),
  source_ref: z.string().default(''),
  /** What it holds, and how much of that is finished. */
  children: z.number().default(0),
  children_done: z.number().default(0),
  /** Its place in its column (lower is higher up), its labels and when it is due. */
  position: z.number().default(0),
  /** The sprint it is in. */
  sprint_id: z.string().nullable().default(null),
  labels: z.array(z.string()).default([]),
  due_at: z.string().nullable().default(null),
  created_at: z.string(),
  updated_at: z.string(),
  completed_at: z.string().nullable().default(null),
})
export type Task = z.infer<typeof TaskSchema>

export const ActivitySchema = z.object({
  id: z.number(),
  project_id: z.string().nullable().default(null),
  project_name: z.string().nullable().default(null),
  agent_id: z.string().nullable().default(null),
  agent_name: z.string().nullable().default(null),
  task_id: z.string().nullable().default(null),
  kind: z.string(),
  message: z.string(),
  /** The person who did it. */
  user_name: z.string().nullish(),
  created_at: z.string(),
})
export type Activity = z.infer<typeof ActivitySchema>

export const DashboardSchema = z.object({
  counts: z.object({
    projects: count,
    active_projects: count,
    teams: count,
    agents: count,
    tasks_pending: count,
    tasks_running: count,
    tasks_review: count,
    tasks_done: count,
  }),
  /** The last 14 days, oldest first: agent turns and tasks finished. */
  daily: z.array(z.object({ date: z.string(), turns: count, done: count })).default([]),
  /** A new account's first steps, each done or not. */
  setup: z.object({ worker: z.boolean(), agent_tool: z.boolean(), agents: z.boolean(), projects: z.boolean(), chats: z.boolean() }).partial().default({}),
  active_sessions: z.array(z.lazy(() => SessionSchema)).default([]),
  pending: z.array(TaskSchema).default([]),
  in_progress: z.array(TaskSchema).default([]),
  completed: z.array(TaskSchema).default([]),
  activity: z.array(ActivitySchema).default([]),
})
export type Dashboard = z.infer<typeof DashboardSchema>

export const ImportResultSchema = z.object({
  folder: z.string(),
  added: z.array(z.string()).default([]),
  updated: z.array(z.string()).default([]),
  skipped: z.array(z.string()).default([]),
})
export type ImportResult = z.infer<typeof ImportResultSchema>

/** One row of a usage breakdown: turns, hours of agent time, and the cost Claude Code reported (US dollars). */
export const UsageRowSchema = z.object({ name: z.string(), turns: z.number().default(0), hours: z.number().default(0), cost: z.number().default(0), shared: z.boolean().default(false) })
export type UsageRow = z.infer<typeof UsageRowSchema>

/** One share's use this month against its caps: of your machine by someone, or of someone's machine by you. */
export const ShareUseSchema = z.object({ worker: z.string(), person: z.string(), turns: z.number(), hours: z.number(), cap_turns: z.number().nullable().default(null), cap_hours: z.number().nullable().default(null) })
export type ShareUse = z.infer<typeof ShareUseSchema>

/** Your use over the last 30 days, by day, project, agent and machine; and shares' use this month. */
export const UsageReportSchema = z.object({
  days: z.array(z.object({ date: z.string(), turns: z.number().default(0), hours: z.number().default(0), cost: z.number().default(0) })),
  by_project: z.array(UsageRowSchema),
  by_agent: z.array(UsageRowSchema),
  /** `shared`: someone else's machine shared with you (their Claude Code or Codex login). */
  by_worker: z.array(UsageRowSchema),
  turns: z.number(),
  hours: z.number(),
  cost: z.number(),
  on_my_machines: z.array(ShareUseSchema).default([]),
  my_shares: z.array(ShareUseSchema).default([]),
})
export type UsageReport = z.infer<typeof UsageReportSchema>

/** Whose agent files an import reads: Claude Code's (~/.claude/agents) or Codex's (~/.codex/agents). */
export type AgentTool = Provider

// ----- inputs -----

export interface ProjectInput {
  name?: string
  description?: string
  status?: ProjectStatus
  repo_url?: string
  default_branch?: string
  workspace_kind?: WorkspaceKind
  folder?: string
  worktrees_in_folder?: boolean
  /** null clears it. */
  reviewer_id?: string | null
  /** Column limits by status (a missing status has none). */
  wip_limits?: Record<string, number>
  issue_writeback?: boolean
  template?: string
  /** null clears it. */
  preferred_worker_id?: string | null
}

export interface TeamInput {
  name?: string
  description?: string
  color?: string
}

export interface AgentInput {
  name?: string
  display_name?: string
  avatar?: string
  color?: string
  role?: string
  description?: string
  instructions?: string
  provider?: Provider
  model?: string
  permission_mode?: PermissionMode
  git_access?: boolean
  local?: LocalServer
  team_ids?: string[]
}

export interface TaskInput {
  project_id?: string
  title?: string
  description?: string
  status?: TaskStatus
  priority?: Priority
  /** `null` unassigns. */
  assignee_id?: string | null
  /** `null`: Scraptron picks the worker. */
  worker_id?: string | null
  kind?: TaskKind
  /** `null` takes it out of its epic or story. */
  parent_id?: string | null
  acceptance?: string[]
  /** `null` clears the estimate. */
  points?: number | null
  labels?: string[]
  /** An ISO date-time; `null` clears it. */
  due_at?: string | null
}

/** Where a card was dropped: its column, the cards around it, and (Review → Running) what should change. */
export interface TaskMove {
  status: TaskStatus
  before?: string
  after?: string
  comment?: string
}

export interface TaskFilter {
  project_id?: string
  assignee_id?: string
  status?: TaskStatus
}

export interface ActivityFilter {
  project_id?: string
  agent_id?: string
  limit?: number
}

// ----- sessions and workers -----

export const SESSION_STATUSES = ['starting', 'running', 'idle', 'stopped', 'failed'] as const
export type SessionStatus = (typeof SESSION_STATUSES)[number]

export const CHAT_ORIGINS = ['person', 'task', 'agent', 'auto'] as const
export const SessionSchema = z.object({
  id: z.string(),
  agent_id: z.string(),
  agent_name: z.string(),
  project_id: z.string().nullable().default(null),
  project_name: z.string().default(''),
  task_id: z.string().nullable().default(null),
  /** The task it works on, by title. */
  task_title: z.string().nullish(),
  worker_id: z.string().nullable().default(null),
  worker_name: z.string().nullable().default(null),
  /** The worker's extra account it runs on, by name (null: the tool's default login). */
  account_label: z.string().nullish(),
  user_id: z.string().nullish(),
  user_name: z.string().nullish(),
  provider: z.string(),
  title: z.string(),
  status: z.enum(SESSION_STATUSES).catch('stopped'),
  branch: z.string().default(''),
  worktree: z.string().default(''),
  base_commit: z.string().default(''),
  cost_usd: z.number().default(0),
  error: z.string().default(''),
  /** Its branch was merged into the project's base branch. */
  merged_at: z.string().nullable().default(null),
  /** The pull request opened for its branch (a github.com address). */
  pr_url: z.string().default(''),
  /** Its process was closed for being idle; the next message wakes it (a few seconds longer). */
  asleep: z.boolean().default(false),
  /** The model picked for this chat and its model server (null: the agent's own). */
  model: z.string().nullish(),
  local_server: z.string().nullish(),
  /** Who began it: a person, a task, another agent, or Scraptron by itself. */
  origin: z.enum(CHAT_ORIGINS).catch('person').optional(),
  created_at: z.string(),
  updated_at: z.string(),
})
export type Session = z.infer<typeof SessionSchema>

/** A chat in the history, with your own pin and archive on it. */
export const HistoryChatSchema = SessionSchema.extend({ pinned: z.boolean().default(false), archived: z.boolean().default(false) })
export type HistoryChat = z.infer<typeof HistoryChatSchema>
export const HistoryPageSchema = z.object({ items: z.array(HistoryChatSchema), next: z.string().nullable().default(null) })
export type HistoryPage = z.infer<typeof HistoryPageSchema>

const NamedSchema = z.object({ id: z.string(), name: z.string() })
/** The agents, people and workers a project's chats have. */
export const ChatFiltersSchema = z.object({ agents: z.array(NamedSchema), people: z.array(NamedSchema), workers: z.array(NamedSchema) })
export type ChatFilters = z.infer<typeof ChatFiltersSchema>

export const ChatMarksSchema = z.object({ pinned: z.boolean(), archived: z.boolean() })
export type ChatMarks = z.infer<typeof ChatMarksSchema>

/** Where a new chat can run, and on which models: the server's own answer, so nothing it would refuse is offered. */
export const ChatOptionsSchema = z.object({
  /** The agent's own model; empty for its tool's default. */
  default_model: z.string().default(''),
  local: z.string().default(''),
  /** Scraptron picks the machine. */
  any: z.object({ ok: z.boolean(), why: z.string().default('') }),
  /** The project or the manager's account decides the machine. */
  fixed: z.object({ worker_id: z.string(), worker_name: z.string(), why: z.string().default('') }).nullable().default(null),
  workers: z.array(z.object({
    id: z.string(), name: z.string(), online: z.boolean(), ok: z.boolean(), why: z.string().default(''),
    /** The tool it would run on there; empty when there is none. */
    tool: z.string().default(''),
    models: z.array(z.string()).default([]),
  })).default([]),
})
export type ChatOptions = z.infer<typeof ChatOptionsSchema>

/**
 * A sprint's retrospective, run by the Scrum Master with the agents who worked on it once the sprint closes:
 * `waiting` (its chat couldn't start yet), `running` (asking the team), `done` (with its Markdown report).
 */
export const RetroSchema = z.object({
  id: z.string(),
  sprint_id: z.string(),
  status: z.enum(['waiting', 'running', 'done']).catch('waiting'),
  session_id: z.string().nullable().default(null),
  summary: z.string().default(''),
  went_well: z.array(z.string()).default([]),
  to_improve: z.array(z.string()).default([]),
  actions: z.array(z.string()).default([]),
  report: z.string().default(''),
  plan_id: z.string().nullable().default(null),
  next_sprint_id: z.string().nullable().default(null),
  error: z.string().default(''),
  created_at: z.string(),
  finished_at: z.string().nullable().default(null),
})
export type Retro = z.infer<typeof RetroSchema>

/** A sprint: proposed by the Scrum Master, then active until closed. `items` are its stories and tasks. */
export const SprintSchema = z.object({
  id: z.string(),
  project_id: z.string(),
  name: z.string(),
  goal: z.string().default(''),
  starts_on: z.string(),
  ends_on: z.string(),
  status: z.enum(['proposed', 'active', 'done', 'rejected']).catch('proposed'),
  task_ids: z.array(z.string()).default([]),
  /** `agent`: who has it; on a proposed sprint, who the Scrum Master suggests when nobody has it yet. */
  items: z.array(z.object({ id: z.string(), title: z.string(), kind: z.string(), status: z.string(), points: z.number().nullable().default(null), agent: z.string().nullable().default(null), agent_role: z.string().nullable().default(null) })).default([]),
  /** Its retrospective, once it has closed. */
  retro: RetroSchema.nullable().default(null),
})
export type Sprint = z.infer<typeof SprintSchema>

/** Work that repeats: a task queued each time, or a stand-up summary. */
export const ScheduleSchema = z.object({
  id: z.string(),
  project_id: z.string(),
  kind: z.enum(['task', 'standup']),
  title: z.string(),
  description: z.string().default(''),
  assignee_id: z.string().nullable().default(null),
  every: z.enum(['daily', 'weekdays', 'weekly']),
  hour: z.number(),
  weekday: z.number().default(0),
  enabled: z.boolean().default(true),
  next_run: z.string(),
  last_run: z.string().nullable().default(null),
})
export type Schedule = z.infer<typeof ScheduleSchema>
export interface ScheduleInput {
  kind: 'task' | 'standup'
  title: string
  description?: string
  assignee_id?: string | null
  every: 'daily' | 'weekdays' | 'weekly'
  hour: number
  weekday?: number
}

/** A project's files on its machine: a folder's listing, or one file (base64). */
export const ProjectFilesSchema = z.object({
  listing: z.object({ path: z.string(), entries: z.array(z.object({ name: z.string(), dir: z.boolean(), size: z.number().default(0) })), truncated: z.boolean().default(false) }).optional(),
  file: z.object({ path: z.string(), size: z.number(), mime: z.string(), data: z.string() }).optional(),
})
export type ProjectFiles = z.infer<typeof ProjectFilesSchema>

/** A GitHub issue, as a worker lists it with `gh`; `imported` when a task of this project came from it. */
export const IssueSchema = z.object({
  number: z.number(),
  title: z.string(),
  body: z.string().default(''),
  labels: z.array(z.string()).default([]),
  state: z.string().default('open'),
  url: z.string().default(''),
  milestone: z.string().default(''),
  assignees: z.array(z.string()).default([]),
  imported: z.boolean().default(false),
})
export type Issue = z.infer<typeof IssueSchema>
export const IssueListSchema = z.object({ repo: z.string(), issues: z.array(IssueSchema).default([]) })
export type IssueList = z.infer<typeof IssueListSchema>
export interface IssueFilter {
  state?: 'open' | 'closed' | 'all'
  label?: string
  milestone?: string
  assignee?: string
}
/** A new GitHub issue, as a person writes it: labels must already exist in the repository. */
export interface NewIssue {
  title: string
  body: string
  labels: string[]
}
/** An issue that was opened: where it is on GitHub. */
export const OpenedIssueSchema = z.object({ repo: z.string(), number: z.number(), url: z.string(), message: z.string() })
export type OpenedIssue = z.infer<typeof OpenedIssueSchema>
/** What an import did: as they are (added, skipped) or sent to the Product Owner (its chat). */
export const ImportedSchema = z.object({ message: z.string(), added: z.number().optional(), skipped: z.number().optional(), session_id: z.string().optional() })
export type Imported = z.infer<typeof ImportedSchema>

/** What a board move did (empty when it only moved), and the task afterwards. */
export const MovedSchema = z.object({ message: z.string().default(''), task: TaskSchema })
export type Moved = z.infer<typeof MovedSchema>

/** What accepting or sending back a task did, and the task afterwards. */
export const ReviewedSchema = z.object({ message: z.string(), task: TaskSchema })
export type Reviewed = z.infer<typeof ReviewedSchema>

/** What merging or proposing a chat's branch did, and the chat afterwards. */
export const BranchDoneSchema = z.object({ message: z.string(), session: SessionSchema })
export type BranchDone = z.infer<typeof BranchDoneSchema>

export const SessionMessageSchema = z.object({
  id: z.number(),
  role: z.enum(['user', 'assistant', 'tool', 'error', 'meta', 'todos', 'question', 'agent']).catch('meta'),
  text: z.string(),
  /** Structured content: tool details, the to-do list, questions with options. */
  data: z.unknown().optional(),
  created_at: z.string(),
})
export type SessionMessage = z.infer<typeof SessionMessageSchema>

/** A file attached to a message: the agent finds it in its working folder. */
export const AttachmentSchema = z.object({ id: z.string(), name: z.string(), size: z.number(), mime: z.string().default('application/octet-stream') })
export type Attachment = z.infer<typeof AttachmentSchema>
/** The most a file may weigh (the server's `uploads::MAX_UPLOAD`). */
export const MAX_ATTACHMENT_BYTES = 20 * 1024 * 1024
/** The most files one message carries. */
export const MAX_ATTACHMENTS = 10

/** A message sent while the agent was still working; it goes with the next turn. */
export const QueuedMessageSchema = z.object({ id: z.number(), text: z.string(), created_at: z.string(), attachments: z.array(AttachmentSchema).default([]) })
export type QueuedMessage = z.infer<typeof QueuedMessageSchema>

/** A command or app the agent left running for its chat. */
export const RunningAppSchema = z.object({
  id: z.string(),
  command: z.string(),
  /** Where it answers (empty: nowhere, or not yet). */
  url: z.string().default(''),
  /** On the machine Scraptron itself runs on. */
  here: z.boolean().default(false),
})
export type RunningApp = z.infer<typeof RunningAppSchema>

export const SessionDetailSchema = SessionSchema.extend({
  messages: z.array(SessionMessageSchema).default([]),
  live: z.string().default(''),
  queued: z.array(QueuedMessageSchema).default([]),
  apps: z.array(RunningAppSchema).default([]),
  /** Your own marks on it. */
  pinned: z.boolean().optional(),
  archived: z.boolean().optional(),
  /** Why its model can't be changed (null: it can). */
  model_lock: z.string().nullish(),
})
export type SessionDetail = z.infer<typeof SessionDetailSchema>

/** Which of your machines turns your speech into text (`null`: none, so the browser's speech service is used). */
export const SpeechInfoSchema = z.object({ worker: z.object({ id: z.string(), name: z.string() }).nullable().default(null) })
export type SpeechInfo = z.infer<typeof SpeechInfoSchema>

/** Your recording as text, and the machine that wrote it down. */
export const TranscriptSchema = z.object({ text: z.string(), worker_name: z.string().default('') })
export type Transcript = z.infer<typeof TranscriptSchema>

export const DiffSchema = z.object({ ok: z.boolean(), stat: z.string().default(''), patch: z.string().default(''), error: z.string().default(''), work: WorkStateSchema.nullable().default(null) })
export type Diff = z.infer<typeof DiffSchema>

/** A worker's version of each agent tool (`null`: not installed). */
const TOOL_VERSIONS = {
  claude: z.string().nullable().default(null),
  codex: z.string().nullable().default(null),
  gemini: z.string().nullable().default(null),
  antigravity: z.string().nullable().default(null),
} satisfies Record<Provider, z.ZodType>

export const WorkerSchema = z.object({
  id: z.string(),
  name: z.string(),
  hostname: z.string().default(''),
  os: z.string().default(''),
  version: z.string().default(''),
  is_local: z.boolean().default(false),
  tools: z.object({
    ...TOOL_VERSIONS,
    git: z.string().nullable().default(null),
    /** Models on the machine's Ollama or LM Studio that can use tools. */
    local: z.array(z.object({ provider: z.enum(['ollama', 'lmstudio']).catch('ollama'), name: z.string() })).default([]),
    /** The models each installed tool offers there, by tool. */
    models: z.record(z.string(), z.array(z.string())).default({}),
    /** Speech to text on the machine (whisper.cpp or Whisper), for voice in chats. */
    speech: z.object({ engine: z.string(), model: z.string().default('') }).nullable().default(null),
    /** What it has for building and trying apps (missing: an older worker). */
    dev: z.array(z.object({ id: z.string(), version: z.string().default('') })).optional(),
  }).partial().default({}),
  max_sessions: z.number().default(4),
  /** Minutes before an idle agent's process is closed to free the machine (0: never). */
  idle_minutes: z.number().default(30),
  /** Shows its person's notifications as the system's own. */
  notify: z.boolean().default(true),
  /** Agents may run commands and apps, a browser and phones there. */
  allow_machine: z.boolean().default(true),
  /** Its owner's agents may install their own apps on its iOS Simulators. */
  allow_simulator_apps: z.boolean().default(false),
  last_seen: z.string().nullable().default(null),
  online: z.boolean().default(false),
  /** A newer build of Scraptron for it: `ready` (it installs between turns), `updating` (restarting for it now). */
  update: z.enum(['ready', 'updating']).nullish().catch(null),
  running: z.number().default(0),
  owner_id: z.string().nullish(),
  owner_name: z.string().nullish(),
  shared_with: z.number().optional(),
  /** Yours: you may change and share it (missing in local mode: yours). */
  mine: z.boolean().optional(),
  /** Your own machine: you may run agents there without a share (an admin manages others' but doesn't run on them). */
  own: z.boolean().optional(),
  /** What you may do on it, when someone shared it with you. */
  share: ShareSchema.nullish(),
})
export type Worker = z.infer<typeof WorkerSchema>

/** A machine just added (or given a new token): the token is shown this once. */
/** A new worker's token, shown once, with the lines that install it: bash (macOS, Linux) and PowerShell (Windows).
 *  `platforms`: what the server has a build for, like Darwin-arm64, Linux-x86_64, Windows-x86_64. */
export const NewWorkerSchema = z.object({
  worker: WorkerSchema,
  token: z.string(),
  install: z.array(z.string()).default([]),
  install_windows: z.array(z.string()).default([]),
  platforms: z.array(z.string()).default([]),
})
export type NewWorker = z.infer<typeof NewWorkerSchema>

/** The listener other machines' workers connect to. */
export const WorkerNetworkSchema = z.object({
  enabled: z.boolean(),
  address: z.string(),
  urls: z.array(z.string()).default([]),
  /** Hosted server: always reachable at its public address (nothing to turn on). */
  hosted: z.boolean().default(false),
})
export type WorkerNetwork = z.infer<typeof WorkerNetworkSchema>

/** What a worker found for a repository. */
export const RepoInfoSchema = z.object({
  ok: z.boolean(),
  error: z.string().default(''),
  local: z.boolean().default(false),
  branch_found: z.boolean().default(false),
  default_branch: z.string().default(''),
  remote_url: z.string().default(''),
  github: z.string().default(''),
  gh_ready: z.boolean().default(false),
  /** Local-only folder with gh signed in: where a GitHub repository can be created. */
  gh_user: z.string().default(''),
  gh_orgs: z.array(z.string()).default([]),
})
/** A folder on a worker (paths use ~ for home). */
export const FolderListingSchema = z.object({
  worker_id: z.string(),
  worker_name: z.string(),
  path: z.string(),
  parent: z.string().nullable().default(null),
  git: z.boolean().default(false),
  entries: z.array(z.object({ name: z.string(), dir: z.boolean(), git: z.boolean().default(false) })).default([]),
  truncated: z.boolean().default(false),
  error: z.string().default(''),
})
export type FolderListing = z.infer<typeof FolderListingSchema>

export const RepoCheckSchema = z.object({ worker_id: z.string(), worker_name: z.string(), info: RepoInfoSchema })
export type RepoCheck = z.infer<typeof RepoCheckSchema>

/** Something an agent keeps between chats: its own (agent), its project's agents' (project), or the manager's (manager). */
export const NoteSchema = z.object({
  id: z.string(),
  agent_id: z.string().nullable().default(null),
  project_id: z.string().nullable().default(null),
  author: z.string().default(''),
  text: z.string(),
  scope: z.enum(['agent', 'project', 'manager']),
  created_at: z.string(),
  updated_at: z.string(),
})
export type Note = z.infer<typeof NoteSchema>
export interface NoteFilter {
  agent_id?: string
  project_id?: string
  manager?: boolean
}

/** The CEO Manager's tool: Scraptron picks (Claude Code first), or one chosen. */
/** The person's own assistants. Each has the same settings (name, tool, model, instructions), its own values. */
export const ASSISTANTS = ['manager', 'product_owner', 'scrum_master'] as const
export type AssistantKind = (typeof ASSISTANTS)[number]

export const MANAGER_TOOLS = ['auto', ...PROVIDERS] as const
export type ManagerTool = (typeof MANAGER_TOOLS)[number]

/** How the CEO Manager's plans start (its settings). */
export const PLAN_APPROVALS = ['ask', 'recommended', 'all'] as const
export type PlanApproval = (typeof PLAN_APPROVALS)[number]

/** Your own CEO Manager's settings. */
export const ManagerSettingsSchema = z.object({
  display_name: z.string().default(''),
  model: z.string().default(''),
  custom_instructions: z.string().default(''),
  tool: z.enum(MANAGER_TOOLS).catch('auto'),
  /** `ollama` or `lmstudio` when it runs on a local model (`model` names it). */
  local: z.enum(['', 'ollama', 'lmstudio']).catch(''),
  /** The tool new chats start on; empty when none is installed where it runs. */
  runs_on: z.union([z.enum(PROVIDERS), z.literal('')]).catch(''),
  /** The manager's: `auto`, or the id of your own worker its new chats start on when it can. */
  worker: z.string().default('auto'),
  /** The manager's: `default` (the tool's usual login), or the id of one of your accounts, which then decides its
   * tool and machine. */
  account: z.string().default('default'),
  /** The manager's: how its plans start. `ask`: every task waits for you. `recommended`: the tasks it
   * recommends start at once, the optional ones wait. `all`: the whole plan starts. */
  plan_approval: z.enum(PLAN_APPROVALS).optional().catch(undefined),
})
export type ManagerSettings = z.infer<typeof ManagerSettingsSchema>

/** Something an agent did that you should know about. */
export const NotificationSchema = z.object({
  id: z.string(),
  kind: z.enum(['reply', 'question', 'task_done', 'task_failed', 'agent_message', 'plan', 'project', 'worker_tools', 'invite_accepted', 'error', 'manager_note']).catch('reply'),
  title: z.string(),
  body: z.string().default(''),
  link: z.string().default(''),
  session_id: z.string().nullable().default(null),
  project_id: z.string().nullable().default(null),
  agent_id: z.string().nullable().default(null),
  read_at: z.string().nullable().default(null),
  created_at: z.string(),
})
export type Notification = z.infer<typeof NotificationSchema>
/** A page of notifications, newest first. `more`: older ones follow (ask with `before` = the last one's id). */
export const NotificationListSchema = z.object({ unread: z.number().default(0), items: z.array(NotificationSchema).default([]), more: z.boolean().default(false) })
/** Which page: after `before` (the last one shown), only unread ones, how many (default 60). */
export interface NotificationQuery {
  before?: string
  unread?: boolean
  limit?: number
}
export type NotificationList = z.infer<typeof NotificationListSchema>

export interface WorkerInput {
  name?: string
  max_sessions?: number
  idle_minutes?: number
  /** Show its person's notifications as the system's own. */
  notify?: boolean
  allow_machine?: boolean
  allow_simulator_apps?: boolean
}

/** Notification kinds a person may have shown on their own machines, in the order the app lists them. */
export const DEVICE_KINDS = ['question', 'task_done', 'task_failed', 'plan', 'task_overdue', 'cap_reached', 'invite_accepted', 'reply', 'error', 'agent_message', 'standup', 'worker_tools', 'manager_note'] as const
export type DeviceKind = (typeof DEVICE_KINDS)[number]
export const DEFAULT_DEVICE_KINDS: DeviceKind[] = ['question', 'task_done', 'task_failed', 'plan', 'task_overdue', 'cap_reached']

/** Live events from the server (/api/events). */
export type LiveEvent =
  | { type: 'session'; session: Session }
  | { type: 'message'; session_id: string; message: SessionMessage }
  | { type: 'delta'; session_id: string; text: string }
  | { type: 'queue'; session_id: string; queued: QueuedMessage[] }
  | { type: 'apps'; session_id: string; apps: RunningApp[] }
  | { type: 'worker'; worker_id: string; online: boolean }
  | { type: 'notification'; user_id: string; notification: unknown }
  | { type: 'plan'; plan_id: string }
  | { type: 'sprint'; project_id: string }
  | { type: 'mark'; user_id: string; session_id: string; pinned: boolean; archived: boolean }

export interface NewSession {
  agent_id: string
  project_id: string
  prompt: string
  task_id?: string
  /** Run on this worker (left out: Scraptron picks). */
  worker_id?: string
  /** The model for this chat (left out: the agent's own). */
  model?: string
  /** Files attached to the first message (`upload` first). */
  uploads?: string[]
}

/** Which chats the history shows. */
export interface HistoryFilter {
  mine?: boolean
  /** One or more of `CHAT_ORIGINS`, with commas between. */
  origin?: string
  agent_id?: string
  project_id?: string
  worker_id?: string
  /** Whose chats. */
  user_id?: string
  /** One or more statuses, with commas between. */
  status?: string
  /** The archived ones instead of the others. */
  archived?: boolean
  pinned?: boolean
  q?: string
  /** `next` of the page before. */
  before?: string
  limit?: number
}

/** The machine and model picked for a new chat (left out: Scraptron and the agent decide). */
export interface ChatPicks {
  worker_id?: string
  model?: string
}

export interface SessionFilter {
  agent_id?: string
  project_id?: string
  active?: boolean
}

// ----- CEO Manager -----

export const PlanTaskSchema = z.object({
  id: z.string(),
  title: z.string(),
  description: z.string().default(''),
  status: z.enum(TASK_STATUSES).catch('proposed'),
  assignee_id: z.string().nullable().default(null),
  assignee_name: z.string().nullable().default(null),
  session_id: z.string().nullable().default(null),
  session_status: z.string().nullable().default(null),
  /** Tasks of this plan it waits for. */
  depends_on: z.array(z.string()).default([]),
  /** For the Product Owner's stories: story or subtask, its story, criteria and estimate. */
  kind: z.enum(TASK_KINDS).catch('task'),
  parent_id: z.string().nullable().default(null),
  acceptance: z.array(z.string()).default([]),
  points: z.number().nullable().default(null),
  /** The GitHub issue it came from (`owner/name#12`). */
  source_ref: z.string().default(''),
  /** The manager proposed it as nice to have: it waits for you even when the recommended tasks start. */
  optional: z.boolean().default(false),
})
export type PlanTask = z.infer<typeof PlanTaskSchema>

export const PlanSchema = z.object({
  id: z.string(),
  project_id: z.string(),
  project_name: z.string(),
  pm_session_id: z.string().nullable().default(null),
  request: z.string().default(''),
  summary: z.string().default(''),
  status: z.enum(['pending', 'approved', 'rejected', 'done']).catch('pending'),
  /** `work`: the manager's tasks, which start when approved. `stories`: the Product Owner's, which go to the backlog. */
  kind: z.enum(['work', 'stories']).catch('work'),
  user_name: z.string().nullish(),
  /** You may approve it (manager of its project; missing in local mode: yes). */
  can_decide: z.boolean().optional(),
  created_at: z.string(),
  tasks: z.array(PlanTaskSchema).default([]),
})
export type Plan = z.infer<typeof PlanSchema>

/** Which plans, or which of the manager's changes: every waiting one and the last `PLAN_PAGE` decided. */
export interface PlanFilter {
  status?: Plan['status']
  /** Only those asked for in this chat. */
  session_id?: string
  /** The last decided one of the page before: only the decided ones after it. */
  before?: string
}
export const PLAN_PAGE = 50

export const ManagerInfoSchema = z.object({ agent_id: z.string(), sessions: z.array(SessionSchema).default([]) })
export type ManagerInfo = z.infer<typeof ManagerInfoSchema>

/** A change to the company the manager asked for (hire or remove an agent, delete a team, add an MCP server): it waits for your approval. */
export const ManagerChangeSchema = z.object({
  id: z.string(),
  /** The chat it was asked in (null: that chat is gone). */
  pm_session_id: z.string().nullable().default(null),
  kind: z.enum(['create_agent', 'delete_agent', 'delete_team', 'create_mcp_server', 'archive_project', 'update_project', 'create_issue']).or(z.string()),
  summary: z.string(),
  /** What it would do: for `create_agent`, `agent` holds the new agent's fields. */
  payload: z.record(z.string(), z.unknown()).default({}),
  status: z.enum(['pending', 'approved', 'rejected']).catch('pending'),
  /** What approving it did. */
  result: z.string().default(''),
  created_at: z.string(),
  decided_at: z.string().nullable().default(null),
})
export type ManagerChange = z.infer<typeof ManagerChangeSchema>

export interface PlanDecision {
  task_id: string
  approve: boolean
  assignee_id?: string
}

/** One of your MCP servers: tools for agents beyond files and the shell. Its secrets come back by name only. */
export const MCP_TRANSPORTS = ['stdio', 'http'] as const
export const McpServerSchema = z.object({
  id: z.string(),
  name: z.string(),
  transport: z.enum(MCP_TRANSPORTS).catch('stdio'),
  command: z.string().default(''),
  args: z.array(z.string()).default([]),
  url: z.string().default(''),
  secret_names: z.array(z.string()).default([]),
  notes: z.string().default(''),
  agent_ids: z.array(z.string()).default([]),
  team_ids: z.array(z.string()).default([]),
  project_ids: z.array(z.string()).default([]),
})
export type McpServer = z.infer<typeof McpServerSchema>
export interface McpServerInput {
  name?: string
  transport?: McpServer['transport']
  command?: string
  args?: string[]
  url?: string
  /** Values to set; `null` removes one; left out, the others stay. */
  secrets?: Record<string, string | null>
  notes?: string
}
export interface McpUses {
  agent_ids: string[]
  team_ids: string[]
  project_ids: string[]
}

/** One of your skills: instructions (and small files) an agent uses for one kind of work. */
export const SkillSchema = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string(),
  body: z.string().default(''),
  files: z.record(z.string(), z.string()).default({}),
  version: z.number().default(1),
  agent_ids: z.array(z.string()).default([]),
  team_ids: z.array(z.string()).default([]),
  project_ids: z.array(z.string()).default([]),
})
export type Skill = z.infer<typeof SkillSchema>
export interface SkillInput {
  name?: string
  description?: string
  body?: string
  files?: Record<string, string>
  /** A whole SKILL.md, as brought in: its front matter gives the name and description. */
  skill_md?: string
}

export * from './people'

/** Another login for a tool on one of your workers (a work and a personal Claude Code account, say). */
export const WorkerAccountSchema = z.object({
  id: z.string(),
  worker_id: z.string(),
  worker_name: z.string().default(''),
  tool: z.enum(PROVIDERS).catch('claude'),
  label: z.string(),
  email: z.string().default(''),
  status: z.enum(['signing_in', 'ready', 'signed_out', 'removing']).catch('signed_out'),
})
export type WorkerAccount = z.infer<typeof WorkerAccountSchema>

/** What the person needs to finish a sign-in: the tool's page, and Codex's device code (Claude Code and
 * Antigravity CLI take a code the page shows instead, pasted back). */
export const AccountPromptSchema = z.object({ url: z.string().default(''), code: z.string().default(''), error: z.string().default('') })
export type AccountPrompt = z.infer<typeof AccountPromptSchema>

/** The account a project's agents run on, per tool (null: the tool's usual login on any worker). */
export const ProjectAccountsSchema = z.object({
  claude: WorkerAccountSchema.nullable().default(null),
  codex: WorkerAccountSchema.nullable().default(null),
  gemini: WorkerAccountSchema.nullable().default(null),
  antigravity: WorkerAccountSchema.nullable().default(null),
})
export type ProjectAccounts = z.infer<typeof ProjectAccountsSchema>
