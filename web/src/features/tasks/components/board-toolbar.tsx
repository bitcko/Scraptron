import { Columns3, List, X } from 'lucide-react'
import { useTranslations } from 'use-intl'
import { PRIORITIES, TASK_KINDS, type Agent } from '@/domain/models'
import { agentOption } from '@/features/shared/options'
import { Button } from '@/ui/atoms'
import { Combobox, SearchInput, Select } from '@/ui/molecules'
import type { Lane, useBoard } from '../use-board'

/** The board's filters (search, agent, kind, priority, label, sprint, blocked), its rows and the board/list switch. */
export function BoardToolbar({ b, agents }: { b: ReturnType<typeof useBoard>; agents: readonly Agent[] }) {
  const t = useTranslations()
  return (
    <div role="search" aria-label={t('Board.filters')} className="flex flex-wrap items-center gap-2">
      <SearchInput className="w-full sm:w-56" inputClassName="text-[13px]" label={t('Board.search')} placeholder={t('Board.searchPlaceholder')} value={b.filter.q} onChange={(v) => b.setFilter('q', v)} />
      <Combobox aria-label={t('Board.agent')} size="sm" className="w-40" value={b.filter.agent} onChange={(v) => b.setFilter('agent', v)}
        options={[{ value: '', label: t('Board.anyAgent') }, { value: 'none', label: t('Common.unassigned') }, ...agents.map((a) => agentOption(a))]} />
      <Select aria-label={t('Tasks.kind')} className="h-8 w-28 text-[13px]" value={b.filter.kind} onChange={(e) => b.setFilter('kind', e.target.value)}>
        <option value="">{t('Board.anyKind')}</option>
        {TASK_KINDS.map((k) => <option key={k} value={k}>{t(`Kinds.${k}`)}</option>)}
      </Select>
      <Select aria-label={t('Tasks.priority')} className="h-8 w-28 text-[13px]" value={b.filter.priority} onChange={(e) => b.setFilter('priority', e.target.value)}>
        <option value="">{t('Board.anyPriority')}</option>
        {PRIORITIES.map((p) => <option key={p} value={p}>{t(`Status.${p}`)}</option>)}
      </Select>
      {b.labels.length > 0 && (
        <Select aria-label={t('Board.label')} className="h-8 w-28 text-[13px]" value={b.filter.label} onChange={(e) => b.setFilter('label', e.target.value)}>
          <option value="">{t('Board.anyLabel')}</option>
          {b.labels.map((l) => <option key={l} value={l}>{l}</option>)}
        </Select>
      )}
      <Select aria-label={t('Board.sprint')} className="h-8 w-32 text-[13px]" value={b.filter.sprint} onChange={(e) => b.setFilter('sprint', e.target.value)}>
        <option value="">{t('Board.anySprint')}</option>
        <option value="in">{t('Board.inSprint')}</option>
        <option value="out">{t('Board.outSprint')}</option>
      </Select>
      <label className="flex cursor-pointer items-center gap-1.5 text-[13px]">
        <input type="checkbox" className="h-3.5 w-3.5" checked={b.filter.blocked} onChange={(e) => b.setFilter('blocked', e.target.checked)} /> {t('Board.onlyBlocked')}
      </label>
      {b.filtered && <Button size="sm" variant="ghost" onClick={b.clearFilter}><X size={13} /> {t('Board.clear')}</Button>}
      <div className="ml-auto flex items-center gap-2">
        <Select aria-label={t('Board.rows')} className="h-8 w-36 text-[13px]" value={b.lane} onChange={(e) => b.setLane(e.target.value as Lane)}>
          {(['none', 'story', 'agent', 'priority'] as const).map((l) => <option key={l} value={l}>{t(`Board.lane.${l}`)}</option>)}
        </Select>
        <div role="group" aria-label={t('Board.view')} className="flex rounded-lg border border-line">
          <Button size="sm" variant={b.view === 'board' ? 'primary' : 'ghost'} aria-pressed={b.view === 'board'} onClick={() => b.setView('board')}><Columns3 size={13} /> {t('Board.board')}</Button>
          <Button size="sm" variant={b.view === 'list' ? 'primary' : 'ghost'} aria-pressed={b.view === 'list'} onClick={() => b.setView('list')}><List size={13} /> {t('Board.list')}</Button>
        </div>
      </div>
    </div>
  )
}
