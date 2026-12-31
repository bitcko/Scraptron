// Repository contracts (dependency inversion: data/ implements these, features/ consume them).
import type { Result } from '../result'
import type {
  AgentPermissions,
  PermissionChange,
  ChatMarks,
  ChatOptions,
  ChatPicks,
  HistoryFilter,
  ChatFilters,
  HistoryPage,
  AccountPrompt,
  Provider,
  ProjectAccounts,
  WorkerAccount,
  AssistantKind,
  Skill,
  SkillInput,
  McpServer,
  McpServerInput,
  McpUses,
  AccessToken,
  NewAccessToken,
  Activity,
  Backups,
  Health,
  ActivityFilter,
  Agent,
  AgentInput,
  Dashboard,
  Diff,
  LiveEvent,
  NewSession,
  Session,
  SpeechInfo,
  Transcript,
  Attachment,
  SessionDetail,
  SessionFilter,
  Worker,
  WorkerInput,
  DeviceKind,
  NewWorker,
  WorkerNetwork,
  RepoCheck,
  FolderListing,
  NotificationList,
  NotificationQuery,
  Note,
  NoteFilter,
  ManagerSettings,
  ManagerInfo,
  Plan,
  PlanFilter,
  ManagerChange,
  PlanDecision,
  ImportResult,
  BranchDone,
  UsageReport,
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
  AuthStatus,
  Me,
  SetupInput,
  AccountInput,
  User,
  Invite,
  NewInvite,
  InvitePreview,
  AcceptInput,
  Members,
  ProjectRole,
  Shares,
  ShareInput,
  LoginResult,
  TwoFactorStatus,
  TwoFactorSetup,
  ResetRequest,
  DemoRequest,
  NewDemoAccount,
  ResetLink,
  TeamPerson,
  Workspace,
} from '../models'

export interface ProjectRepository {
  list(): Promise<Result<Project[]>>
  get(id: string): Promise<Result<Project>>
  create(input: ProjectInput): Promise<Result<Project>>
  update(id: string, input: ProjectInput): Promise<Result<Project>>
  remove(id: string): Promise<Result<void>>
  setTeam(id: string, teamId: string, on: boolean): Promise<Result<Project>>
  setAgent(id: string, agentId: string, on: boolean): Promise<Result<Project>>
  /** Create a GitHub repository for the project's local folder and push it (on a worker you own). */
  linkRepo(id: string, input: { worker_id: string; owner: string; name: string; private: boolean }): Promise<Result<{ url: string; github: string }>>
  sprints(id: string): Promise<Result<Sprint[]>>
  /** Starts a proposed sprint (with the items kept) or rejects it. */
  decideSprint(sprintId: string, approve: boolean, taskIds?: string[]): Promise<Result<Sprint>>
  /** Closes a running sprint; its retrospective then starts in the Scrum Master's chat. */
  closeSprint(sprintId: string): Promise<Result<{ message: string }>>
  /** Starts a closed sprint's retrospective again (when it waits, or its chat stopped). */
  startRetro(sprintId: string): Promise<Result<Retro>>
  schedules(id: string): Promise<Result<Schedule[]>>
  addSchedule(id: string, input: ScheduleInput): Promise<Result<Schedule>>
  setSchedule(scheduleId: string, enabled: boolean): Promise<Result<void>>
  removeSchedule(scheduleId: string): Promise<Result<void>>
  /** The project's files on its machine: a folder (`read` false) or one file. */
  files(id: string, path: string, read: boolean): Promise<Result<ProjectFiles>>
  /** The project's GitHub issues, listed by a worker with its own `gh`. */
  issues(id: string, filter: IssueFilter): Promise<Result<IssueList>>
  /** Brings issues in: `as_is` (backlog tasks) or `refine` (the Product Owner proposes stories). */
  importIssues(id: string, input: { repo: string; mode: 'as_is' | 'refine'; issues: Issue[] }): Promise<Result<Imported>>
  /** Opens an issue on the project's repository with the person's own `gh` (a machine of theirs). */
  createIssue(id: string, input: NewIssue): Promise<Result<OpenedIssue>>
}

export interface TeamRepository {
  list(): Promise<Result<Team[]>>
  create(input: TeamInput): Promise<Result<Team>>
  update(id: string, input: TeamInput): Promise<Result<Team>>
  remove(id: string): Promise<Result<void>>
  setMember(id: string, agentId: string, on: boolean): Promise<Result<Team>>
  /** What the agent does in this team ("" clears it). */
  setMemberRole(id: string, agentId: string, role: string): Promise<Result<Team>>
}

export interface AgentRepository {
  list(): Promise<Result<Agent[]>>
  get(id: string): Promise<Result<Agent>>
  create(input: AgentInput): Promise<Result<Agent>>
  update(id: string, input: AgentInput): Promise<Result<Agent>>
  remove(id: string): Promise<Result<void>>
  /** What your agents and your three assistants may do, the assistants first. */
  permissions(): Promise<Result<AgentPermissions[]>>
  setPermissions(id: string, change: PermissionChange): Promise<Result<AgentPermissions>>
  /** Reads Claude Code's or Codex's agent folder on one of your own machines and brings them in as your agents. */
  importAgents(workerId: string, tool: AgentTool): Promise<Result<ImportResult>>
  /** Your MCP servers, and where each is used (they go with your own chats there). */
  mcpServers(): Promise<Result<McpServer[]>>
  saveMcpServer(id: string | null, input: McpServerInput): Promise<Result<McpServer>>
  deleteMcpServer(id: string): Promise<Result<void>>
  setMcpUses(id: string, uses: McpUses): Promise<Result<McpServer>>
  /** Your skills, and where each is used (they go with your own chats there). */
  skills(): Promise<Result<Skill[]>>
  saveSkill(id: string | null, input: SkillInput): Promise<Result<Skill>>
  deleteSkill(id: string): Promise<Result<void>>
  setSkillUses(id: string, uses: McpUses): Promise<Result<Skill>>
}

export interface TaskRepository {
  list(filter?: TaskFilter): Promise<Result<Task[]>>
  create(input: TaskInput): Promise<Result<Task>>
  update(id: string, input: TaskInput): Promise<Result<Task>>
  remove(id: string): Promise<Result<void>>
  /** Its agent starts working on it now. */
  start(id: string): Promise<Result<Task>>
  /** A card dragged on the board: what its new column means happens (start, accept, send back…). */
  move(id: string, m: TaskMove): Promise<Result<Moved>>
  /** A task in review is done; with `merge`, its chat's branch is merged first. */
  accept(id: string, merge: boolean): Promise<Result<Reviewed>>
  /** A task in review goes back to its chat with what to change. */
  requestChanges(id: string, comment: string): Promise<Result<Reviewed>>
  /** Its project's reviewer agent looks again, after its review failed. */
  reviewAgain(id: string): Promise<Result<Task>>
}

export interface DashboardRepository {
  get(): Promise<Result<Dashboard>>
  activity(filter?: ActivityFilter): Promise<Result<Activity[]>>
}

export interface SessionRepository {
  list(filter?: SessionFilter): Promise<Result<Session[]>>
  get(id: string): Promise<Result<SessionDetail>>
  /** The chats you may see, the last used first, a page at a time. */
  history(filter?: HistoryFilter): Promise<Result<HistoryPage>>
  /** Whose, which agents' and which workers' chats a project has. */
  filters(projectId: string): Promise<Result<ChatFilters>>
  /** Where a new chat with this agent can run, and on which models (no project: your CEO Manager). */
  options(agentId: string, projectId?: string, model?: string): Promise<Result<ChatOptions>>
  /** A chat's name (for everyone who sees it) and the model it goes on with (null: the agent's own). */
  update(id: string, change: { title?: string; model?: string | null }): Promise<Result<Session>>
  /** Your own pin and archive on a chat. */
  mark(id: string, change: Partial<ChatMarks>): Promise<Result<ChatMarks>>
  start(input: NewSession): Promise<Result<Session>>
  /** The next message, with files uploaded for it (`upload`). */
  send(id: string, prompt: string, uploads?: string[]): Promise<Result<Session>>
  stop(id: string): Promise<Result<void>>
  /** Send the waiting messages now (they wait after a Stop or a failure). */
  sendQueued(id: string): Promise<Result<Session>>
  /** Take a waiting message back. */
  removeQueued(id: string, queuedId: number): Promise<Result<void>>
  /** Ends an app the agent left running (the chat's `apps` say when it is gone). */
  stopApp(id: string, appId: string): Promise<Result<void>>
  /** Where the browser finds a picture the agent took. */
  pictureUrl(id: string, pictureId: string): string
  diff(id: string): Promise<Result<Diff>>
  /** Merges the chat's branch into the project's base branch (refused on conflicts). */
  merge(id: string): Promise<Result<BranchDone>>
  /** Pushes the chat's branch to GitHub and opens a pull request for it. */
  pullRequest(id: string): Promise<Result<BranchDone>>
  /** A project without git: puts its folder back as it was before the chat's last turn. */
  undo(id: string): Promise<Result<BranchDone>>
  /** Commits what the agent left uncommitted on the chat's branch, as you (empty message: the task's title). */
  commit(id: string, message?: string): Promise<Result<BranchDone>>
  /** Keeps a file for your next message (to this chat, when given: only if you may drive it). */
  upload(file: File, sessionId?: string): Promise<Result<Attachment>>
  /** Takes back a file you haven't sent. */
  removeUpload(id: string): Promise<Result<void>>
  /** Where the browser opens an attached file. */
  fileUrl(id: string): string
  /** Which of your machines would turn your speech into text (for this chat, when given). */
  speech(sessionId?: string): Promise<Result<SpeechInfo>>
  /** A WAV recording as text, on one of your machines. `language`: two letters, or empty to find out. */
  transcribe(audio: Blob, sessionId?: string, language?: string): Promise<Result<Transcript>>
}

export interface WorkerRepository {
  list(): Promise<Result<Worker[]>>
  /** Adds a machine; its token comes back once. */
  create(i: WorkerInput): Promise<Result<NewWorker>>
  update(id: string, i: WorkerInput): Promise<Result<Worker>>
  /** A new token; the old one stops working at once. */
  rotate(id: string): Promise<Result<NewWorker>>
  remove(id: string): Promise<Result<void>>
  /** Ask a worker whether it can reach a repository (exists, branch, remote, GitHub CLI). */
  checkRepo(input: { repo_url: string; branch?: string; worker_id?: string | null; project_id?: string }): Promise<Result<RepoCheck>>
  /** A folder on one of your workers, to pick a project's folder (empty path: home). */
  browse(id: string, path: string, hidden?: boolean): Promise<Result<FolderListing>>
  network(): Promise<Result<WorkerNetwork>>
  setNetwork(enabled: boolean, address?: string): Promise<Result<WorkerNetwork>>
}

/** More tool accounts on your own workers, and which one each project runs on. Only a worker's owner sees its accounts. */
export interface AccountRepository {
  list(worker: string): Promise<Result<WorkerAccount[]>>
  mine(): Promise<Result<WorkerAccount[]>>
  /** Starts the tool's own sign-in on the worker (Gemini CLI takes an API key instead). */
  add(worker: string, i: { tool: Provider; label: string; apiKey?: string }): Promise<Result<WorkerAccount>>
  signIn(id: string, apiKey?: string): Promise<Result<WorkerAccount>>
  /** Claude Code's sign-in waits for the code its page shows. */
  sendCode(id: string, code: string): Promise<Result<void>>
  prompt(id: string): Promise<Result<AccountPrompt>>
  signOut(id: string): Promise<Result<void>>
  remove(id: string): Promise<Result<void>>
  project(projectId: string): Promise<Result<ProjectAccounts>>
  setProject(projectId: string, tool: Provider, accountId: string | null): Promise<Result<ProjectAccounts>>
}

/** Server-sent events; returns an unsubscribe function. */
export interface LiveEvents {
  subscribe(onEvent: (e: LiveEvent) => void, onStatus?: (connected: boolean) => void): () => void
}

export interface ManagerRepository {
  info(): Promise<Result<ManagerInfo>>
  /** A new conversation, or the next message in one; `uploads`: files the person attached (`uploadFile`); `picks`: for a new one. */
  chat(prompt: string, sessionId?: string, uploads?: readonly string[], picks?: ChatPicks): Promise<Result<Session>>
  plans(filter?: PlanFilter): Promise<Result<Plan[]>>
  decide(planId: string, decisions: PlanDecision[]): Promise<Result<Plan>>
  /** Your manager's changes to the company (newest first); pending ones wait for you. */
  changes(filter?: PlanFilter): Promise<Result<ManagerChange[]>>
  /** Approves (it is applied now) or rejects a change. */
  decideChange(id: string, approve: boolean): Promise<Result<ManagerChange>>
  /** Your Scrum Master (made on first use): it plans sprints on a project. */
  scrumMaster(): Promise<Result<{ agent_id: string }>>
  /** Your Product Owner (made on first use): it turns features into stories on a project. */
  productOwner(): Promise<Result<{ agent_id: string }>>
  /** Your own assistant's settings: the manager's unless another is named. */
  settings(who?: AssistantKind): Promise<Result<ManagerSettings>>
  updateSettings(s: Partial<Pick<ManagerSettings, 'display_name' | 'model' | 'custom_instructions' | 'tool' | 'local' | 'worker' | 'account' | 'plan_approval'>>, who?: AssistantKind): Promise<Result<ManagerSettings>>
}

/** What agents remember between chats. */
export interface MemoryRepository {
  list(f: NoteFilter): Promise<Result<Note[]>>
  add(i: NoteFilter & { text: string }): Promise<Result<Note>>
  edit(id: string, text: string): Promise<Result<Note>>
  remove(id: string): Promise<Result<void>>
}

/** Signing in and your own account. */
export interface AuthRepository {
  status(): Promise<Result<AuthStatus>>
  /** Creates the owner account (first start, on this Mac only) and signs in. */
  setup(input: SetupInput): Promise<Result<Me>>
  login(email: string, password: string): Promise<Result<LoginResult>>
  /** Second step: a code from the authenticator app, or a recovery code. */
  loginCode(ticket: string, code: string): Promise<Result<Me>>
  twoFactor(): Promise<Result<TwoFactorStatus>>
  startTwoFactor(password: string): Promise<Result<TwoFactorSetup>>
  /** Turns it on; returns the recovery codes (shown once). */
  enableTwoFactor(code: string): Promise<Result<string[]>>
  disableTwoFactor(password: string, code: string): Promise<Result<void>>
  newRecoveryCodes(password: string): Promise<Result<string[]>>
  forgot(email: string): Promise<Result<string>>
  /** Demo server: asks for an account; the link to finish it comes by email. */
  resetPreview(token: string): Promise<Result<{ email: string; name: string }>>
  reset(token: string, password: string): Promise<Result<void>>
  logout(): Promise<Result<void>>
  updateMe(input: AccountInput): Promise<Result<Me>>
}

/** People and sharing: users (admins), invites, project members, worker shares, the app's network access. */
export interface PeopleRepository {
  /** Your personal access tokens (never their secrets). */
  accessTokens(): Promise<Result<AccessToken[]>>
  makeAccessToken(name: string, scope: AccessToken['scope']): Promise<Result<NewAccessToken>>
  revokeAccessToken(id: string): Promise<Result<void>>
  /** The daily backup (admins). */
  backups(): Promise<Result<Backups>>
  setBackups(s: { enabled: boolean; folder: string; keep: number }): Promise<Result<Backups>>
  backupNow(): Promise<Result<{ message: string }>>
  /** Admins: the server's health and its latest errors. */
  health(): Promise<Result<Health>>
  clearErrors(): Promise<Result<void>>
  users(): Promise<Result<User[]>>
  setUserRole(id: string, role: 'admin' | 'member'): Promise<Result<User>>
  removeUser(id: string): Promise<Result<void>>
  accountInvites(): Promise<Result<Invite[]>>
  inviteAccount(email: string): Promise<Result<NewInvite>>
  cancelInvite(id: string): Promise<Result<void>>
  /** What an invite link is for (no sign-in needed). */
  preview(token: string): Promise<Result<InvitePreview>>
  accept(token: string, input: AcceptInput): Promise<Result<{ kind: string; target_id: string | null }>>

  members(projectId: string): Promise<Result<Members>>
  inviteMember(projectId: string, email: string, role: ProjectRole): Promise<Result<NewInvite>>
  setMemberRole(projectId: string, userId: string, role: ProjectRole): Promise<Result<void>>
  removeMember(projectId: string, userId: string): Promise<Result<void>>

  /** Your workspace: people with one role over all your projects. */
  workspace(): Promise<Result<Workspace>>
  inviteToWorkspace(email: string, role: ProjectRole): Promise<Result<NewInvite>>
  setWorkspaceRole(userId: string, role: ProjectRole): Promise<Result<void>>
  removeFromWorkspace(userId: string): Promise<Result<void>>
  leaveWorkspace(ownerId: string): Promise<Result<void>>

  shares(workerId: string): Promise<Result<Shares>>
  inviteShare(workerId: string, email: string, share: ShareInput): Promise<Result<NewInvite>>
  updateShare(workerId: string, userId: string, share: ShareInput): Promise<Result<void>>
  removeShare(workerId: string, userId: string): Promise<Result<void>>

  /** Admins: what visitors wrote in the contact form; on a demo server, a demo account made from one. */
  demoRequests(): Promise<Result<DemoRequest[]>>
  makeDemoAccount(id: string): Promise<Result<NewDemoAccount>>
  declineDemoRequest(id: string): Promise<Result<DemoRequest>>
  resetRequests(): Promise<Result<ResetRequest[]>>
  makeResetLink(userId: string): Promise<Result<ResetLink>>
  /** Admins: turn off someone's two-factor sign-in (lost phone). */
  disableTwoFactorFor(userId: string): Promise<Result<void>>

  teamPeople(teamId: string): Promise<Result<TeamPerson[]>>
  addTeamPerson(teamId: string, email: string, role: ProjectRole): Promise<Result<TeamPerson[]>>
  setTeamPersonRole(teamId: string, userId: string, role: ProjectRole): Promise<Result<void>>
  removeTeamPerson(teamId: string, userId: string): Promise<Result<void>>

  appNetwork(): Promise<Result<WorkerNetwork>>
  setAppNetwork(enabled: boolean, address?: string): Promise<Result<WorkerNetwork>>
}

/** Your notifications. */
export interface NotificationRepository {
  list(query?: NotificationQuery): Promise<Result<NotificationList>>
  /** Mark these read (or all, or everything about one chat). */
  markRead(input: { ids?: string[]; all?: boolean; session_id?: string }): Promise<Result<void>>
  /** The kinds shown on your own machines (their workers show them as the system's notifications). */
  devices(): Promise<Result<DeviceKind[]>>
  setDevices(kinds: DeviceKind[]): Promise<Result<DeviceKind[]>>
}

/** What agents used. `demo`: made-up numbers (the demo build). */
export interface UsageRepository {
  readonly demo: boolean
  report(): Promise<Result<UsageReport>>
}
