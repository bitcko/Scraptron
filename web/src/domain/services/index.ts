// Pure domain rules (no React, no I/O): board grouping, form checks, display helpers.
import { PROVIDERS, TOOL_INFO, type Provider } from '../models'
import type { Agent, LiveEvent, LocalServer, Worker, Priority, Project, Session, SessionDetail, Task, TaskStatus, Team } from '../models'
import { matchesSearch } from './search'

// ----- tasks -----

/** Board columns, left to right. Rejected and failed tasks show in their own trailing column only when present. */
export const BOARD_COLUMNS: readonly TaskStatus[] = ['backlog', 'proposed', 'approved', 'queued', 'running', 'review', 'done']
export const CLOSED_COLUMNS: readonly TaskStatus[] = ['rejected', 'failed']

const PRIORITY_ORDER: Record<Priority, number> = { high: 0, normal: 1, low: 2 }

/** High priority first, then newest. */
/** Board order: the place each card was put in its column, then newest first. */
export function sortTasks(tasks: readonly Task[]): Task[] {
  return [...tasks].sort((a, b) => a.position - b.position || b.created_at.localeCompare(a.created_at))
}

/** By urgency: high priority first, then newest (lists and lanes that ignore board order). */
export function byPriority(tasks: readonly Task[]): Task[] {
  return [...tasks].sort((a, b) => PRIORITY_ORDER[a.priority] - PRIORITY_ORDER[b.priority] || b.created_at.localeCompare(a.created_at))
}

/** Where a card lands among `column` (already without it) at `index`: the ids of the cards above and below. */
export function neighbours(column: readonly Task[], index: number): { before?: string; after?: string } {
  return { before: column[index - 1]?.id, after: column[index]?.id }
}

export function groupTasksByStatus(tasks: readonly Task[]): { status: TaskStatus; tasks: Task[] }[] {
  const columns = [...BOARD_COLUMNS, ...CLOSED_COLUMNS.filter((s) => tasks.some((t) => t.status === s))]
  return columns.map((status) => ({ status, tasks: sortTasks(tasks.filter((t) => t.status === status)) }))
}

export const isOpenTask = (t: Task) => t.status !== 'done' && t.status !== 'rejected'

/** Which kinds may hold which: an epic holds stories and tasks; a story or a task holds subtasks. */
export function mayHold(parent: string, child: string): boolean {
  return (parent === 'epic' && (child === 'story' || child === 'task')) || ((parent === 'story' || parent === 'task') && child === 'subtask')
}

/** Acceptance criteria from a text box: one per line, empty lines dropped. */
export function criteriaOf(text: string): string[] {
  return text.split('\n').map((l) => l.trim().replace(/^([-*+]|\d+[.)])(\s+|$)(\[[ xX]\]\s+)?/, '').trim()).filter(Boolean)
}

// ----- agents and teams -----

/** The words of a name, without brackets, slashes or other marks ("Bea (Business analyst)" → Bea, Business, analyst). */
function nameWords(name: string): string[] {
  return name.split(/[^\p{L}\p{N}]+/u).filter(Boolean)
}

/** Two letters for an agent's avatar, from the first two words ("backend-dev" → BD, "Uma (UX/UI)" → UU). */
export function initials(name: string): string {
  return (
    nameWords(name)
      .slice(0, 2)
      .map((w) => w[0]!.toUpperCase())
      .join('') || '?'
  )
}

/** Initials for a person, from the first and last word ("Sara Nasser" → SN). */
export function personInitials(name: string): string {
  const words = nameWords(name)
  if (!words.length) return '?'
  return (words[0]![0]! + (words.length > 1 ? words[words.length - 1]![0]! : '')).toUpperCase()
}

/** Agents grouped under each team (an agent can be in several), plus the ones in no team. */
export function agentsByTeam(teams: readonly Team[], agents: readonly Agent[]): { team: Team | null; agents: Agent[] }[] {
  const groups = teams.map((team) => ({ team, agents: agents.filter((a) => team.member_ids.includes(a.id)) }))
  const loose = agents.filter((a) => !teams.some((t) => t.member_ids.includes(a.id)))
  return loose.length ? [...groups, { team: null, agents: loose }] : groups
}

/** Agents who can take a task in this project: the project's agents and its teams' members; everyone when none are set. */
export function assignableAgents(project: Project | undefined, teams: readonly Team[], agents: readonly Agent[]): Agent[] {
  if (!project) return [...agents]
  const ids = new Set(project.agent_ids)
  for (const t of teams) if (project.team_ids.includes(t.id)) t.member_ids.forEach((id) => ids.add(id))
  return ids.size ? agents.filter((a) => ids.has(a.id)) : [...agents]
}

// ----- form checks (mirror the server's rules; return an i18n key or null) -----

export function checkName(v: string): string | null {
  const s = v.trim()
  if (!s) return 'required'
  if ([...s].length > 120) return 'tooLong'
  return null
}

/** A GitHub issue's title: one line, 256 characters at most. */
export function checkIssueTitle(v: string): string | null {
  const s = v.trim()
  if (!s) return 'required'
  return [...s].length > 256 ? 'issueTitle' : null
}

/** Labels typed as `bug, ui`: the names, without blanks or repeats. */
export function issueLabels(v: string): string[] {
  const out: string[] = []
  for (const l of v.split(',').map((x) => x.trim()).filter(Boolean)) if (!out.some((x) => x.toLowerCase() === l.toLowerCase())) out.push(l)
  return out
}

/** At most 10 labels, each 50 characters at most. */
export function checkIssueLabels(v: string): string | null {
  const ls = issueLabels(v)
  return ls.length > 10 || ls.some((l) => [...l].length > 50) ? 'issueLabels' : null
}

export function checkAgentName(v: string): string | null {
  const base = checkName(v)
  if (base) return base
  return /^[A-Za-z0-9][A-Za-z0-9_.: -]{0,79}$/.test(v.trim()) ? null : 'agentName'
}

export function checkRepo(v: string): string | null {
  const s = v.trim()
  if (!s) return null
  const okStart = /^(https:\/\/|ssh:\/\/|git@|\/|~\/)/.test(s)
  return okStart && !/\s/.test(s) && s.length <= 500 ? null : 'repo'
}

/** A repository given as a folder on a machine rather than a URL (the server's `is_local_path`). */
export function isLocalRepo(v: string): boolean {
  return /^(\/|~\/)/.test(v.trim())
}

/** A full folder path on a machine (`/…` or `~/…`). */
export function checkFolder(v: string): string | null {
  const s = v.trim()
  if (!s) return 'folderRequired'
  return /^(\/|~\/)/.test(s) && !s.split('/').includes('..') && ![...s].some((c) => c.charCodeAt(0) < 0x20) && s.length <= 500 ? null : 'folder'
}

/** Agents can work in it: a git project once it has a repository, a project without git always. */
export function hasWorkspace(p: { workspace_kind?: string; repo_url: string }): boolean {
  return (p.workspace_kind ?? 'git') !== 'git' || !!p.repo_url
}

export function checkBranch(v: string): string | null {
  const s = v.trim()
  return /^[A-Za-z0-9/._-]{1,100}$/.test(s) && !s.startsWith('-') && !s.includes('..') ? null : 'branch'
}

export function checkColor(v: string): string | null {
  return /^#[0-9a-fA-F]{6}$/.test(v.trim()) ? null : 'color'
}

/** A plausible email address (the server checks it for real); 'email' names the error. */
export function checkEmail(v: string): string | null {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.trim()) ? null : 'email'
}

export function checkModel(v: string): string | null {
  const s = v.trim()
  return !s || (/^[A-Za-z0-9][A-Za-z0-9._:[\]-]*$/.test(s) && s.length <= 80) ? null : 'model'
}

/** A local model name as Ollama or LM Studio give it (qwen3:8b, hf.co/org/model:Q4_K_M); 'localModel' names the error. */
export function checkLocalModel(v: string): string | null {
  const s = v.trim()
  return /^[A-Za-z0-9._:/@][A-Za-z0-9._:/@-]*$/.test(s) && s.length <= 120 ? null : 'localModel'
}

/** The models `tool` offers on any of these workers, the ones they list first, else the ones known without asking. */
export function toolModels(workers: readonly Worker[], tool: Provider): string[] {
  const found: string[] = []
  for (const w of workers) for (const m of w.tools.models?.[tool] ?? []) if (!found.includes(m)) found.push(m)
  return found.length ? found : [...TOOL_INFO[tool].models]
}

/** The models `server` has on any of these workers, with the machines that have each, by name. */
export function localModels(workers: readonly Worker[], server: LocalServer): { name: string; workers: string[] }[] {
  const found = new Map<string, string[]>()
  for (const w of workers) {
    for (const m of w.tools.local ?? []) {
      if (m.provider !== server) continue
      found.set(m.name, [...(found.get(m.name) ?? []), w.name])
    }
  }
  return [...found].map(([name, ws]) => ({ name, workers: ws })).sort((a, b) => a.name.localeCompare(b.name))
}

// ----- sessions, live events, office -----

/** The name people see: the person name when set, else the agent id. */
export const displayName = (a: Pick<Agent, 'name' | 'display_name'>) => a.display_name.trim() || a.name

/** The role to show beside an agent's name; empty when it only repeats the name (CEO Manager). */
export const roleOf = (a: Pick<Agent, 'name' | 'display_name' | 'role'>) => {
  // The assistants' roles go on with what they do ("CEO Manager · plans and assigns work"): the first part is the role.
  const role = (a.role ?? '').split(' · ')[0].trim()
  return role.toLowerCase() === displayName(a).toLowerCase() ? '' : role
}

/** "Sara · Frontend dev", for places that take text only (`AgentName` draws it). */
export const nameWithRole = (a: Pick<Agent, 'name' | 'display_name' | 'role'>) => [displayName(a), roleOf(a)].filter(Boolean).join(' · ')

const FIRST_NAMES = ['Sara', 'Omar', 'Lina', 'Yusuf', 'Maya', 'Adam', 'Noor', 'Karim', 'Leila', 'Sami', 'Hana', 'Zaid', 'Rania', 'Tariq', 'Dina', 'Faris', 'Mona', 'Rami', 'Layla', 'Jad']
/** A person name not used yet (cycles through a list). */
export function suggestName(used: readonly string[]): string {
  const free = FIRST_NAMES.filter((n) => !used.includes(n))
  return free[0] ?? `${FIRST_NAMES[used.length % FIRST_NAMES.length]} ${used.length + 1}`
}

export const isActiveSession = (s: Pick<Session, 'status'>) => s.status === 'starting' || s.status === 'running'

/** Applies a live event to an open session (messages arrive saved; deltas fill `live` until the text block is saved). */
export function reduceSession(d: SessionDetail, e: LiveEvent): SessionDetail {
  if (e.type === 'session' && e.session.id === d.id) return { ...d, ...e.session, live: isActiveSession(e.session) ? d.live : '' }
  if (e.type === 'delta' && e.session_id === d.id) return { ...d, live: d.live + e.text }
  if (e.type === 'queue' && e.session_id === d.id) return { ...d, queued: e.queued }
  if (e.type === 'apps' && e.session_id === d.id) return { ...d, apps: e.apps }
  if (e.type === 'mark' && e.session_id === d.id) return { ...d, pinned: e.pinned, archived: e.archived }
  if (e.type === 'message' && e.session_id === d.id) {
    if (d.messages.some((m) => m.id === e.message.id)) return d
    return { ...d, messages: [...d.messages, e.message], live: e.message.role === 'assistant' ? '' : d.live }
  }
  return d
}

/** What each agent is doing right now (from active sessions), for desks and lists. */
export function workingAgents(sessions: readonly Session[]): Map<string, { count: number; title: string; project: string; sessionId: string }> {
  const out = new Map<string, { count: number; title: string; project: string; sessionId: string }>()
  for (const s of sessions) {
    if (!isActiveSession(s)) continue
    const cur = out.get(s.agent_id)
    out.set(s.agent_id, { count: (cur?.count ?? 0) + 1, title: cur?.title ?? s.title, project: cur?.project ?? s.project_name, sessionId: cur?.sessionId ?? s.id })
  }
  return out
}

export interface OfficeRoom {
  id: string
  name: string
  color: string
  agents: Agent[]
}

/**
 * Rooms for the office. For a project: its teams, plus a room for agents assigned to it directly.
 * Without a project: every team, plus a room for agents in no team. Each agent sits in one room only.
 */
export function officeRooms(teams: readonly Team[], agents: readonly Agent[], project?: Project, withOthers = false): OfficeRoom[] {
  const seated = new Set<string>()
  const rooms: OfficeRoom[] = []
  const take = (ids: readonly string[]) => agents.filter((a) => ids.includes(a.id) && !seated.has(a.id) && seated.add(a.id))
  for (const t of teams) {
    if (project && !project.team_ids.includes(t.id)) continue
    const members = take(t.member_ids)
    if (members.length) rooms.push({ id: t.id, name: t.name, color: t.color, agents: members })
  }
  const rest = project ? take(project.agent_ids) : agents.filter((a) => !seated.has(a.id))
  if (rest.length) rooms.push({ id: 'other', name: project ? 'Project crew' : 'Open space', color: '#64748b', agents: rest })
  const others = project && withOthers ? agents.filter((a) => !seated.has(a.id)) : []
  if (others.length) rooms.push({ id: 'others', name: 'Others', color: '#94a3b8', agents: others })
  return rooms
}

/** Is this agent mine to change? Only its owner edits or deletes it (no owner known: assume so, as older servers). */
export const ownsAgent = (a: { owner_id?: string | null }, me: { id: string } | null) => !a.owner_id || !me || a.owner_id === me.id

/** May I run agents on this worker without a share? (Older servers only say `mine`.) */
export const isOwnWorker = (w: { own?: boolean; mine?: boolean }) => w.own ?? w.mine !== false

/** Whose project this is, when it isn't yours (a workspace or project you were let into); null for your own. */
export function projectOwnerLabel(p: { owner_id?: string | null; owner_name?: string | null }, meId: string | null | undefined): string | null {
  if (!p.owner_id || !meId || p.owner_id === meId) return null
  return p.owner_name?.trim() || '?'
}

/** Tools a worker can run for me: installed there, and (on someone else's worker) allowed by the share. */
export function workerTools(w: Worker): Provider[] {
  return PROVIDERS.filter((t) => !!w.tools[t] && (isOwnWorker(w) || (w.share?.access === 'run' && w.share.providers.includes(t))))
}

/** Workers I may start agents on for this project (null: a project not made yet). */
export function usableWorkers(workers: readonly Worker[], projectId: string | null): Worker[] {
  return workers.filter((w) => isOwnWorker(w) || (w.share?.access === 'run' && (w.share.project_ids === null || (!!projectId && w.share.project_ids.includes(projectId)))))
}

/** What a decision on a plan led to, for the message after it. */
/** What a task in review still lacks in git, as a `Tasks.work.*` key; null when nothing (or not known). */
export function workWarning(t: { status: string; work: { commits: number; dirty: boolean; pushed: boolean | null } | null }): 'nothing' | 'uncommitted' | 'notPushed' | null {
  const w = t.work
  if (t.status !== 'review' || !w) return null
  if (w.dirty) return 'uncommitted'
  if (w.commits === 0) return 'nothing'
  return w.pushed === false ? 'notPushed' : null
}

/** Titles for a sentence: “A”, “B” and “C”. */
export function quoted(titles: readonly string[]): string {
  const q = titles.map((x) => `“${x}”`)
  return q.length < 2 ? (q[0] ?? '') : `${q.slice(0, -1).join(', ')} and ${q.at(-1)}`
}

/** `after`: queued behind other tasks of the plan; `waiting`: queued for a worker with room. */
export function planOutcome(p: { status: string; tasks: readonly { status: string; depends_on?: readonly string[] }[] }) {
  const queued = p.tasks.filter((t) => t.status === 'queued')
  const started = p.tasks.filter((t) => t.status === 'running').length
  const after = queued.filter((t) => t.depends_on?.length).length
  const waiting = queued.length - after
  const key =
    p.status === 'rejected' ? 'rejected'
    : p.status === 'pending' ? 'partly'
    : after && waiting ? 'startedAfterWaiting'
    : after ? 'startedAfter'
    : waiting ? 'startedWaiting'
    : 'started'
  return { key, started, waiting, after } as const
}

/** Whether a plan fits what was typed in the CEO page's search: its summary, request, project, who asked, and its
 *  tasks (title, brief, agent). */
export function planMatches(query: string, p: { summary: string; request: string; project_name: string; user_name?: string | null; tasks: readonly { title: string; description: string; assignee_name: string | null }[] }): boolean {
  return matchesSearch(query, p.summary, p.request, p.project_name, p.user_name, ...p.tasks.flatMap((t) => [t.title, t.description, t.assignee_name]))
}

/** How far a plan got: its finished tasks out of all of them. */
export function planProgress(p: { tasks: readonly { status: string }[] }): { done: number; total: number } {
  return { done: p.tasks.filter((t) => t.status === 'done').length, total: p.tasks.length }
}

export type WorkerTool = Provider | 'git'

/** The tools a worker reported missing, in the order the card lists them. Empty until it has connected once
 *  (no `os` yet: nothing is known). */
export function missingTools(w: { os: string; tools: Partial<Record<WorkerTool, string | null>> }): WorkerTool[] {
  if (!w.os) return []
  return [...PROVIDERS.filter((p) => TOOL_INFO[p].expected), 'git' as const].filter((t) => !w.tools[t])
}

/** How to install a tool on a worker's system (`os` as the worker reports it: macos, linux, windows). Codex
 *  needs Node.js; Linux's git line is for Debian and Ubuntu. */
export function installCommand(tool: WorkerTool, os: string): string {
  const windows = os === 'windows'
  switch (tool) {
    case 'claude':
      return windows ? 'irm https://claude.ai/install.ps1 | iex' : 'curl -fsSL https://claude.ai/install.sh | bash'
    case 'codex':
      return 'npm install -g @openai/codex'
    case 'gemini':
      return 'npm install -g @google/gemini-cli'
    case 'antigravity':
      return windows ? 'irm https://antigravity.google/cli/install.ps1 | iex' : 'curl -fsSL https://antigravity.google/cli/install.sh | bash'
    case 'git':
      return windows ? 'winget install --id Git.Git -e' : os === 'macos' ? 'xcode-select --install' : 'sudo apt install -y git'
  }
}

export * from './templates'
export * from './speech'
export * from './search'
export * from './agent-status'
export * from './due'

/** A GitHub issue's page, from a source_ref like `owner/repo#42`. */
export function issueUrl(t: Pick<Task, 'source' | 'source_ref'>): string | null {
  const m = t.source === 'github' ? /^([\w.-]+\/[\w.-]+)#(\d+)$/.exec(t.source_ref) : null
  return m ? `https://github.com/${m[1]}/issues/${m[2]}` : null
}

/** May change the team: its owner (local mode: always). Admins don't change other people's teams. */
export function canEditTeam(team: Team, me: { id: string; role: string } | null) {
  return !me || !team.owner_id || team.owner_id === me.id
}
