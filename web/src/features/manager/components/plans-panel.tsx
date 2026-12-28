import { ChevronRight, ClipboardList, X } from 'lucide-react'
import { useId, useState, type ReactNode } from 'react'
import { useTranslations } from 'use-intl'
import { QueryState } from '@/features/shared/page'
import { cn } from '@/lib/utils'
import { Badge, Button } from '@/ui/atoms'
import { Card, Empty, LoadMore, SearchInput } from '@/ui/molecules'
import { usePlansPanel } from '../use-plans'
import { ChangeSummary, PendingChange, PendingPlan, PlanSummary } from './plan-cards'

/** Beside the CEO Manager's chat (over it on a small screen): what waits for you from any chat, and the past plans. */
export function PlansPanel({ onClose, className }: { onClose: () => void; className?: string }) {
  const t = useTranslations('Manager')
  const common = useTranslations('Common')
  const vm = usePlansPanel()
  const waiting = vm.pending.length + vm.pendingChanges.length
  const searching = vm.query.trim() !== ''
  return (
    <section aria-label={t('plans')} className={cn('flex min-h-0 flex-col bg-bg', className)}>
      <div className="flex flex-col gap-2 border-b border-line px-4 py-3">
        <div className="flex items-center gap-2">
          <h2 className="flex flex-1 items-center gap-2 text-[15px] font-semibold"><ClipboardList size={17} aria-hidden /> {t('plans')}</h2>
          <Button size="icon" variant="ghost" aria-label={common('close')} onClick={onClose}><X size={16} aria-hidden /></Button>
        </div>
        {vm.anything && <SearchInput value={vm.query} onChange={vm.setQuery} label={t('searchPlans')} placeholder={t('searchPlaceholder')} />}
      </div>
      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-4">
        <QueryState skeleton="list" loading={vm.loading} error={vm.error} onRetry={vm.retry}>
          <Group title={t('waiting')} count={waiting} tone={waiting ? 'amber' : 'slate'}>
            {vm.pendingChanges.map((c) => <PendingChange key={c.id} change={c} busy={vm.decideChange.isRunning} onDecide={(approve) => vm.decideChange.execute(c.id, approve)} />)}
            {waiting === 0 && (searching ? <p className="px-1 text-[13px] text-muted">{t('noMatches', { query: vm.query })}</p> : <Card><Empty title={t('noPlans')}>{t('noPlansBody')}</Empty></Card>)}
            {vm.pending.map((p, i) => <PendingPlan key={p.id} plan={p} agents={vm.agents} busy={vm.decide.isRunning} defaultOpen={i === 0} searching={searching} onDecide={(d) => vm.decide.execute(p.id, d)} />)}
          </Group>
          {(vm.others.length > 0 || vm.morePlans.hasNextPage) && (
            <Group title={t('history')} count={vm.others.length}>
              {vm.others.map((p) => <PlanSummary key={p.id} plan={p} searching={searching} />)}
              <LoadMore shown={vm.others.length} more={vm.morePlans.hasNextPage} loading={vm.morePlans.isFetchingNextPage} onMore={() => void vm.morePlans.fetchNextPage()} />
            </Group>
          )}
          {(vm.decidedChanges.length > 0 || vm.moreChanges.hasNextPage) && (
            <Group title={t('changesHistory')} count={vm.decidedChanges.length}>
              {vm.decidedChanges.map((c) => <ChangeSummary key={c.id} change={c} />)}
              <LoadMore shown={vm.decidedChanges.length} more={vm.moreChanges.hasNextPage} loading={vm.moreChanges.isFetchingNextPage} onMore={() => void vm.moreChanges.fetchNextPage()} />
            </Group>
          )}
        </QueryState>
      </div>
    </section>
  )
}

/** A part of the plans list that folds away: waiting, earlier plans, earlier changes. */
function Group({ title, count, tone = 'slate', children }: { title: string; count: number; tone?: 'amber' | 'slate'; children: ReactNode }) {
  const [open, setOpen] = useState(true)
  const id = useId()
  return (
    <div className="flex flex-col gap-3">
      <h3 className="text-[14px] font-semibold">
        <button type="button" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)} className="flex w-full cursor-pointer items-center gap-2 rounded-md py-0.5 text-left hover:text-accent">
          <ChevronRight size={15} aria-hidden className={cn('shrink-0 text-muted transition-transform motion-reduce:transition-none', open && 'rotate-90')} />
          <span>{title}</span> <Badge tone={tone}>{count}</Badge>
        </button>
      </h3>
      {open && <div id={id} className="flex flex-col gap-3">{children}</div>}
    </div>
  )
}

