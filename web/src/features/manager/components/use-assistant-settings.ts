import { useQuery } from '@tanstack/react-query'
import { useTranslations } from 'use-intl'
import { useRepositories } from '@/composition/repositories'
import type { AssistantKind, LocalServer, ManagerTool } from '@/domain/models'
import { unwrap } from '@/domain/result'
import { useAction } from '@/features/shared/use-action'

/** The settings form's values, as the assistant settings dialog saves them. */
export type AssistantSettingsValues = { display_name: string; model: string; custom_instructions: string; tool: ManagerTool; local: LocalServer; worker: string }

/**
 * One of your assistants' settings and the workers it could run on (both read while the dialog is open), and
 * saving them. Only the manager has a worker of its own, so the worker is saved for it alone.
 */
export function useAssistantSettings(who: AssistantKind, open: boolean) {
  const { manager, workers } = useRepositories()
  const t = useTranslations('ManagerSettings')
  const settings = useQuery({ queryKey: ['assistant-settings', who], queryFn: async () => unwrap(await manager.settings(who)), enabled: open })
  const ws = useQuery({ queryKey: ['workers'], queryFn: async () => unwrap(await workers.list()), enabled: open })
  const save = useAction(
    async ({ worker, ...vals }: AssistantSettingsValues) =>
      unwrap(await manager.updateSettings({ ...vals, display_name: vals.display_name.trim(), model: vals.model.trim(), ...(who === 'manager' ? { worker } : {}) }, who)),
    () => t(`${who}.saved`),
  )
  return { settings, workers: ws.data, save } as const
}
