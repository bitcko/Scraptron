import { AppError } from '@/domain/errors/app-error'
import { DEFAULT_DEVICE_KINDS, DEVICE_KINDS } from '@/domain/models'
import type {
  AccessToken,
  NewAccessToken,
  DeviceKind,
  Backups,
  Health,
  AcceptInput,
  AccountInput,
  AuthStatus,
  Invite,
  InvitePreview,
  Me,
  Members,
  Workspace,
  NewInvite,
  ProjectRole,
  SetupInput,
  ShareInput,
  Shares,
  User,
  WorkerNetwork,
  LoginResult,
  TwoFactorStatus,
  TwoFactorSetup,
  ResetRequest,
  DemoRequest,
  ResetLink,
  TeamPerson,
  Notification,
  NotificationList,
  NotificationQuery,
} from '@/domain/models'
import type { AuthRepository, NotificationRepository, PeopleRepository } from '@/domain/repositories'
import { err, ok, type Result } from '@/domain/result'

const invalid = (msg: string) => err(new AppError('validation', msg, msg, 400))
const now = () => new Date().toISOString()

/** Accounts in memory. By default someone is signed in as the owner, so screens can be tested directly. */
export class LocalPeople {
  users: (User & { password: string; expires_at?: string })[] = [{ id: 'u1', email: 'ceo@example.com', name: 'Baqer', role: 'admin', created_at: now(), two_factor: false, password: 'a long password' }]
  /** In memory, the authenticator code is always 123456; recovery codes work once. */
  recovery: Record<string, string[]> = {}
  pendingTwoFactor = new Set<string>()
  tickets: Record<string, string> = {}
  resets: { user_id: string; token: string | null }[] = []
  teamPeople: Record<string, TeamPerson[]> = {}
  me: string | null = 'u1'
  /** A demo server: sign-up is open and accounts last this many days. */
  demoDays: number | null = null
  /** Addresses that asked for a demo account. */
  signups: string[] = []
  /** Demo server without public sign-up: where visitors ask for a demo instead. */
  demoRequestUrl: string | null = null
  /** What visitors wrote in the contact form; `password` is what the welcome email would carry. */
  demoRequests: (DemoRequest & { password?: string })[] = []
  invites: (Invite & { token: string; target: string; share?: ShareInput })[] = []
  members: Record<string, Members['members']> = {}
  /** Who is in whose workspace (owner id → members). */
  workspaces: Record<string, Workspace['members']> = {}
  shares: Record<string, Shares['shares']> = {}
  tokens: (AccessToken & { user_id: string })[] = []
  backup: Backups['setting'] = { enabled: false, folder: '', keep: 7, last_at: null, last_error: '' }
  backupFiles: Backups['files'] = []
  errors: Health['errors'] = []
  net: WorkerNetwork = { enabled: false, address: '0.0.0.0:4782', urls: [], hosted: false }
  n = 1
  /** Starts with no account (first-run setup). */
  static empty() {
    const p = new LocalPeople()
    p.users = []
    p.me = null
    return p
  }
  meRow(): Me | null {
    const u = this.users.find((x) => x.id === this.me)
    return u ? { id: u.id, email: u.email, name: u.name, role: u.role, two_factor: u.two_factor, expires_at: u.expires_at } : null
  }
  invite(kind: Invite['kind'], target: string, email: string, role = '', share?: ShareInput): NewInvite {
    const token = `tok${++this.n}`
    const invite: Invite = { id: `i${this.n}`, kind, email: email.toLowerCase(), role, created_at: now(), expires_at: now() }
    this.invites.push({ ...invite, token, target, share })
    return { invite, path: `/invite/${token}` }
  }
}

export class LocalAuthRepository implements AuthRepository {
  private readonly p: LocalPeople
  constructor(p: LocalPeople) {
    this.p = p
  }
  status = async (): Promise<Result<AuthStatus>> => ok({ setup_needed: this.p.users.length === 0, user: this.p.meRow(), via_network: false, setup_code_needed: false, email: this.p.demoDays !== null, demo_days: this.p.demoDays, demo_request_url: this.p.demoRequestUrl })
  setup = async (i: SetupInput): Promise<Result<Me>> => {
    if (this.p.users.length) return err(new AppError('conflict', 'setup', 'The owner account already exists. Sign in instead.', 409))
    if (i.password.length < 10) return invalid('Use at least 10 characters for the password.')
    this.p.users.push({ id: 'u1', email: i.email.toLowerCase(), name: i.name, role: 'admin', created_at: now(), two_factor: false, password: i.password })
    this.p.me = 'u1'
    return ok(this.p.meRow()!)
  }
  login = async (email: string, password: string): Promise<Result<LoginResult>> => {
    const u = this.p.users.find((x) => x.email === email.trim().toLowerCase() && x.password === password)
    if (!u) return err(new AppError('unauthorized', 'login', 'Wrong email or password.', 401))
    if (u.two_factor) {
      const ticket = `t${++this.p.n}`
      this.p.tickets[ticket] = u.id
      return ok({ kind: 'two_factor', ticket })
    }
    this.p.me = u.id
    return ok({ kind: 'signed_in', me: this.p.meRow()! })
  }
  loginCode = async (ticket: string, code: string): Promise<Result<Me>> => {
    const id = this.p.tickets[ticket]
    if (!id) return err(new AppError('unauthorized', 'ticket', 'This sign-in expired. Enter your password again.', 401))
    const rec = this.p.recovery[id] ?? []
    if (code !== '123456' && !rec.includes(code)) return err(new AppError('unauthorized', 'code', 'That code is not right (or was already used). Try the newest one from your app.', 401))
    this.p.recovery[id] = rec.filter((c) => c !== code)
    delete this.p.tickets[ticket]
    this.p.me = id
    return ok(this.p.meRow()!)
  }
  private user() {
    return this.p.users.find((x) => x.id === this.p.me)
  }
  twoFactor = async (): Promise<Result<TwoFactorStatus>> => {
    const u = this.user()
    return ok({ enabled: !!u?.two_factor, recovery_left: u ? (this.p.recovery[u.id]?.length ?? 0) : 0 })
  }
  startTwoFactor = async (password: string): Promise<Result<TwoFactorSetup>> => {
    const u = this.user()
    if (!u || u.password !== password) return invalid('Your password is not right.')
    this.p.pendingTwoFactor.add(u.id)
    return ok({ secret: 'JBSWY3DPEHPK3PXP', uri: 'otpauth://totp/Scraptron:x?secret=JBSWY3DPEHPK3PXP', qr_svg: '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"></svg>' })
  }
  enableTwoFactor = async (code: string): Promise<Result<string[]>> => {
    const u = this.user()
    if (!u || !this.p.pendingTwoFactor.has(u.id)) return invalid('Start again: scan the QR code first.')
    if (code !== '123456') return invalid('That code is not right. Check the time on your phone and enter the newest code.')
    u.two_factor = true
    this.p.recovery[u.id] = Array.from({ length: 10 }, (_, i) => `abcd-00${i}`)
    return ok(this.p.recovery[u.id]!)
  }
  disableTwoFactor = async (password: string, code: string): Promise<Result<void>> => {
    const u = this.user()
    if (!u || u.password !== password) return invalid('Your password is not right.')
    if (code !== '123456' && !(this.p.recovery[u.id] ?? []).includes(code)) return invalid('That code is not right.')
    u.two_factor = false
    return ok(undefined)
  }
  newRecoveryCodes = async (password: string): Promise<Result<string[]>> => {
    const u = this.user()
    if (!u || u.password !== password) return invalid('Your password is not right.')
    this.p.recovery[u.id] = Array.from({ length: 10 }, (_, i) => `wxyz-10${i}`)
    return ok(this.p.recovery[u.id]!)
  }
  forgot = async (email: string): Promise<Result<string>> => {
    const u = this.p.users.find((x) => x.email === email.trim().toLowerCase())
    if (u) this.p.resets.push({ user_id: u.id, token: null })
    return ok('If that email has an account, your admins see the request and can send you a reset link.')
  }
  signup = async (email: string): Promise<Result<string>> => {
    if (this.p.demoDays === null) return err(new AppError('not_found', 'signup', 'Not found.', 404))
    this.p.signups.push(email.trim().toLowerCase())
    return ok('Check your email: the link to finish your account is on its way.')
  }
  resetPreview = async (token: string) => {
    const r = this.p.resets.find((x) => x.token === token)
    const u = r && this.p.users.find((x) => x.id === r.user_id)
    return u ? ok({ email: u.email, name: u.name }) : err(new AppError('not_found', 'reset', 'This reset link is not valid any more (it works once, for an hour). Ask for a new one.', 404))
  }
  reset = async (token: string, password: string): Promise<Result<void>> => {
    const r = this.p.resets.find((x) => x.token === token)
    const u = r && this.p.users.find((x) => x.id === r.user_id)
    if (!u) return err(new AppError('not_found', 'reset', 'This reset link is not valid any more (it works once, for an hour). Ask for a new one.', 404))
    if (password.length < 10) return invalid('Use at least 10 characters for the password.')
    u.password = password
    this.p.resets = this.p.resets.filter((x) => x !== r)
    return ok(undefined)
  }
  logout = async (): Promise<Result<void>> => {
    this.p.me = null
    return ok(undefined)
  }
  updateMe = async (i: AccountInput): Promise<Result<Me>> => {
    const u = this.p.users.find((x) => x.id === this.p.me)
    if (!u) return err(new AppError('unauthorized', 'me'))
    if (i.password !== undefined) {
      if (i.current_password !== u.password) return invalid('Your current password is not right.')
      if (i.password.length < 10) return invalid('Use at least 10 characters for the password.')
      u.password = i.password
    }
    if (i.name) u.name = i.name
    return ok(this.p.meRow()!)
  }
}

export class LocalPeopleRepository implements PeopleRepository {
  private readonly p: LocalPeople
  constructor(p: LocalPeople) {
    this.p = p
  }
  users = async (): Promise<Result<User[]>> => ok(this.p.users.map(({ password: _pw, ...u }) => u))
  setUserRole = async (id: string, role: 'admin' | 'member'): Promise<Result<User>> => {
    const u = this.p.users.find((x) => x.id === id)
    if (!u) return invalid('No such user.')
    if (role === 'member' && !this.p.users.some((x) => x.id !== id && x.role === 'admin')) return invalid('Scraptron needs at least one admin.')
    u.role = role
    const { password: _pw, ...rest } = u
    return ok(rest)
  }
  removeUser = async (id: string): Promise<Result<void>> => {
    if (id === this.p.me) return invalid("You can't remove your own account.")
    this.p.users = this.p.users.filter((x) => x.id !== id)
    return ok(undefined)
  }
  accountInvites = async (): Promise<Result<Invite[]>> => ok(this.p.invites.filter((i) => i.kind === 'account'))
  inviteAccount = async (email: string): Promise<Result<NewInvite>> => ok(this.p.invite('account', '', email))
  cancelInvite = async (id: string): Promise<Result<void>> => {
    this.p.invites = this.p.invites.filter((i) => i.id !== id)
    return ok(undefined)
  }
  preview = async (token: string): Promise<Result<InvitePreview>> => {
    const i = this.p.invites.find((x) => x.token === token)
    if (!i) return err(new AppError('not_found', 'invite', 'This invite link is not valid. Ask for a new one.', 404))
    return ok({ kind: i.kind, email: i.email, role: i.role, share: i.share ?? {}, target: i.target, from: 'Baqer', expires_at: i.expires_at, account_exists: this.p.users.some((u) => u.email === i.email) })
  }
  accept = async (token: string, a: AcceptInput) => {
    const i = this.p.invites.find((x) => x.token === token)
    if (!i) return err(new AppError('not_found', 'invite', 'This invite link is not valid. Ask for a new one.', 404))
    if (!this.p.meRow()) {
      if (!a.name || !a.password || a.password.length < 10) return invalid('Use at least 10 characters for the password.')
      const id = `u${++this.p.n}`
      this.p.users.push({ id, email: i.email, name: a.name, role: 'member', created_at: now(), two_factor: false, password: a.password })
      this.p.me = id
    }
    const u = this.p.users.find((x) => x.id === this.p.me)
    if (i.kind === 'workspace' && u && u.id !== i.target) {
      const ms = (this.p.workspaces[i.target] ??= []).filter((m) => m.user_id !== u.id)
      this.p.workspaces[i.target] = [...ms, { user_id: u.id, name: u.name, email: u.email, role: (i.role || 'viewer') as ProjectRole }]
    }
    this.p.invites = this.p.invites.filter((x) => x !== i)
    return ok({ kind: i.kind, target_id: i.target || null })
  }
  members = async (pid: string): Promise<Result<Members>> => {
    const owner = this.p.users[0]
    return ok({ owner: owner ? { user_id: owner.id, name: owner.name, email: owner.email, role: 'manager' } : null, members: this.p.members[pid] ?? [], invites: this.p.invites.filter((i) => i.kind === 'project' && i.target === pid) })
  }
  inviteMember = async (pid: string, email: string, role: ProjectRole): Promise<Result<NewInvite>> => {
    if (!email.includes('@')) return invalid('Enter an email address like sara@example.com.')
    return ok(this.p.invite('project', pid, email, role))
  }
  setMemberRole = async (pid: string, uid: string, role: ProjectRole): Promise<Result<void>> => {
    const m = (this.p.members[pid] ?? []).find((x) => x.user_id === uid)
    if (m) m.role = role
    return ok(undefined)
  }
  removeMember = async (pid: string, uid: string): Promise<Result<void>> => {
    this.p.members[pid] = (this.p.members[pid] ?? []).filter((x) => x.user_id !== uid)
    return ok(undefined)
  }
  workspace = async (): Promise<Result<Workspace>> => {
    const me = this.p.me ?? ''
    const member_of = Object.entries(this.p.workspaces).flatMap(([owner, ms]) =>
      ms.filter((m) => m.user_id === me).map((m) => ({ owner_id: owner, owner_name: this.p.users.find((u) => u.id === owner)?.name ?? '', role: m.role })))
    return ok({ members: this.p.workspaces[me] ?? [], invites: this.p.invites.filter((i) => i.kind === 'workspace' && i.target === me), member_of })
  }
  inviteToWorkspace = async (email: string, role: ProjectRole): Promise<Result<NewInvite>> => {
    if (!email.includes('@')) return invalid('Enter an email address like sara@example.com.')
    if (email.toLowerCase() === this.p.meRow()?.email.toLowerCase()) return invalid('That is you: your workspace is already yours.')
    if ((this.p.workspaces[this.p.me ?? ''] ?? []).some((m) => m.email === email.toLowerCase())) return err(new AppError('conflict', 'member', 'That person is already in your workspace. Change their role instead.', 409))
    return ok(this.p.invite('workspace', this.p.me ?? '', email, role))
  }
  setWorkspaceRole = async (uid: string, role: ProjectRole): Promise<Result<void>> => {
    const m = (this.p.workspaces[this.p.me ?? ''] ?? []).find((x) => x.user_id === uid)
    if (!m) return err(new AppError('not_found', 'member', 'Member not found.', 404))
    m.role = role
    return ok(undefined)
  }
  removeFromWorkspace = async (uid: string): Promise<Result<void>> => {
    const me = this.p.me ?? ''
    this.p.workspaces[me] = (this.p.workspaces[me] ?? []).filter((x) => x.user_id !== uid)
    return ok(undefined)
  }
  leaveWorkspace = async (ownerId: string): Promise<Result<void>> => {
    this.p.workspaces[ownerId] = (this.p.workspaces[ownerId] ?? []).filter((x) => x.user_id !== this.p.me)
    return ok(undefined)
  }
  shares = async (wid: string): Promise<Result<Shares>> => ok({ shares: (this.p.shares[wid] ?? []).map((x) => ({ ...x })), invites: this.p.invites.filter((i) => i.kind === 'worker' && i.target === wid) })
  inviteShare = async (wid: string, email: string, s: ShareInput): Promise<Result<NewInvite>> => {
    if (!email.includes('@')) return invalid('Enter an email address like sara@example.com.')
    if (s.access === 'run' && s.providers.length === 0) return invalid('Pick at least one tool (Claude Code, Codex or Gemini CLI) they may use.')
    return ok(this.p.invite('worker', wid, email, '', s))
  }
  updateShare = async (wid: string, uid: string, s: ShareInput): Promise<Result<void>> => {
    const row = (this.p.shares[wid] ?? []).find((x) => x.user_id === uid)
    if (row) Object.assign(row, s)
    return ok(undefined)
  }
  removeShare = async (wid: string, uid: string): Promise<Result<void>> => {
    this.p.shares[wid] = (this.p.shares[wid] ?? []).filter((x) => x.user_id !== uid)
    return ok(undefined)
  }
  accessTokens = async (): Promise<Result<AccessToken[]>> => ok(this.p.tokens.filter((x) => x.user_id === this.p.me).map(({ user_id: _u, ...t }) => t))
  makeAccessToken = async (name: string, scope: AccessToken['scope']): Promise<Result<NewAccessToken>> => {
    if (!name.trim()) return invalid('Give the token a name, like the app that will use it (Claude Code on my laptop).')
    if (name.trim().length > 80) return invalid('Name is too long (80 characters at most).')
    const t = { id: `t${++this.p.n}`, name: name.trim(), scope, created_at: new Date().toISOString(), last_used_at: null }
    this.p.tokens.unshift({ ...t, user_id: this.p.me ?? '' })
    return ok({ ...t, secret: `scr_${Math.random().toString(16).slice(2).padEnd(48, '0')}` })
  }
  revokeAccessToken = async (id: string): Promise<Result<void>> => {
    if (!this.p.tokens.some((x) => x.id === id && x.user_id === this.p.me)) return err(new AppError('not_found', 'token', 'Token not found.', 404))
    this.p.tokens = this.p.tokens.filter((x) => x.id !== id)
    return ok(undefined)
  }
  backups = async (): Promise<Result<Backups>> => ok({ setting: { ...this.p.backup }, files: [...this.p.backupFiles] })
  setBackups = async (b: { enabled: boolean; folder: string; keep: number }): Promise<Result<Backups>> => {
    if (b.enabled && !b.folder.trim()) return err(new AppError('validation', 'backup', 'Pick the folder backups go to, like ~/Backups/scraptron or a folder on another disk.', 400))
    if (b.keep < 1 || b.keep > 365) return err(new AppError('validation', 'backup', 'Keep 1 to 365 backups.', 400))
    Object.assign(this.p.backup, b)
    return this.backups()
  }
  backupNow = async (): Promise<Result<{ message: string }>> => {
    if (!this.p.backup.folder) return err(new AppError('conflict', 'backup', 'The backup failed: Pick a folder for backups first.', 409))
    const name = `scraptron-${this.p.backupFiles.length + 1}.backup`
    this.p.backupFiles.unshift({ name, bytes: 2048, at: new Date().toISOString() })
    this.p.backupFiles = this.p.backupFiles.slice(0, this.p.backup.keep)
    this.p.backup.last_at = new Date().toISOString()
    return ok({ message: `Backed up to ${name}.` })
  }
  health = async (): Promise<Result<Health>> =>
    ok({ version: '0.1.0', database: true, workers: [{ name: 'This Mac', online: true, last_seen: null }], errors: [...this.p.errors], errors_today: this.p.errors.length })
  clearErrors = async (): Promise<Result<void>> => {
    this.p.errors = []
    return ok(undefined)
  }
  private demoRequest(id: string): Result<DemoRequest & { password?: string }> {
    const r = this.p.meRow()?.role === 'admin' ? this.p.demoRequests.find((x) => x.id === id) : undefined
    return r ? ok(r) : err(new AppError('not_found', 'request', 'Request not found.', 404))
  }
  demoRequests = async (): Promise<Result<DemoRequest[]>> => {
    if (this.p.meRow()?.role !== 'admin') return err(new AppError('not_found', 'page', 'Page not found.', 404))
    return ok(this.p.demoRequests.map(({ password: _, ...r }) => r))
  }
  makeDemoAccount = async (id: string): Promise<Result<DemoRequest>> => {
    const found = this.demoRequest(id)
    if (!found.ok) return found
    const r = found.value
    const conflict = (msg: string) => err(new AppError('conflict', 'demo', msg, 409))
    if (this.p.demoDays === null) return conflict('Only a demo server makes demo accounts (SCRAPTRON_DEMO_DAYS). Answer this request by email instead.')
    if (r.status === 'approved') return conflict('An account was already made from this request.')
    if (this.p.users.some((u) => u.email.toLowerCase() === r.email.toLowerCase())) return conflict(`${r.email} already has an account here.`)
    const ends = new Date(Date.now() + this.p.demoDays * 86_400_000).toISOString()
    const password = `demo${++this.p.n}password`
    this.p.users.push({ id: `u${++this.p.n}`, email: r.email.toLowerCase(), name: r.name, role: 'member', created_at: now(), two_factor: false, password, expires_at: ends })
    Object.assign(r, { status: 'approved', handled_at: now(), handled_by: this.p.meRow()!.name, account_ends: ends, account_open: true, password })
    const { password: _, ...shown } = r
    return ok(shown)
  }
  declineDemoRequest = async (id: string): Promise<Result<DemoRequest>> => {
    const found = this.demoRequest(id)
    if (!found.ok) return found
    const r = found.value
    if (r.status !== 'new') return err(new AppError('conflict', 'demo', 'This request was already handled.', 409))
    Object.assign(r, { status: 'declined', handled_at: now(), handled_by: this.p.meRow()!.name })
    const { password: _, ...shown } = r
    return ok(shown)
  }
  resetRequests = async (): Promise<Result<ResetRequest[]>> =>
    ok(
      this.p.resets
        .filter((r) => r.token === null)
        .map((r) => this.p.users.find((u) => u.id === r.user_id)!)
        .map((u) => ({ user_id: u.id, name: u.name, email: u.email, created_at: now() })),
    )
  makeResetLink = async (userId: string): Promise<Result<ResetLink>> => {
    this.p.resets = this.p.resets.filter((r) => r.user_id !== userId)
    const token = `rst${++this.p.n}`
    this.p.resets.push({ user_id: userId, token })
    return ok({ path: `/reset/${token}`, expires_at: now() })
  }
  disableTwoFactorFor = async (userId: string): Promise<Result<void>> => {
    const u = this.p.users.find((x) => x.id === userId)
    if (u) u.two_factor = false
    return ok(undefined)
  }
  teamPeople = async (teamId: string): Promise<Result<TeamPerson[]>> => ok(this.p.teamPeople[teamId] ?? [])
  addTeamPerson = async (teamId: string, email: string, role: ProjectRole): Promise<Result<TeamPerson[]>> => {
    const u = this.p.users.find((x) => x.email === email.trim().toLowerCase())
    if (!u) return invalid('Nobody has an account with that email yet. Invite them first (People page, or a project\'s People card).')
    const list = (this.p.teamPeople[teamId] ?? []).filter((x) => x.user_id !== u.id)
    this.p.teamPeople[teamId] = [...list, { user_id: u.id, name: u.name, email: u.email, role }]
    return ok(this.p.teamPeople[teamId]!)
  }
  setTeamPersonRole = async (teamId: string, userId: string, role: ProjectRole): Promise<Result<void>> => {
    const x = (this.p.teamPeople[teamId] ?? []).find((p) => p.user_id === userId)
    if (x) x.role = role
    return ok(undefined)
  }
  removeTeamPerson = async (teamId: string, userId: string): Promise<Result<void>> => {
    this.p.teamPeople[teamId] = (this.p.teamPeople[teamId] ?? []).filter((x) => x.user_id !== userId)
    return ok(undefined)
  }
  appNetwork = async (): Promise<Result<WorkerNetwork>> => ok(this.p.net)
  setAppNetwork = async (enabled: boolean, address?: string): Promise<Result<WorkerNetwork>> => {
    this.p.net = { enabled, address: address ?? this.p.net.address, urls: enabled ? ['http://192.168.1.5:4782'] : [], hosted: false }
    return ok(this.p.net)
  }
}

/** Notifications in memory (tests add them). */
export class LocalNotificationRepository implements NotificationRepository {
  items: Notification[] = []
  /** Like the server: newest first (as `items` is kept), after `before`, only unread ones, 60 at a time. */
  list = async (q: NotificationQuery = {}): Promise<Result<NotificationList>> => {
    let rest = q.unread ? this.items.filter((n) => !n.read_at) : this.items
    if (q.before) {
      const at = rest.findIndex((n) => n.id === q.before)
      rest = at < 0 ? [] : rest.slice(at + 1)
    }
    const limit = Math.min(Math.max(q.limit ?? 60, 1), 200)
    return ok({ unread: this.items.filter((n) => !n.read_at).length, items: rest.slice(0, limit), more: rest.length > limit })
  }
  markRead = async (i: { ids?: string[]; all?: boolean; session_id?: string }): Promise<Result<void>> => {
    for (const n of this.items) if (i.all || i.ids?.includes(n.id) || (i.session_id && n.session_id === i.session_id)) n.read_at = n.read_at ?? now()
    return ok(undefined)
  }
  kinds: DeviceKind[] = [...DEFAULT_DEVICE_KINDS]
  devices = async (): Promise<Result<DeviceKind[]>> => ok([...this.kinds])
  setDevices = async (kinds: DeviceKind[]): Promise<Result<DeviceKind[]>> => {
    this.kinds = DEVICE_KINDS.filter((k) => kinds.includes(k))
    return ok([...this.kinds])
  }
}
