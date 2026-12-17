import { useQuery } from '@tanstack/react-query'
import { useTranslations } from 'use-intl'
import { useRepositories } from '@/composition/repositories'
import type { AssistantKind, LocalServer, ManagerTool, PlanApproval } from '@/domain/models'
import { unwrap } from '@/domain/result'
import { useAction } from '@/features/shared/use-action'

/** The settings form's values, as the assistant settings dialog saves them. */
export type AssistantSettingsValues = { display_name: string; model: string; custom_instructions: string; tool: ManagerTool; local: LocalServer; worker: string; account: string; plan_approval: PlanApproval }

/**
 * One of your assistants' settings and the workers it could run on (both read while the dialog is open), and
 * saving them. Only the manager has a worker, an account and a plan approval setting of its own, so they are
 * saved for it alone (the others follow their project's, and their proposals always wait).
 */
export function useAssistantSettings(who: AssistantKind, open: boolean) {
  const { manager, workers, accounts } = useRepositories()
  const t = useTranslations('ManagerSettings')
  const settings = useQuery({ queryKey: ['assistant-settings', who], queryFn: async () => unwrap(await manager.settings(who)), enabled: open })
  const ws = useQuery({ queryKey: ['workers'], queryFn: async () => unwrap(await workers.list()), enabled: open })
  const mine = useQuery({ queryKey: ['workers', 'accounts', 'mine'], queryFn: async () => unwrap(await accounts.mine()), enabled: open && who === 'manager' })
  const save = useAction(
    async ({ worker, account, plan_approval, ...vals }: AssistantSettingsValues) =>
      unwrap(await manager.updateSettings({ ...vals, display_name: vals.display_name.trim(), model: vals.model.trim(), ...(who === 'manager' ? { worker, account, plan_approval } : {}) }, who)),
    () => t(`${who}.saved`),
  )
  return { settings, workers: ws.data, accounts: mine.data ?? [], save } as const
}
