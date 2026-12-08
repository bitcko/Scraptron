import { Bot, Download, Plus, Search } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useTranslations } from 'use-intl'
import { routes } from '@/lib/routes'
import { QueryState } from '@/features/shared/page'
import { AgentAvatar, ProviderBadge } from '@/features/shared/status'
import { Button, Input } from '@/ui/atoms'
import { Card, Empty, PageHeader } from '@/ui/molecules'
import { useAgentsViewModel } from '../use-agents-view-model'
import { displayName } from '@/domain/services'
import { AgentFormDialog } from './agent-form'
import { ImportAgentsDialog } from './import-dialog'

export function AgentsScreen() {
  const t = useTranslations('Agents')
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
      <PageHeader title={t('title')} sub={t('sub')} actions={<>{importButton}<Button variant="primary" onClick={() => setOpen(true)}><Plus size={16} /> {t('new')}</Button></>} />
      <QueryState skeleton="cards" loading={vm.loading} error={vm.error} onRetry={vm.refetch}>
        {vm.agents.length === 0 ? (
          <Card>
            <Empty icon={<Bot size={28} />} title={t('emptyTitle')} action={<div className="flex gap-2">{importButton}<Button variant="primary" onClick={() => setOpen(true)}>{t('new')}</Button></div>}>
              {t('emptyBody')}
            </Empty>
          </Card>
        ) : (
          <>
            <label className="relative mb-5 block max-w-sm">
              <Search size={15} className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-muted" />
              <Input className="pl-9" placeholder={t('search')} aria-label={t('search')} value={vm.search} onChange={(e) => vm.setSearch(e.target.value)} />
            </label>
            <div className="flex flex-col gap-7">
              {vm.groups.map((g) => (
                <section key={g.team?.id ?? 'none'} aria-label={g.team?.name ?? t('noTeam')}>
                  <h2 className="mb-3 flex items-center gap-2 text-[13px] font-semibold tracking-wide text-muted uppercase">
                    <span className="h-2.5 w-2.5 rounded-full" style={{ background: g.team?.color ?? 'var(--muted)' }} />
                    {g.team?.name ?? t('noTeam')} · {g.agents.length}
                  </h2>
                  <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                    {g.agents.map((a) => (
                      <Link key={a.id} to={routes.agent(a.id)} className="group flex gap-3 rounded-xl border border-line bg-surface p-3.5 transition hover:border-accent/50 hover:shadow-sm">
                        <AgentAvatar agent={a} size={40} />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2">
                            <p className="truncate font-semibold group-hover:text-accent">{displayName(a)}{a.display_name && <span className="ml-1.5 text-[12px] font-normal text-muted">{a.name}</span>}</p>
                          </div>
                          <p className="truncate text-[12.5px] text-muted">{a.role || a.description}</p>
                          <div className="mt-2 flex flex-wrap items-center gap-1.5">
                            <ProviderBadge provider={a.provider} local={a.local} />
                            <span className="text-[12px] text-muted">{t('openTasks', { n: a.open_tasks })}</span>
                          </div>
                        </div>
                      </Link>
                    ))}
                  </div>
                </section>
              ))}
            </div>
          </>
        )}
      </QueryState>
      <AgentFormDialog open={open} onOpenChange={setOpen} teams={vm.teams} usedNames={vm.agents.map((x) => x.display_name).filter(Boolean)} onSubmit={vm.create.execute} busy={vm.create.isRunning} />
      <ImportAgentsDialog open={importing} onOpenChange={setImporting} />
    </>
  )
}
