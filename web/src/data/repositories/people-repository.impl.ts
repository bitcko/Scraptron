import { z } from 'zod'
import type { AuthRemoteService, NotificationRemoteService, PeopleRemoteService } from '@/data/services/remote/people-remote-service'
import {
  AccessTokenSchema,
  NewAccessTokenSchema,
  type AccessToken,
  DEVICE_KINDS,
  type DeviceKind,
  BackupsSchema,
  HealthSchema,
  AuthStatusSchema,
  NotificationListSchema,
  type NotificationQuery,
  InvitePreviewSchema,
  WorkspaceSchema,
  InviteSchema,
  MeSchema,
  RecoveryCodesSchema,
  ResetLinkSchema,
  ResetRequestSchema,
  DemoRequestSchema,
  NewDemoAccountSchema,
  TeamPersonSchema,
  TwoFactorSetupSchema,
  TwoFactorStatusSchema,
  type LoginResult,
  MembersSchema,
  NewInviteSchema,
  SharesSchema,
  UserSchema,
  WorkerNetworkSchema,
  type AcceptInput,
  type AccountInput,
  type ProjectRole,
  type SetupInput,
  type ShareInput,
} from '@/domain/models'
import type { AuthRepository, NotificationRepository, PeopleRepository } from '@/domain/repositories'
import { ok, type Result } from '@/domain/result'
import { parseWith, toVoid } from './parse'

export class AuthRepositoryImpl implements AuthRepository {
  private readonly s: AuthRemoteService
  constructor(s: AuthRemoteService) {
    this.s = s
  }
  status = async () => parseWith(await this.s.status(), AuthStatusSchema)
  setup = async (i: SetupInput) => parseWith(await this.s.setup(i), MeSchema)
  login = async (email: string, password: string): Promise<Result<LoginResult>> => {
    const r = await this.s.login(email, password)
    if (r.ok && (r.value as { two_factor?: boolean } | null)?.two_factor) {
      const t = parseWith(r, z.object({ ticket: z.string() }))
      return t.ok ? ok({ kind: 'two_factor', ticket: t.value.ticket }) : t
    }
    const me = parseWith(r, MeSchema)
    return me.ok ? ok({ kind: 'signed_in', me: me.value }) : me
  }
  loginCode = async (ticket: string, code: string) => parseWith(await this.s.loginCode(ticket, code), MeSchema)
  twoFactor = async () => parseWith(await this.s.twoFactor(), TwoFactorStatusSchema)
  startTwoFactor = async (password: string) => parseWith(await this.s.startTwoFactor(password), TwoFactorSetupSchema)
  enableTwoFactor = async (code: string) => codes(parseWith(await this.s.enableTwoFactor(code), RecoveryCodesSchema))
  disableTwoFactor = async (password: string, code: string) => toVoid(await this.s.disableTwoFactor(password, code))
  newRecoveryCodes = async (password: string) => codes(parseWith(await this.s.newRecoveryCodes(password), RecoveryCodesSchema))
  forgot = async (email: string) => {
    const r = parseWith(await this.s.forgot(email), z.object({ message: z.string() }))
    return r.ok ? ok(r.value.message) : r
  }
  signup = async (email: string) => {
    const r = parseWith(await this.s.signup(email), z.object({ message: z.string() }))
    return r.ok ? ok(r.value.message) : r
  }
  resetPreview = async (token: string) => parseWith(await this.s.resetPreview(token), z.object({ email: z.string(), name: z.string() }))
  reset = async (token: string, password: string) => toVoid(await this.s.reset(token, password))
  logout = async () => toVoid(await this.s.logout())
  updateMe = async (i: AccountInput) => parseWith(await this.s.updateMe(i), MeSchema)
}

const codes = (r: Result<{ recovery_codes: string[] }>): Result<string[]> => (r.ok ? ok(r.value.recovery_codes) : r)

const Accepted = z.object({ kind: z.string(), target_id: z.string().nullable().default(null) })

export class PeopleRepositoryImpl implements PeopleRepository {
  private readonly s: PeopleRemoteService
  constructor(s: PeopleRemoteService) {
    this.s = s
  }
  accessTokens = async () => parseWith(await this.s.accessTokens(), z.array(AccessTokenSchema))
  makeAccessToken = async (name: string, scope: AccessToken['scope']) => parseWith(await this.s.makeAccessToken({ name, scope }), NewAccessTokenSchema)
  revokeAccessToken = async (id: string) => toVoid(await this.s.revokeAccessToken(id))
  backups = async () => parseWith(await this.s.backups(), BackupsSchema)
  setBackups = async (b: { enabled: boolean; folder: string; keep: number }) => parseWith(await this.s.setBackups(b), BackupsSchema)
  backupNow = async () => parseWith(await this.s.backupNow(), z.object({ message: z.string() }))
  health = async () => parseWith(await this.s.health(), HealthSchema)
  clearErrors = async () => toVoid(await this.s.clearErrors())
  users = async () => parseWith(await this.s.users(), z.array(UserSchema))
  setUserRole = async (id: string, role: 'admin' | 'member') => parseWith(await this.s.setUserRole(id, role), UserSchema)
  removeUser = async (id: string) => toVoid(await this.s.removeUser(id))
  accountInvites = async () => parseWith(await this.s.accountInvites(), z.array(InviteSchema))
  inviteAccount = async (email: string) => parseWith(await this.s.inviteAccount(email), NewInviteSchema)
  cancelInvite = async (id: string) => toVoid(await this.s.cancelInvite(id))
  preview = async (token: string) => parseWith(await this.s.preview(token), InvitePreviewSchema)
  accept = async (token: string, i: AcceptInput) => parseWith(await this.s.accept(token, i), Accepted)
  members = async (pid: string) => parseWith(await this.s.members(pid), MembersSchema)
  inviteMember = async (pid: string, email: string, role: ProjectRole) => parseWith(await this.s.inviteMember(pid, email, role), NewInviteSchema)
  setMemberRole = async (pid: string, uid: string, role: ProjectRole) => toVoid(await this.s.setMemberRole(pid, uid, role))
  removeMember = async (pid: string, uid: string) => toVoid(await this.s.removeMember(pid, uid))
  workspace = async () => parseWith(await this.s.workspace(), WorkspaceSchema)
  inviteToWorkspace = async (email: string, role: ProjectRole) => parseWith(await this.s.inviteToWorkspace(email, role), NewInviteSchema)
  setWorkspaceRole = async (uid: string, role: ProjectRole) => toVoid(await this.s.setWorkspaceRole(uid, role))
  removeFromWorkspace = async (uid: string) => toVoid(await this.s.removeFromWorkspace(uid))
  leaveWorkspace = async (ownerId: string) => toVoid(await this.s.leaveWorkspace(ownerId))
  shares = async (wid: string) => parseWith(await this.s.shares(wid), SharesSchema)
  inviteShare = async (wid: string, email: string, share: ShareInput) => parseWith(await this.s.inviteShare(wid, email, share), NewInviteSchema)
  updateShare = async (wid: string, uid: string, share: ShareInput) => toVoid(await this.s.updateShare(wid, uid, share))
  removeShare = async (wid: string, uid: string) => toVoid(await this.s.removeShare(wid, uid))
  demoRequests = async () => parseWith(await this.s.demoRequests(), z.array(DemoRequestSchema))
  makeDemoAccount = async (id: string) => parseWith(await this.s.makeDemoAccount(id), NewDemoAccountSchema)
  declineDemoRequest = async (id: string) => parseWith(await this.s.declineDemoRequest(id), DemoRequestSchema)
  resetRequests = async () => parseWith(await this.s.resetRequests(), z.array(ResetRequestSchema))
  makeResetLink = async (uid: string) => parseWith(await this.s.makeResetLink(uid), ResetLinkSchema)
  disableTwoFactorFor = async (uid: string) => toVoid(await this.s.disableTwoFactorFor(uid))
  teamPeople = async (tid: string) => parseWith(await this.s.teamPeople(tid), z.array(TeamPersonSchema))
  addTeamPerson = async (tid: string, email: string, role: ProjectRole) => parseWith(await this.s.addTeamPerson(tid, email, role), z.array(TeamPersonSchema))
  setTeamPersonRole = async (tid: string, uid: string, role: ProjectRole) => toVoid(await this.s.setTeamPersonRole(tid, uid, role))
  removeTeamPerson = async (tid: string, uid: string) => toVoid(await this.s.removeTeamPerson(tid, uid))
  appNetwork = async () => parseWith(await this.s.appNetwork(), WorkerNetworkSchema)
  setAppNetwork = async (enabled: boolean, address?: string) => parseWith(await this.s.setAppNetwork(enabled, address), WorkerNetworkSchema)
}

export class NotificationRepositoryImpl implements NotificationRepository {
  private readonly s: NotificationRemoteService
  constructor(s: NotificationRemoteService) {
    this.s = s
  }
  list = async (q?: NotificationQuery) => parseWith(await this.s.list(q), NotificationListSchema)
  markRead = async (i: { ids?: string[]; all?: boolean; session_id?: string }) => toVoid(await this.s.markRead(i))
  devices = async () => kindsOf(parseWith(await this.s.devices(), DevicesSchema))
  setDevices = async (kinds: DeviceKind[]) => kindsOf(parseWith(await this.s.setDevices(kinds), DevicesSchema))
}

const DevicesSchema = z.object({ kinds: z.array(z.enum(DEVICE_KINDS)).catch([]) })
const kindsOf = (r: Result<{ kinds: DeviceKind[] }>): Result<DeviceKind[]> => (r.ok ? ok(r.value.kinds) : r)
