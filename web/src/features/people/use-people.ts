import { useQuery } from '@tanstack/react-query'
import { useTranslations } from 'use-intl'
import { useRepositories } from '@/composition/repositories'
import type { AccountInput, ProjectRole, ShareInput } from '@/domain/models'
import { unwrap } from '@/domain/result'
import { useMe } from '@/features/auth/use-auth'
import { useAction } from '@/features/shared/use-action'

/** Whether Scraptron is open to other computers, and the addresses that reach it. */
export function useAppNetwork() {
  const { people } = useRepositories()
  return useQuery({ queryKey: ['network', 'app'], queryFn: async () => unwrap(await people.appNetwork()) })
}

/** The full link for an invite path: through the network address when the app is open to it. */
export function inviteLink(path: string, urls: readonly string[] | undefined) {
  const base = urls?.[0] ?? (typeof window !== 'undefined' ? window.location.origin : '')
  return base + path
}

export function useAccountViewModel() {
  const { auth } = useRepositories()
  const t = useTranslations('Account')
  return {
    me: useMe(),
    update: useAction(async (i: AccountInput) => unwrap(await auth.updateMe(i)), (_r) => t('saved')),
  } as const
}

/** Admins: everyone with an account, open account invites, and the app's network access. */
export function usePeopleViewModel() {
  const { people } = useRepositories()
  const t = useTranslations('People')
  const users = useQuery({ queryKey: ['users'], queryFn: async () => unwrap(await people.users()) })
  const invites = useQuery({ queryKey: ['users', 'invites'], queryFn: async () => unwrap(await people.accountInvites()) })
  const resets = useQuery({ queryKey: ['users', 'resets'], queryFn: async () => unwrap(await people.resetRequests()) })
  return {
    me: useMe(),
    loading: users.isPending,
    error: users.error,
    retry: () => users.refetch(),
    users: users.data ?? [],
    invites: invites.data ?? [],
    resets: resets.data ?? [],
    resetLink: useAction(async (id: string) => unwrap(await people.makeResetLink(id))),
    twoFactorOff: useAction(async (id: string) => unwrap(await people.disableTwoFactorFor(id)), () => t('twoFactorOffDone')),
    network: useAppNetwork().data ?? null,
    invite: useAction(async (email: string) => unwrap(await people.inviteAccount(email))),
    cancel: useAction(async (id: string) => unwrap(await people.cancelInvite(id)), () => t('cancelled')),
    setRole: useAction(async (id: string, role: 'admin' | 'member') => unwrap(await people.setUserRole(id, role)), () => t('saved')),
    remove: useAction(async (id: string) => unwrap(await people.removeUser(id)), () => t('removed')),
    setNetwork: useAction(async (enabled: boolean, address?: string) => unwrap(await people.setAppNetwork(enabled, address)), (n) => (n.enabled ? t('networkOn') : t('networkOff'))),
  } as const
}

export function useMembersViewModel(projectId: string) {
  const { people } = useRepositories()
  const t = useTranslations('Members')
  const q = useQuery({ queryKey: ['members', projectId], queryFn: async () => unwrap(await people.members(projectId)) })
  return {
    me: useMe(),
    loading: q.isPending,
    error: q.error,
    data: q.data,
    invite: useAction(async (email: string, role: ProjectRole) => unwrap(await people.inviteMember(projectId, email, role))),
    cancel: useAction(async (id: string) => unwrap(await people.cancelInvite(id)), () => t('cancelled')),
    setRole: useAction(async (userId: string, role: ProjectRole) => unwrap(await people.setMemberRole(projectId, userId, role)), () => t('saved')),
    remove: useAction(async (userId: string) => unwrap(await people.removeMember(projectId, userId)), () => t('removed')),
  } as const
}

/** Your workspace's people (one role over all your projects) and the workspaces you are in. */
export function useWorkspaceViewModel() {
  const { people } = useRepositories()
  const t = useTranslations('Workspace')
  const q = useQuery({ queryKey: ['workspace'], queryFn: async () => unwrap(await people.workspace()) })
  return {
    loading: q.isPending,
    error: q.error,
    data: q.data,
    invite: useAction(async (email: string, role: ProjectRole) => unwrap(await people.inviteToWorkspace(email, role))),
    cancel: useAction(async (id: string) => unwrap(await people.cancelInvite(id)), () => t('cancelled')),
    setRole: useAction(async (userId: string, role: ProjectRole) => unwrap(await people.setWorkspaceRole(userId, role)), () => t('saved')),
    remove: useAction(async (userId: string) => unwrap(await people.removeFromWorkspace(userId)), () => t('removed')),
    leave: useAction(async (ownerId: string) => unwrap(await people.leaveWorkspace(ownerId)), () => t('left')),
  } as const
}

export function useSharesViewModel(workerId: string | null) {
  const { people } = useRepositories()
  const t = useTranslations('Share')
  const q = useQuery({ queryKey: ['shares', workerId], queryFn: async () => unwrap(await people.shares(workerId!)), enabled: !!workerId })
  return {
    loading: q.isPending,
    data: q.data,
    invite: useAction(async (email: string, s: ShareInput) => unwrap(await people.inviteShare(workerId!, email, s))),
    // Saving returns nothing; `true` tells the dialog it worked (undefined means it failed).
    update: useAction(async (userId: string, s: ShareInput) => { unwrap(await people.updateShare(workerId!, userId, s)); return true }, () => t('saved')),
    remove: useAction(async (userId: string) => unwrap(await people.removeShare(workerId!, userId)), () => t('revoked')),
    cancel: useAction(async (id: string) => unwrap(await people.cancelInvite(id)), () => t('cancelled')),
  } as const
}
