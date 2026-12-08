import type { HttpClient } from '@/data/http/http-client'
import type { AcceptInput, AccountInput, ProjectRole, SetupInput, ShareInput } from '@/domain/models'

const t = encodeURIComponent

export class AuthRemoteService {
  private readonly http: HttpClient
  constructor(http: HttpClient) {
    this.http = http
  }
  status = () => this.http.request('GET', '/auth/status')
  setup = (b: SetupInput) => this.http.request('POST', '/auth/setup', b)
  login = (email: string, password: string) => this.http.request('POST', '/auth/login', { email, password })
  loginCode = (ticket: string, code: string) => this.http.request('POST', '/auth/login/2fa', { ticket, code })
  twoFactor = () => this.http.request('GET', '/auth/2fa')
  startTwoFactor = (password: string) => this.http.request('POST', '/auth/2fa/setup', { password })
  enableTwoFactor = (code: string) => this.http.request('POST', '/auth/2fa/enable', { code })
  disableTwoFactor = (password: string, code: string) => this.http.request('POST', '/auth/2fa/disable', { password, code })
  newRecoveryCodes = (password: string) => this.http.request('POST', '/auth/2fa/recovery', { password })
  forgot = (email: string) => this.http.request('POST', '/auth/forgot', { email })
  signup = (email: string) => this.http.request('POST', '/auth/signup', { email })
  resetPreview = (token: string) => this.http.request('GET', `/auth/reset/${t(token)}`)
  reset = (token: string, password: string) => this.http.request('POST', `/auth/reset/${t(token)}`, { password })
  logout = () => this.http.request('POST', '/auth/logout', {})
  updateMe = (b: AccountInput) => this.http.request('PATCH', '/auth/me', b)
}

export class PeopleRemoteService {
  private readonly http: HttpClient
  constructor(http: HttpClient) {
    this.http = http
  }
  accessTokens = () => this.http.request('GET', '/access-tokens')
  makeAccessToken = (b: object) => this.http.request('POST', '/access-tokens', b)
  revokeAccessToken = (id: string) => this.http.request('DELETE', `/access-tokens/${id}`)
  backups = () => this.http.request('GET', '/backups')
  setBackups = (b: object) => this.http.request('PUT', '/backups', b)
  backupNow = () => this.http.request('POST', '/backups/now', {})
  health = () => this.http.request('GET', '/admin/health')
  clearErrors = () => this.http.request('DELETE', '/admin/errors')
  users = () => this.http.request('GET', '/users')
  setUserRole = (id: string, role: string) => this.http.request('PATCH', `/users/${id}`, { role })
  removeUser = (id: string) => this.http.request('DELETE', `/users/${id}`)
  accountInvites = () => this.http.request('GET', '/users/invites')
  inviteAccount = (email: string) => this.http.request('POST', '/users/invites', { email })
  cancelInvite = (id: string) => this.http.request('DELETE', `/invite/${id}`)
  preview = (token: string) => this.http.request('GET', `/invites/${t(token)}`)
  accept = (token: string, b: AcceptInput) => this.http.request('POST', `/invites/${t(token)}/accept`, b)
  members = (pid: string) => this.http.request('GET', `/projects/${pid}/members`)
  inviteMember = (pid: string, email: string, role: ProjectRole) => this.http.request('POST', `/projects/${pid}/invites`, { email, role })
  setMemberRole = (pid: string, uid: string, role: ProjectRole) => this.http.request('PATCH', `/projects/${pid}/members/${uid}`, { role })
  removeMember = (pid: string, uid: string) => this.http.request('DELETE', `/projects/${pid}/members/${uid}`)
  workspace = () => this.http.request('GET', '/workspace')
  inviteToWorkspace = (email: string, role: ProjectRole) => this.http.request('POST', '/workspace/invites', { email, role })
  setWorkspaceRole = (uid: string, role: ProjectRole) => this.http.request('PATCH', `/workspace/members/${uid}`, { role })
  removeFromWorkspace = (uid: string) => this.http.request('DELETE', `/workspace/members/${uid}`)
  leaveWorkspace = (ownerId: string) => this.http.request('DELETE', `/workspace/memberships/${ownerId}`)
  shares = (wid: string) => this.http.request('GET', `/workers/${wid}/shares`)
  inviteShare = (wid: string, email: string, s: ShareInput) => this.http.request('POST', `/workers/${wid}/shares`, { email, ...s })
  updateShare = (wid: string, uid: string, s: ShareInput) => this.http.request('PATCH', `/workers/${wid}/shares/${uid}`, s)
  removeShare = (wid: string, uid: string) => this.http.request('DELETE', `/workers/${wid}/shares/${uid}`)
  demoRequests = () => this.http.request('GET', '/users/demo-requests')
  makeDemoAccount = (id: string) => this.http.request('POST', `/users/demo-requests/${encodeURIComponent(id)}/account`, {})
  declineDemoRequest = (id: string) => this.http.request('POST', `/users/demo-requests/${encodeURIComponent(id)}/decline`, {})
  resetRequests = () => this.http.request('GET', '/users/resets')
  makeResetLink = (uid: string) => this.http.request('POST', `/users/${uid}/reset`, {})
  disableTwoFactorFor = (uid: string) => this.http.request('DELETE', `/users/${uid}/2fa`)
  teamPeople = (tid: string) => this.http.request('GET', `/teams/${tid}/people`)
  addTeamPerson = (tid: string, email: string, role: ProjectRole) => this.http.request('PUT', `/teams/${tid}/people`, { email, role })
  setTeamPersonRole = (tid: string, uid: string, role: ProjectRole) => this.http.request('PATCH', `/teams/${tid}/people/${uid}`, { role })
  removeTeamPerson = (tid: string, uid: string) => this.http.request('DELETE', `/teams/${tid}/people/${uid}`)
  appNetwork = () => this.http.request('GET', '/network')
  setAppNetwork = (enabled: boolean, address?: string) => this.http.request('PUT', '/network', address ? { enabled, address } : { enabled })
}

export class NotificationRemoteService {
  private readonly http: HttpClient
  constructor(http: HttpClient) {
    this.http = http
  }
  list = (q: { before?: string; unread?: boolean; limit?: number } = {}) => {
    const p = new URLSearchParams()
    if (q.before) p.set('before', q.before)
    if (q.unread) p.set('unread', 'true')
    if (q.limit) p.set('limit', String(q.limit))
    const qs = p.toString()
    return this.http.request('GET', qs ? `/notifications?${qs}` : '/notifications')
  }
  markRead = (b: object) => this.http.request('POST', '/notifications/read', b)
  devices = () => this.http.request('GET', '/notifications/devices')
  setDevices = (kinds: string[]) => this.http.request('PUT', '/notifications/devices', { kinds })
}
