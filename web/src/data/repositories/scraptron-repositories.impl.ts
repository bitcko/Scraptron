// Remote repositories: call the API service, parse with zod, return Result. Never throw.
import { z } from 'zod'
import type { AssistantKind } from '@/domain/models'
import type {
  AgentRemoteService,
  DashboardRemoteService,
  ProjectRemoteService,
  SessionRemoteService,
  WorkerRemoteService,
  ManagerRemoteService,
  MemoryRemoteService,
  TaskRemoteService,
  TeamRemoteService,
  UsageRemoteService,
} from '@/data/services/remote/scraptron-remote-services'
import {
  ChatMarksSchema,
  ChatOptionsSchema,
  ChatFiltersSchema,
  HistoryPageSchema,
  type ChatMarks,
  type ChatPicks,
  type HistoryFilter,
  FolderListingSchema,
  UsageReportSchema,
  ManagerSettingsSchema,
  NoteSchema,
  type NoteFilter,
  ActivitySchema,
  AgentPermissionsSchema, AgentSchema,
  DashboardSchema,
  DiffSchema,
  SessionDetailSchema,
  SpeechInfoSchema,
  AttachmentSchema,
  TranscriptSchema,
  SessionSchema,
  WorkerSchema,
  NewWorkerSchema,
  WorkerNetworkSchema,
  RepoCheckSchema,
  type WorkerInput,
  ManagerInfoSchema,
  PlanSchema,
  ManagerChangeSchema,
  type PlanFilter,
  type PlanDecision,
  type NewSession,
  type SessionFilter,
  ImportResultSchema,
  BranchDoneSchema,
  type AgentTool,
  ProjectSchema,
  TaskSchema,
  ReviewedSchema,
  IssueListSchema,
  OpenedIssueSchema,
  RetroSchema,
  SprintSchema,
  ScheduleSchema,
  type ScheduleInput,
  ProjectFilesSchema,
  ImportedSchema,
  type Issue,
  type IssueFilter,
  type NewIssue,
  MovedSchema,
  type TaskMove,
  TeamSchema,
  type ActivityFilter,
  type AgentInput, type PermissionChange,
  type ProjectInput,
  type TaskFilter,
  type TaskInput,
  type TeamInput,
  McpServerSchema,
  SkillSchema,
  type SkillInput,
  type McpServerInput,
  type McpUses,
} from '@/domain/models'
import type { AgentRepository, DashboardRepository, ProjectRepository, SessionRepository, TaskRepository, TeamRepository, WorkerRepository, ManagerRepository, MemoryRepository, UsageRepository } from '@/domain/repositories'
import { parseWith, toVoid } from './parse'

export class ProjectRepositoryImpl implements ProjectRepository {
  private readonly s: ProjectRemoteService
  constructor(s: ProjectRemoteService) {
    this.s = s
  }
  list = async () => parseWith(await this.s.list(), z.array(ProjectSchema))
  get = async (id: string) => parseWith(await this.s.get(id), ProjectSchema)
  create = async (i: ProjectInput) => parseWith(await this.s.create(i), ProjectSchema)
  update = async (id: string, i: ProjectInput) => parseWith(await this.s.update(id, i), ProjectSchema)
  remove = async (id: string) => toVoid(await this.s.remove(id))
  setTeam = async (id: string, teamId: string, on: boolean) => parseWith(await this.s.setTeam(id, teamId, on), ProjectSchema)
  setAgent = async (id: string, agentId: string, on: boolean) => parseWith(await this.s.setAgent(id, agentId, on), ProjectSchema)
  linkRepo = async (id: string, i: { worker_id: string; owner: string; name: string; private: boolean }) =>
    parseWith(await this.s.linkRepo(id, i), z.object({ url: z.string(), github: z.string() }))
  sprints = async (id: string) => parseWith(await this.s.sprints(id), z.array(SprintSchema))
  decideSprint = async (sid: string, approve: boolean, task_ids?: string[]) => parseWith(await this.s.decideSprint(sid, task_ids ? { approve, task_ids } : { approve }), SprintSchema)
  closeSprint = async (sid: string) => parseWith(await this.s.closeSprint(sid), z.object({ message: z.string() }))
  startRetro = async (sid: string) => parseWith(await this.s.startRetro(sid), RetroSchema)
  schedules = async (id: string) => parseWith(await this.s.schedules(id), z.array(ScheduleSchema))
  addSchedule = async (id: string, i: ScheduleInput) => parseWith(await this.s.addSchedule(id, i), ScheduleSchema)
  setSchedule = async (sid: string, enabled: boolean) => toVoid(await this.s.setSchedule(sid, enabled))
  removeSchedule = async (sid: string) => toVoid(await this.s.removeSchedule(sid))
  files = async (id: string, path: string, read: boolean) => parseWith(await this.s.files(id, path, read), ProjectFilesSchema)
  issues = async (id: string, f: IssueFilter) => parseWith(await this.s.issues(id, { ...f }), IssueListSchema)
  importIssues = async (id: string, i: { repo: string; mode: 'as_is' | 'refine'; issues: Issue[] }) =>
    parseWith(await this.s.importIssues(id, { ...i, issues: i.issues.map(({ imported: _, ...x }) => x) }), ImportedSchema)
  createIssue = async (id: string, i: NewIssue) => parseWith(await this.s.createIssue(id, i), OpenedIssueSchema)
}

export class TeamRepositoryImpl implements TeamRepository {
  private readonly s: TeamRemoteService
  constructor(s: TeamRemoteService) {
    this.s = s
  }
  list = async () => parseWith(await this.s.list(), z.array(TeamSchema))
  create = async (i: TeamInput) => parseWith(await this.s.create(i), TeamSchema)
  update = async (id: string, i: TeamInput) => parseWith(await this.s.update(id, i), TeamSchema)
  remove = async (id: string) => toVoid(await this.s.remove(id))
  setMember = async (id: string, agentId: string, on: boolean) => parseWith(await this.s.setMember(id, agentId, on), TeamSchema)
  setMemberRole = async (id: string, agentId: string, role: string) => parseWith(await this.s.setMemberRole(id, agentId, role), TeamSchema)
}

export class AgentRepositoryImpl implements AgentRepository {
  private readonly s: AgentRemoteService
  constructor(s: AgentRemoteService) {
    this.s = s
  }
  list = async () => parseWith(await this.s.list(), z.array(AgentSchema))
  get = async (id: string) => parseWith(await this.s.get(id), AgentSchema)
  create = async (i: AgentInput) => parseWith(await this.s.create(i), AgentSchema)
  update = async (id: string, i: AgentInput) => parseWith(await this.s.update(id, i), AgentSchema)
  remove = async (id: string) => toVoid(await this.s.remove(id))
  permissions = async () => parseWith(await this.s.permissions(), z.array(AgentPermissionsSchema))
  setPermissions = async (id: string, c: PermissionChange) => parseWith(await this.s.setPermissions(id, c), AgentPermissionsSchema)
  importAgents = async (workerId: string, tool: AgentTool) => parseWith(await this.s.importAgents(workerId, tool), ImportResultSchema)
  mcpServers = async () => parseWith(await this.s.mcpServers(), z.array(McpServerSchema))
  saveMcpServer = async (id: string | null, i: McpServerInput) => parseWith(await this.s.saveMcpServer(id, i), McpServerSchema)
  deleteMcpServer = async (id: string) => toVoid(await this.s.deleteMcpServer(id))
  setMcpUses = async (id: string, u: McpUses) => parseWith(await this.s.setMcpUses(id, u), McpServerSchema)
  skills = async () => parseWith(await this.s.skills(), z.array(SkillSchema))
  saveSkill = async (id: string | null, i: SkillInput) => parseWith(await this.s.saveSkill(id, i), SkillSchema)
  deleteSkill = async (id: string) => toVoid(await this.s.deleteSkill(id))
  setSkillUses = async (id: string, u: McpUses) => parseWith(await this.s.setSkillUses(id, u), SkillSchema)
}

export class TaskRepositoryImpl implements TaskRepository {
  private readonly s: TaskRemoteService
  constructor(s: TaskRemoteService) {
    this.s = s
  }
  list = async (f?: TaskFilter) => parseWith(await this.s.list(f), z.array(TaskSchema))
  create = async (i: TaskInput) => parseWith(await this.s.create(i), TaskSchema)
  update = async (id: string, i: TaskInput) => parseWith(await this.s.update(id, i), TaskSchema)
  remove = async (id: string) => toVoid(await this.s.remove(id))
  start = async (id: string) => parseWith(await this.s.start(id), TaskSchema)
  move = async (id: string, m: TaskMove) => parseWith(await this.s.move(id, m), MovedSchema)
  accept = async (id: string, merge: boolean) => parseWith(await this.s.accept(id, merge), ReviewedSchema)
  requestChanges = async (id: string, comment: string) => parseWith(await this.s.requestChanges(id, comment), ReviewedSchema)
  reviewAgain = async (id: string) => parseWith(await this.s.reviewAgain(id), TaskSchema)
}

export class DashboardRepositoryImpl implements DashboardRepository {
  private readonly s: DashboardRemoteService
  constructor(s: DashboardRemoteService) {
    this.s = s
  }
  get = async () => parseWith(await this.s.get(), DashboardSchema)
  activity = async (f?: ActivityFilter) => parseWith(await this.s.activity(f), z.array(ActivitySchema))
}

export class SessionRepositoryImpl implements SessionRepository {
  private readonly s: SessionRemoteService
  constructor(s: SessionRemoteService) {
    this.s = s
  }
  list = async (f?: SessionFilter) => parseWith(await this.s.list(f), z.array(SessionSchema))
  get = async (id: string) => parseWith(await this.s.get(id), SessionDetailSchema)
  history = async (f?: HistoryFilter) => parseWith(await this.s.history(f), HistoryPageSchema)
  filters = async (projectId: string) => parseWith(await this.s.filters(projectId), ChatFiltersSchema)
  options = async (agentId: string, projectId?: string, model?: string) => parseWith(await this.s.options(agentId, projectId, model), ChatOptionsSchema)
  update = async (id: string, b: { title?: string; model?: string | null }) => parseWith(await this.s.update(id, b), SessionSchema)
  mark = async (id: string, b: Partial<ChatMarks>) => parseWith(await this.s.mark(id, b), ChatMarksSchema)
  start = async (b: NewSession) => parseWith(await this.s.start(b), SessionSchema)
  send = async (id: string, prompt: string, uploads?: string[]) => parseWith(await this.s.send(id, prompt, uploads), SessionSchema)
  upload = async (file: File, sessionId?: string) => parseWith(await this.s.upload(file, sessionId), AttachmentSchema)
  removeUpload = async (id: string) => toVoid(await this.s.removeUpload(id))
  fileUrl = (id: string) => `/api/uploads/${encodeURIComponent(id)}`
  stop = async (id: string) => toVoid(await this.s.stop(id))
  sendQueued = async (id: string) => parseWith(await this.s.sendQueued(id), SessionSchema)
  stopApp = async (id: string, app: string) => toVoid(await this.s.stopApp(id, app))
  pictureUrl = (id: string, picture: string) => `/api/sessions/${encodeURIComponent(id)}/pictures/${encodeURIComponent(picture)}`
  removeQueued = async (id: string, q: number) => toVoid(await this.s.removeQueued(id, q))
  diff = async (id: string) => parseWith(await this.s.diff(id), DiffSchema)
  merge = async (id: string) => parseWith(await this.s.merge(id), BranchDoneSchema)
  pullRequest = async (id: string) => parseWith(await this.s.pullRequest(id), BranchDoneSchema)
  undo = async (id: string) => parseWith(await this.s.undo(id), BranchDoneSchema)
  commit = async (id: string, message?: string) => parseWith(await this.s.commit(id, message), BranchDoneSchema)
  speech = async (sessionId?: string) => parseWith(await this.s.speech(sessionId), SpeechInfoSchema)
  transcribe = async (audio: Blob, sessionId?: string, language?: string) => parseWith(await this.s.transcribe(audio, sessionId, language), TranscriptSchema)
}

export class WorkerRepositoryImpl implements WorkerRepository {
  private readonly s: WorkerRemoteService
  constructor(s: WorkerRemoteService) {
    this.s = s
  }
  list = async () => parseWith(await this.s.list(), z.array(WorkerSchema))
  create = async (i: WorkerInput) => parseWith(await this.s.create(i), NewWorkerSchema)
  update = async (id: string, i: WorkerInput) => parseWith(await this.s.update(id, i), WorkerSchema)
  rotate = async (id: string) => parseWith(await this.s.rotate(id), NewWorkerSchema)
  remove = async (id: string) => toVoid(await this.s.remove(id))
  browse = async (id: string, path: string, hidden = false) => parseWith(await this.s.browse(id, path, hidden), FolderListingSchema)
  checkRepo = async (i: { repo_url: string; branch?: string; worker_id?: string | null; project_id?: string }) =>
    parseWith(await this.s.checkRepo({ repo_url: i.repo_url, ...(i.branch ? { branch: i.branch } : {}), ...(i.worker_id ? { worker_id: i.worker_id } : {}), ...(i.project_id ? { project_id: i.project_id } : {}) }), RepoCheckSchema)
  network = async () => parseWith(await this.s.network(), WorkerNetworkSchema)
  setNetwork = async (enabled: boolean, address?: string) => parseWith(await this.s.setNetwork(enabled, address), WorkerNetworkSchema)
}

export class ManagerRepositoryImpl implements ManagerRepository {
  private readonly s: ManagerRemoteService
  constructor(s: ManagerRemoteService) {
    this.s = s
  }
  info = async () => parseWith(await this.s.info(), ManagerInfoSchema)
  chat = async (prompt: string, sessionId?: string, uploads?: readonly string[], picks?: ChatPicks) => parseWith(await this.s.chat(prompt, sessionId, uploads, picks), SessionSchema)
  plans = async (f?: PlanFilter) => parseWith(await this.s.plans(f), z.array(PlanSchema))
  decide = async (id: string, d: PlanDecision[]) => parseWith(await this.s.decide(id, d), PlanSchema)
  changes = async (f?: PlanFilter) => parseWith(await this.s.changes(f), z.array(ManagerChangeSchema))
  decideChange = async (id: string, approve: boolean) => parseWith(await this.s.decideChange(id, approve), ManagerChangeSchema)
  settings = async (who?: AssistantKind) => parseWith(await this.s.settings(who), ManagerSettingsSchema)
  scrumMaster = async () => parseWith(await this.s.scrumMaster(), z.object({ agent_id: z.string() }))
  productOwner = async () => parseWith(await this.s.productOwner(), z.object({ agent_id: z.string() }))
  updateSettings = async (b: object, who?: AssistantKind) => parseWith(await this.s.updateSettings(b, who), ManagerSettingsSchema)
}

export class MemoryRepositoryImpl implements MemoryRepository {
  private readonly s: MemoryRemoteService
  constructor(s: MemoryRemoteService) {
    this.s = s
  }
  list = async (f: NoteFilter) => parseWith(await this.s.list(f), z.array(NoteSchema))
  add = async (i: NoteFilter & { text: string }) => parseWith(await this.s.add(i), NoteSchema)
  edit = async (id: string, text: string) => parseWith(await this.s.edit(id, text), NoteSchema)
  remove = async (id: string) => toVoid(await this.s.remove(id))
}

export class UsageRepositoryImpl implements UsageRepository {
  readonly demo = false
  private readonly s: UsageRemoteService
  constructor(s: UsageRemoteService) {
    this.s = s
  }
  report = async () => parseWith(await this.s.report(), UsageReportSchema)
}
