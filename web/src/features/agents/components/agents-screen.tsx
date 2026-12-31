import { Bot, Download, Plus } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useTranslations } from 'use-intl'
import { routes } from '@/lib/routes'
import { QueryState } from '@/features/shared/page'
import { AgentAvatar, AgentStateBadge, AgentStateDot, ProviderBadge } from '@/features/shared/status'
import { Button } from '@/ui/atoms'
import { Card, Empty, LoadMore, NoResults, PageHeader, SearchInput } from '@/ui/molecules'
import { cn } from '@/lib/utils'
import type { AgentState } from '@/domain/services'
import { useAgentsViewModel } from '../use-agents-view-model'
import { AgentFormDialog } from './agent-form'
import { AgentModel } from './agent-model'
import { ImportAgentsDialog } from './import-dialog'
import { PageGuide } from '@/features/shared/page-guide'
import { AgentName } from '@/features/shared/agent-name'

/** The status filter's choices: everyone, then each state. */
const STATE_FILTERS: readonly (AgentState | '')[] = ['', 'working', 'active', 'inactive']

export function AgentsScreen() {
  const t = useTranslations('Agents')
  const s = useTranslations('AgentState')
  const vm = useAgentsViewModel()
  const [open, setOpen] = useState(false)
  const [importing, setImporting] = useState(false)

  const importButton = (
    <Button onClick={() => setImporting(true)}>
      <Download size={15} /> {t('import')}
    </Button>
  )

  return (
    <>
      <PageHeader guide={<PageGuide page="agents" />} title={t('title')} sub={t('sub')} actions={<>{importButton}<Button variant="primary" onClick={() => setOpen(true)}><Plus size={16} /> {t('new')}</Button></>} />
      <QueryState skeleton="cards" loading={vm.loading} error={vm.error} onRetry={vm.refetch}>
        {vm.agents.length === 0 ? (
          <Card>
            <Empty icon={<Bot size={28} />} title={t('emptyTitle')} action={<div className="flex gap-2">{importButton}<Button variant="primary" onClick={() => setOpen(true)}>{t('new')}</Button></div>}>
              {t('emptyBody')}
            </Empty>
          </Card>
        ) : (
          <>
            <div className="mb-5 flex flex-wrap items-center gap-2">
              <SearchInput className="w-full max-w-sm" label={t('search')} placeholder={t('searchPlaceholder')} value={vm.search} onChange={vm.setSearch} />
              <div role="group" aria-label={s('filter')} className="flex flex-wrap gap-1.5">
                {STATE_FILTERS.map((st) => {
                  const n = st ? vm.counts[st] : vm.counts.working + vm.counts.active + vm.counts.inactive
                  return (
                    <Button key={st || 'all'} size="sm" variant={vm.state === st ? 'primary' : 'ghost'} aria-pressed={vm.state === st} onClick={() => vm.setState(st)}>
                      {st && <AgentStateDot decorative state={st} className="h-2 w-2 ring-0" />}
                      {st ? s(st) : s('all')}
                      <span className="tabular-nums opacity-70">{vm.statusReady || !st ? n : '–'}</span>
                    </Button>
                  )
                })}
              </div>
            </div>
            {vm.filtered.length === 0 ? (
              vm.search.trim() ? (
                <NoResults query={vm.search} onClear={() => vm.setSearch('')} />
              ) : (
                <Card>
                  <Empty icon={<Bot size={24} />} title={t(`noneIn.${vm.state || 'inactive'}`)} action={<Button size="sm" onClick={() => vm.setState('')}>{t('showAll')}</Button>} />
                </Card>
              )
            ) : (
              <div className="flex flex-col gap-7">
                {vm.groups.map((g) => (
                  <section key={g.team?.id ?? 'none'} aria-label={g.team?.name ?? t('noTeam')}>
                    <h2 className="mb-3 flex items-center gap-2 text-[13px] font-semibold tracking-wide text-muted uppercase">
                      <span className="h-2.5 w-2.5 rounded-full" style={{ background: g.team?.color ?? 'var(--muted)' }} />
                      {g.team?.name ?? t('noTeam')} · {g.agents.length}
                    </h2>
                    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                      {g.agents.map((a) => {
                        const st = vm.statusOf(a.id)
                        return (
                          <div key={a.id} className={cn('group relative flex gap-3 rounded-xl border bg-surface p-3.5 transition hover:border-accent/50 hover:shadow-sm', st.state === 'working' ? 'border-ok/50' : 'border-line')}>
                            <span className="relative h-fit shrink-0">
                              <AgentAvatar agent={a} size={40} />
                              {vm.statusReady && <AgentStateDot decorative state={st.state} className="absolute -right-0.5 -bottom-0.5" />}
                            </span>
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-2">
                                {/* The whole card opens the agent; the model picker sits above that link. */}
                                <Link to={routes.agent(a.id)} className="min-w-0 flex-1 truncate font-semibold group-hover:text-accent after:absolute after:inset-0 after:rounded-xl"><AgentName agent={a} /></Link>
                                {vm.statusReady && <AgentStateBadge status={st} />}
                              </div>
                              <p className="truncate text-[12.5px] text-muted">{st.state === 'working' && st.title ? s('workingOn', { title: st.title }) : [a.display_name && a.name, a.description].filter(Boolean).join(' · ')}</p>
                              <div className="mt-2 flex flex-wrap items-center gap-1.5">
                                <ProviderBadge provider={a.provider} local={a.local} />
                                <span className="relative z-10 max-w-full"><AgentModel agent={a} /></span>
                                <span className="text-[12px] text-muted">{t('openTasks', { n: a.open_tasks })}</span>
                              </div>
                            </div>
                          </div>
                        )
                      })}
                    </div>
                  </section>
                ))}
                <LoadMore shown={vm.page.shown} total={vm.page.total} more={vm.page.more} onMore={vm.page.showMore} />
              </div>
            )}
          </>
        )}
      </QueryState>
      <AgentFormDialog open={open} onOpenChange={setOpen} teams={vm.teams} usedNames={vm.agents.map((x) => x.display_name).filter(Boolean)} onSubmit={vm.create.execute} busy={vm.create.isRunning} />
      <ImportAgentsDialog open={importing} onOpenChange={setImporting} />
    </>
  )
}
