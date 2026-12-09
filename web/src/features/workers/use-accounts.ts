import { useQuery } from '@tanstack/react-query'
import { useTranslations } from 'use-intl'
import { useRepositories } from '@/composition/repositories'
import type { Provider } from '@/domain/models'
import { unwrap } from '@/domain/result'
import { useAction } from '@/features/shared/use-action'

/** The extra accounts on one of your workers. Under `['workers', …]`, so a worker event refreshes them. */
export function useWorkerAccounts(worker: string, enabled = true) {
  const { accounts } = useRepositories()
  const t = useTranslations('Accounts')
  const list = useQuery({ queryKey: ['workers', worker, 'accounts'], enabled, queryFn: async () => unwrap(await accounts.list(worker)) })
  return {
    accounts: list.data ?? [],
    signOut: useAction(async (id: string) => unwrap(await accounts.signOut(id)), () => t('signedOut')),
    remove: useAction(async (id: string) => unwrap(await accounts.remove(id)), () => t('removed')),
  } as const
}

/** One sign-in, from naming the account to the tool saying who is signed in. The worker answers in the background,
 *  so while it runs the link and the account are asked for again every second. */
export function useAccountSignIn(worker: string, id: string | null) {
  const { accounts } = useRepositories()
  const list = useQuery({
    queryKey: ['workers', worker, 'accounts'],
    queryFn: async () => unwrap(await accounts.list(worker)),
    refetchInterval: (q) => (id && q.state.data?.find((a) => a.id === id)?.status === 'signing_in' ? 1000 : false),
  })
  const account = id ? (list.data?.find((a) => a.id === id) ?? null) : null
  // Read again whenever the account's status moves: a sign-in that ended says why in its prompt.
  const prompt = useQuery({
    queryKey: ['workers', worker, 'accounts', id, 'prompt', account?.status],
    enabled: !!id && !!account && account.status !== 'ready',
    queryFn: async () => unwrap(await accounts.prompt(id!)),
    refetchInterval: (q) => (account?.status !== 'signing_in' || q.state.data?.url || q.state.data?.error ? false : 1000),
  })
  return {
    account,
    prompt: prompt.data ?? null,
    add: useAction(async (i: { tool: Provider; label: string; apiKey?: string }) => unwrap(await accounts.add(worker, i))),
    again: useAction(async (account: string, apiKey?: string) => unwrap(await accounts.signIn(account, apiKey))),
    sendCode: useAction(async (account: string, code: string) => unwrap(await accounts.sendCode(account, code))),
  } as const
}

/** The accounts a project may pick, and the ones it picked. */
export function useProjectAccounts(project: string) {
  const { accounts } = useRepositories()
  const t = useTranslations('Accounts')
  const mine = useQuery({ queryKey: ['workers', 'accounts', 'mine'], queryFn: async () => unwrap(await accounts.mine()) })
  const chosen = useQuery({ queryKey: ['projects', project, 'accounts'], queryFn: async () => unwrap(await accounts.project(project)) })
  return {
    loading: mine.isPending || chosen.isPending,
    mine: mine.data ?? [],
    chosen: chosen.data ?? null,
    set: useAction(async (tool: Provider, account: string | null) => unwrap(await accounts.setProject(project, tool, account)), () => t('saved')),
  } as const
}
