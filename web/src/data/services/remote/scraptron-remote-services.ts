// Raw API calls (JSON in, unknown out). Repositories parse the results.
import type { HttpClient } from '@/data/http/http-client'
import type { ChatMarks, ChatPicks, HistoryFilter, PlanFilter, ActivityFilter, AssistantKind, AgentInput, NewSession, PlanDecision, ProjectInput, SessionFilter, TaskFilter, TaskInput, TaskMove, TeamInput, WorkerInput } from '@/domain/models'

const query = (q: object) => {
  const p = new URLSearchParams()
  for (const [k, v] of Object.entries(q)) if (v !== undefined && v !== null && v !== '') p.set(k, String(v))
  const s = p.toString()
  return s ? `?${s}` : ''
}

export class ProjectRemoteService {
  private readonly http: HttpClient
  constructor(http: HttpClient) {
    this.http = http
  }
  list = () => this.http.request('GET', '/projects')
  get = (id: string) => this.http.request('GET', `/projects/${id}`)
  create = (b: ProjectInput) => this.http.request('POST', '/projects', b)
  update = (id: string, b: ProjectInput) => this.http.request('PATCH', `/projects/${id}`, b)
  remove = (id: string) => this.http.request('DELETE', `/projects/${id}`)
  setTeam = (id: string, teamId: string, on: boolean) => this.http.request(on ? 'PUT' : 'DELETE', `/projects/${id}/teams/${teamId}`, on ? {} : undefined)
  setAgent = (id: string, agentId: string, on: boolean) => this.http.request(on ? 'PUT' : 'DELETE', `/projects/${id}/agents/${agentId}`, on ? {} : undefined)
  linkRepo = (id: string, b: object) => this.http.request('POST', `/projects/${id}/link-repo`, b)
  sprints = (id: string) => this.http.request('GET', `/projects/${id}/sprints`)
  decideSprint = (sid: string, b: object) => this.http.request('POST', `/sprints/${sid}/decide`, b)
  closeSprint = (sid: string) => this.http.request('POST', `/sprints/${sid}/close`, {})
  startRetro = (sid: string) => this.http.request('POST', `/sprints/${sid}/retro`, {})
  schedules = (id: string) => this.http.request('GET', `/projects/${id}/schedules`)
  addSchedule = (id: string, b: object) => this.http.request('POST', `/projects/${id}/schedules`, b)
  setSchedule = (sid: string, enabled: boolean) => this.http.request('PATCH', `/schedules/${sid}`, { enabled })
  removeSchedule = (sid: string) => this.http.request('DELETE', `/schedules/${sid}`)
  files = (id: string, path: string, read: boolean) => this.http.request('GET', `/projects/${id}/files${query({ path, read: read ? 'true' : undefined })}`)
  issues = (id: string, f: Record<string, string | undefined>) => this.http.request('GET', `/projects/${id}/issues${query(f)}`)
  importIssues = (id: string, b: object) => this.http.request('POST', `/projects/${id}/issues/import`, b)
  createIssue = (id: string, b: object) => this.http.request('POST', `/projects/${id}/issues`, b)
}

export class TeamRemoteService {
  private readonly http: HttpClient
  constructor(http: HttpClient) {
    this.http = http
  }
  list = () => this.http.request('GET', '/teams')
  create = (b: TeamInput) => this.http.request('POST', '/teams', b)
  update = (id: string, b: TeamInput) => this.http.request('PATCH', `/teams/${id}`, b)
  remove = (id: string) => this.http.request('DELETE', `/teams/${id}`)
  setMember = (id: string, agentId: string, on: boolean) => this.http.request(on ? 'PUT' : 'DELETE', `/teams/${id}/members/${agentId}`, on ? {} : undefined)
  setMemberRole = (id: string, agentId: string, role: string) => this.http.request('PUT', `/teams/${id}/members/${agentId}`, { role })
}

export class AgentRemoteService {
  private readonly http: HttpClient
  constructor(http: HttpClient) {
    this.http = http
  }
  list = () => this.http.request('GET', '/agents')
  mcpServers = () => this.http.request('GET', '/mcp-servers')
  skills = () => this.http.request('GET', '/skills')
  saveSkill = (id: string | null, b: object) => (id ? this.http.request('PATCH', `/skills/${id}`, b) : this.http.request('POST', '/skills', b))
  deleteSkill = (id: string) => this.http.request('DELETE', `/skills/${id}`)
  setSkillUses = (id: string, b: object) => this.http.request('PUT', `/skills/${id}/uses`, b)
  saveMcpServer = (id: string | null, b: object) => (id ? this.http.request('PATCH', `/mcp-servers/${id}`, b) : this.http.request('POST', '/mcp-servers', b))
  deleteMcpServer = (id: string) => this.http.request('DELETE', `/mcp-servers/${id}`)
  setMcpUses = (id: string, b: object) => this.http.request('PUT', `/mcp-servers/${id}/uses`, b)
  get = (id: string) => this.http.request('GET', `/agents/${id}`)
  create = (b: AgentInput) => this.http.request('POST', '/agents', b)
  update = (id: string, b: AgentInput) => this.http.request('PATCH', `/agents/${id}`, b)
  remove = (id: string) => this.http.request('DELETE', `/agents/${id}`)
  permissions = () => this.http.request('GET', '/permissions')
  setPermissions = (id: string, b: object) => this.http.request('PATCH', `/permissions/${id}`, b)
  importAgents = (workerId: string, tool: string) => this.http.request('POST', '/agents/import', { worker_id: workerId, tool })
}

export class TaskRemoteService {
  private readonly http: HttpClient
  constructor(http: HttpClient) {
    this.http = http
  }
  list = (f: TaskFilter = {}) => this.http.request('GET', `/tasks${query(f)}`)
  create = (b: TaskInput) => this.http.request('POST', '/tasks', b)
  update = (id: string, b: TaskInput) => this.http.request('PATCH', `/tasks/${id}`, b)
  remove = (id: string) => this.http.request('DELETE', `/tasks/${id}`)
  start = (id: string) => this.http.request('POST', `/tasks/${id}/start`, {})
  move = (id: string, m: TaskMove) => this.http.request('POST', `/tasks/${id}/move`, m)
  accept = (id: string, merge: boolean) => this.http.request('POST', `/tasks/${id}/accept`, { merge })
  requestChanges = (id: string, comment: string) => this.http.request('POST', `/tasks/${id}/changes`, { comment })
  reviewAgain = (id: string) => this.http.request('POST', `/tasks/${id}/review`, {})
}

export class DashboardRemoteService {
  private readonly http: HttpClient
  constructor(http: HttpClient) {
    this.http = http
  }
  get = () => this.http.request('GET', '/dashboard')
  activity = (f: ActivityFilter = {}) => this.http.request('GET', `/activity${query(f)}`)
}

export class SessionRemoteService {
  private readonly http: HttpClient
  constructor(http: HttpClient) {
    this.http = http
  }
  list = (f: SessionFilter = {}) => this.http.request('GET', `/sessions${query(f)}`)
  get = (id: string) => this.http.request('GET', `/sessions/${id}`)
  history = (f: HistoryFilter = {}) => this.http.request('GET', `/sessions/history${query(f)}`)
  filters = (project_id: string) => this.http.request('GET', `/sessions/filters${query({ project_id })}`)
  options = (agent_id: string, project_id?: string, model?: string) => this.http.request('GET', `/sessions/options${query({ agent_id, project_id, model })}`)
  update = (id: string, b: { title?: string; model?: string | null }) => this.http.request('PATCH', `/sessions/${id}`, b)
  mark = (id: string, b: Partial<ChatMarks>) => this.http.request('PUT', `/sessions/${id}/mark`, b)
  start = (b: NewSession) => this.http.request('POST', '/sessions', b)
  send = (id: string, prompt: string, uploads: string[] = []) => this.http.request('POST', `/sessions/${id}/messages`, uploads.length ? { prompt, uploads } : { prompt })
  upload = (file: File, sessionId?: string) => {
    const q = new URLSearchParams({ name: file.name })
    if (sessionId) q.set('session', sessionId)
    // As plain bytes: the server decides the type from the name.
    return this.http.request('POST', `/uploads?${q}`, new Blob([file], { type: 'application/octet-stream' }))
  }
  removeUpload = (id: string) => this.http.request('DELETE', `/uploads/${encodeURIComponent(id)}`)
  stop = (id: string) => this.http.request('POST', `/sessions/${id}/stop`, {})
  sendQueued = (id: string) => this.http.request('POST', `/sessions/${id}/queue/send`, {})
  stopApp = (id: string, app: string) => this.http.request('POST', `/sessions/${id}/apps/${encodeURIComponent(app)}/stop`, {})
  removeQueued = (id: string, q: number) => this.http.request('DELETE', `/sessions/${id}/queue/${q}`)
  diff = (id: string) => this.http.request('GET', `/sessions/${id}/diff`)
  merge = (id: string) => this.http.request('POST', `/sessions/${id}/merge`, {})
  pullRequest = (id: string) => this.http.request('POST', `/sessions/${id}/pull-request`, {})
  undo = (id: string) => this.http.request('POST', `/sessions/${id}/undo`, {})
  commit = (id: string, message = '') => this.http.request('POST', `/sessions/${id}/commit`, { message })
  speech = (sessionId?: string) => this.http.request('GET', `/speech${sessionId ? `?session=${encodeURIComponent(sessionId)}` : ''}`)
  transcribe = (audio: Blob, sessionId?: string, language?: string) => {
    const q = new URLSearchParams()
    if (sessionId) q.set('session', sessionId)
    if (language) q.set('language', language)
    const qs = q.toString()
    return this.http.request('POST', `/speech/transcribe${qs ? `?${qs}` : ''}`, audio)
  }
}

export class WorkerRemoteService {
  private readonly http: HttpClient
  constructor(http: HttpClient) {
    this.http = http
  }
  list = () => this.http.request('GET', '/workers')
  create = (b: WorkerInput) => this.http.request('POST', '/workers', b)
  update = (id: string, b: WorkerInput) => this.http.request('PATCH', `/workers/${id}`, b)
  rotate = (id: string) => this.http.request('POST', `/workers/${id}/token`, {})
  remove = (id: string) => this.http.request('DELETE', `/workers/${id}`)
  checkRepo = (b: object) => this.http.request('POST', '/repos/check', b)
  browse = (id: string, path: string, hidden: boolean) => this.http.request('GET', `/workers/${id}/files?path=${encodeURIComponent(path)}${hidden ? '&hidden=true' : ''}`)
  network = () => this.http.request('GET', '/workers/network')
  setNetwork = (enabled: boolean, address?: string) => this.http.request('PUT', '/workers/network', address ? { enabled, address } : { enabled })
}

/** Where each of the person's assistants keeps its settings. */
const SETTINGS: Record<AssistantKind, string> = { manager: '/manager/settings', product_owner: '/product-owner/settings', scrum_master: '/scrum-master/settings' }

export class ManagerRemoteService {
  private readonly http: HttpClient
  constructor(http: HttpClient) {
    this.http = http
  }
  info = () => this.http.request('GET', '/manager')
  chat = (prompt: string, session_id?: string, uploads: readonly string[] = [], picks: ChatPicks = {}) =>
    this.http.request('POST', '/manager/chat', { prompt, ...(session_id ? { session_id } : picks), ...(uploads.length ? { uploads } : {}) })
  plans = (f: PlanFilter = {}) => this.http.request('GET', `/plans${query(f)}`)
  decide = (id: string, tasks: PlanDecision[]) => this.http.request('POST', `/plans/${id}/decide`, { tasks })
  changes = (f: PlanFilter = {}) => this.http.request('GET', `/manager/changes${query(f)}`)
  decideChange = (id: string, approve: boolean) => this.http.request('POST', `/manager/changes/${encodeURIComponent(id)}/decide`, { approve })
  settings = (who: AssistantKind = 'manager') => this.http.request('GET', SETTINGS[who])
  productOwner = () => this.http.request('GET', '/product-owner')
  scrumMaster = () => this.http.request('GET', '/scrum-master')
  updateSettings = (b: object, who: AssistantKind = 'manager') => this.http.request('PUT', SETTINGS[who], b)
}

export class MemoryRemoteService {
  private readonly http: HttpClient
  constructor(http: HttpClient) {
    this.http = http
  }
  list = (f: { agent_id?: string; project_id?: string; manager?: boolean }) =>
    this.http.request('GET', `/memory?${new URLSearchParams(Object.entries(f).filter(([, v]) => v !== undefined && v !== false).map(([k, v]) => [k, String(v)])).toString()}`)
  add = (b: object) => this.http.request('POST', '/memory', b)
  edit = (id: string, text: string) => this.http.request('PATCH', `/memory/${id}`, { text })
  remove = (id: string) => this.http.request('DELETE', `/memory/${id}`)
}

export class UsageRemoteService {
  private readonly http: HttpClient
  constructor(http: HttpClient) {
    this.http = http
  }
  report = () => this.http.request('GET', '/usage')
}
