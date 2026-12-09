import { useTranslations } from 'use-intl'
import type { Agent, Task } from '@/domain/models'
import { displayName } from '@/domain/services'
import { AgentAvatar, TaskStatusBadge } from '@/features/shared/status'

/** Open work in this office: each agent's tasks (most urgent first), then the tasks nobody has yet. */
export function OfficeBoard({ agents, tasksOf, unassigned, anyOpen, onPick }: {
  agents: Agent[]
  tasksOf: (agentId: string) => Task[]
  unassigned: Task[]
  anyOpen: boolean
  onPick: (agentId: string) => void
}) {
  const t = useTranslations('Office')
  return (
    <>
      {agents.map((a) => {
        const list = tasksOf(a.id)
        if (!list.length) return null
        return (
          <section key={a.id} className="mb-2">
            <button type="button" onClick={() => onPick(a.id)} className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-1.5 py-1.5 text-left hover:bg-surface-2">
              <AgentAvatar agent={a} size={24} />
              <span className="min-w-0 flex-1 truncate text-[13px] font-semibold">{displayName(a)}</span>
              <span className="text-[12px] text-muted">{list.length}</span>
            </button>
            <ul className="ml-8 flex flex-col gap-1">
              {list.map((x) => (
                <li key={x.id} className="flex items-center gap-2 text-[12.5px]">
                  <span className="min-w-0 flex-1 truncate">{x.title}</span>
                  <TaskStatusBadge status={x.status} />
                </li>
              ))}
            </ul>
          </section>
        )
      })}
      {unassigned.length > 0 && (
        <section className="mt-2 border-t border-line pt-2">
          <p className="px-1.5 pb-1 text-[12.5px] font-semibold">{t('unassigned', { n: unassigned.length })}</p>
          <ul className="flex flex-col gap-1">
            {unassigned.map((x) => (
              <li key={x.id} className="flex items-center gap-2 px-1.5 text-[12.5px]">
                <span className="min-w-0 flex-1 truncate">{x.title}</span>
                <span className="text-muted">{x.project_name}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
      {!anyOpen && <p className="p-4 text-center text-[13px] text-muted">{t('noOpenTasks')}</p>}
    </>
  )
}
