import { useState } from 'react'
import { useTranslations } from 'use-intl'
import { TASK_STATUSES, type Task } from '@/domain/models'
import { dueText } from '@/domain/services'
import { TaskStatusBadge } from '@/features/shared/status'
import { usePaged } from '@/features/shared/use-paged'
import { cn } from '@/lib/utils'
import { PHONE, useMedia } from '@/lib/use-media'
import { LoadMore } from '@/ui/molecules'
import { useAgentLabel } from '@/features/shared/use-agent-label'
import { RANK, type SortKey } from './board-helpers'

/** The same cards as a table, sorted by a column you pick. */
export function TaskList({ tasks, onOpen }: { tasks: readonly Task[]; onOpen: (t: Task) => void }) {
  const t = useTranslations()
  const agentLabel = useAgentLabel()
  const [key, setKey] = useState<SortKey>('status')
  const sorted = [...tasks].sort((a, b) =>
    key === 'title' ? a.title.localeCompare(b.title)
      : key === 'priority' ? RANK[a.priority] - RANK[b.priority]
        : key === 'due' ? (a.due_at ?? '9999').localeCompare(b.due_at ?? '9999')
          : TASK_STATUSES.indexOf(a.status) - TASK_STATUSES.indexOf(b.status) || a.position - b.position,
  )
  // A long list grows a page at a time; a new sort starts at the top again.
  const page = usePaged(sorted, key, 50)
  const head = (k: SortKey, label: string) => (
    <th scope="col" aria-sort={key === k ? 'ascending' : 'none'} className="px-2 py-2 text-left font-semibold">
      <button type="button" onClick={() => setKey(k)} className={cn('hover:text-fg', key === k ? 'text-fg' : 'text-muted')}>{label}</button>
    </th>
  )
  const phone = useMedia(PHONE)
  if (phone) {
    // A phone gets the rows as a list: the title, then what the table's columns would say.
    return (
      <ul className="divide-y divide-line rounded-xl border border-line" aria-label={t('Board.list')}>
        {page.items.map((x) => (
          <li key={x.id}>
            <button type="button" className="flex w-full flex-col gap-1 px-3 py-2.5 text-left" onClick={() => onOpen(x)}>
              <span className="font-medium">{x.title}</span>
              <span className="flex flex-wrap items-center gap-1.5 text-[12px] text-muted">
                <TaskStatusBadge status={x.status} />
                <span>{t(`Kinds.${x.kind}`)}</span>·<span>{t(`Status.${x.priority}`)}</span>·<span>{agentLabel(x.assignee_id, x.assignee_name) ?? t('Common.unassigned')}</span>
                {x.due_at && <><span>·</span><span>{dueText(x.due_at, true)}</span></>}
              </span>
            </button>
          </li>
        ))}
        {sorted.length === 0 && <li className="p-4 text-center text-[13px] text-muted">{t('Board.nothing')}</li>}
        {page.more && <li><LoadMore shown={page.shown} total={page.total} more={page.more} onMore={page.showMore} /></li>}
      </ul>
    )
  }
  return (
    <div className="overflow-x-auto rounded-xl border border-line">
      <table className="w-full text-[13px]">
        <thead className="border-b border-line bg-surface-2/60 text-[12px]">
          <tr>
            {head('title', t('Tasks.titleField'))}
            <th scope="col" className="px-2 py-2 text-left font-semibold text-muted">{t('Tasks.kind')}</th>
            {head('status', t('Tasks.status'))}
            {head('priority', t('Tasks.priority'))}
            <th scope="col" className="px-2 py-2 text-left font-semibold text-muted">{t('Tasks.assignee')}</th>
            {head('due', t('Board.dueColumn'))}
          </tr>
        </thead>
        <tbody>
          {page.items.map((x) => (
            <tr key={x.id} className="border-b border-line/60 last:border-0">
              <td className="px-2 py-1.5"><button type="button" className="text-left font-medium hover:text-accent" onClick={() => onOpen(x)}>{x.title}</button></td>
              <td className="px-2 py-1.5 text-muted">{t(`Kinds.${x.kind}`)}</td>
              <td className="px-2 py-1.5"><TaskStatusBadge status={x.status} /></td>
              <td className="px-2 py-1.5 text-muted">{t(`Status.${x.priority}`)}</td>
              <td className="px-2 py-1.5 text-muted">{agentLabel(x.assignee_id, x.assignee_name) ?? t('Common.unassigned')}</td>
              <td className="px-2 py-1.5 text-muted">{x.due_at ? dueText(x.due_at, true) : ''}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {sorted.length === 0 && <p className="p-4 text-center text-[13px] text-muted">{t('Board.nothing')}</p>}
      <LoadMore className="border-t border-line" shown={page.shown} total={page.total} more={page.more} onMore={page.showMore} />
    </div>
  )
}
