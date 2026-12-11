import { Trash2 } from 'lucide-react'
import { useState } from 'react'
import { useTranslations } from 'use-intl'
import { TASK_STATUSES, type Agent, type Task, type TaskStatus } from '@/domain/models'
import { agentOption } from '@/features/shared/options'
import { Button, Input } from '@/ui/atoms'
import { Combobox, Select } from '@/ui/molecules'
import { useConfirm } from '@/ui/organisms/confirm'
import type { useBoard } from '../use-board'
import type { Actions } from './board-helpers'

/** Several cards at once: move, assign, label or delete them. */
export function BulkBar({ b, tasks, agents, actions, move }: { b: ReturnType<typeof useBoard>; tasks: readonly Task[]; agents: readonly Agent[]; actions: Actions; move: (t: Task, s: TaskStatus) => Promise<void> }) {
  const t = useTranslations()
  const confirm = useConfirm()
  const [label, setLabel] = useState('')
  const chosen = tasks.filter((x) => b.selected.includes(x.id))
  const each = async (fn: (x: Task) => Promise<unknown>) => {
    for (const x of chosen) await fn(x).catch(() => undefined)
    b.clearSelected()
  }
  return (
    <div role="toolbar" aria-label={t('Board.selection')} className="flex flex-wrap items-center gap-2 rounded-xl border border-accent/40 bg-accent-soft/40 px-3 py-2 text-[13px]">
      <span className="font-medium">{t('Board.selected', { n: chosen.length })}</span>
      <Select aria-label={t('Board.moveAll')} className="h-8 w-36 text-[13px]" value="" onChange={(e) => {
        // Read now: the select is back to its prompt by the second card.
        const to = e.target.value as TaskStatus
        if (to) void each((x) => move(x, to))
      }}>
        <option value="">{t('Board.moveAll')}</option>
        {TASK_STATUSES.map((s) => <option key={s} value={s}>{t(`Status.${s}`)}</option>)}
      </Select>
      <Combobox aria-label={t('Board.assignAll')} size="sm" className="w-40" value="" onChange={(v) => void each((x) => actions.update.execute(x.id, { assignee_id: v === 'none' ? null : v }))}
        options={[{ value: '', label: t('Board.assignAll') }, { value: 'none', label: t('Common.unassigned') }, ...agents.map((a) => agentOption(a))]} />
      <div className="flex gap-1">
        <Input aria-label={t('Board.labelAll')} placeholder={t('Board.labelAll')} className="h-8 w-32 text-[13px]" value={label} onChange={(e) => setLabel(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && label.trim()) {
              e.preventDefault()
              void each((x) => actions.update.execute(x.id, { labels: [...x.labels, label.trim()] })).then(() => setLabel(''))
            }
          }} />
      </div>
      <Button size="sm" variant="ghost" className="text-danger" onClick={async () => {
        if (await confirm({ title: t('Board.deleteTitle', { n: chosen.length }), body: chosen.map((x) => x.title).join(', '), confirm: t('Common.delete'), cancel: t('Common.cancel'), danger: true })) await each((x) => actions.remove.execute(x.id))
      }}><Trash2 size={13} /> {t('Common.delete')}</Button>
      <Button size="sm" variant="ghost" className="ml-auto" onClick={b.clearSelected}>{t('Board.clearSelection')}</Button>
    </div>
  )
}
