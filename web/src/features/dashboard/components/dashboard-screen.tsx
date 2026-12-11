import { Check, Circle, Download } from 'lucide-react'
import type { Task } from '@/domain/models'
import { useState, type ReactNode } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useTranslations } from 'use-intl'
import { routes } from '@/lib/routes'
import { QueryState } from '@/features/shared/page'
import { ActivityList, TaskRow } from '@/features/shared/status'
import { Button } from '@/ui/atoms'
import { Card, CardHeader, LoadMore, PageHeader } from '@/ui/molecules'
import { useDashboardViewModel } from '../use-dashboard-view-model'
import { ImportAgentsDialog } from '@/features/agents/components/import-dialog'
import { PageGuide } from '@/features/shared/page-guide'

export function DashboardScreen() {
  const t = useTranslations('Dashboard')
  const tc = useTranslations('Common')
  const vm = useDashboardViewModel()
  const [importing, setImporting] = useState(false)
  const navigate = useNavigate()
  const setupDone = vm.setup && Object.values(vm.setup).every(Boolean)

  return (
    <>
      <PageHeader guide={<PageGuide page="dashboard" />} title={t('title')} sub={vm.counts ? t('summary', { waiting: vm.counts.tasks_pending, working: vm.activeSessions }) : t('sub')} />
      <QueryState skeleton="dashboard" loading={vm.loading} error={vm.error} onRetry={vm.retry}>
        {vm.counts && (
          <>
            {vm.setup && !setupDone && (
              <Card className="mb-6 p-5">
                <h2 className="text-[16px] font-semibold">{t('welcomeTitle')}</h2>
                <p className="mt-0.5 text-[13px] text-muted">{t('welcomeBody')}</p>
                <ol className="mt-4 grid gap-2 sm:grid-cols-2 lg:grid-cols-5" aria-label={t('welcomeTitle')}>
                  <Step done={vm.setup.worker} label={t('stepWorker')} hint={t('stepWorkerHint')} to={routes.workers} />
                  <Step done={vm.setup.agentTool} label={t('stepTool')} hint={t('stepToolHint')} to={routes.workers} />
                  <Step done={vm.setup.agents} label={t('stepAgents')} hint={t('stepAgentsHint')}>
                    <span className="flex flex-wrap gap-1.5">
                      <Button size="sm" className="h-auto min-h-8 min-w-0 py-1 text-left whitespace-normal" onClick={() => setImporting(true)}>
                        <Download size={14} className="shrink-0" /> {t('stepImport')}
                      </Button>
                      <Link to={routes.agents} className="inline-flex min-h-8 items-center rounded-lg px-2 text-[12.5px] font-medium hover:bg-surface-2">{t('stepCreate')}</Link>
                    </span>
                  </Step>
                  <Step done={vm.setup.projects} label={t('stepProject')} hint={t('stepProjectHint')} to={routes.projects} />
                  <Step done={vm.setup.chats} label={t('stepChat')} hint={t('stepChatHint')} to={routes.agents} />
                </ol>
              </Card>
            )}

            <ul aria-label={t('figures')} className="mb-6 flex flex-wrap gap-x-7 gap-y-2 text-[13px] text-muted">
              <Figure to={routes.projects} n={vm.counts.projects} label={t('projectsN', { n: vm.counts.projects })} note={t('activeProjects', { n: vm.counts.active_projects })} />
              <Figure to={routes.teams} n={vm.counts.teams} label={t('teamsN', { n: vm.counts.teams })} />
              <Figure to={routes.agents} n={vm.counts.agents} label={t('agentsN', { n: vm.counts.agents })} />
            </ul>

            <div className="grid gap-4 lg:grid-cols-3">
              <div className="flex min-w-0 flex-col gap-4 lg:col-span-2">
                <TaskCard title={t('pending')} tasks={vm.pending} empty={t('noPending')} onOpen={() => navigate(routes.tasks)} viewAll={t('viewAll')} />
                <TaskCard title={t('inProgress')} tasks={vm.inProgress} empty={t('noInProgress')} onOpen={() => navigate(routes.tasks)} viewAll={t('viewAll')} />
                <TaskCard title={t('completed')} tasks={vm.completed} empty={t('noCompleted')} onOpen={() => navigate(routes.tasks)} viewAll={t('viewAll')} />
              </div>
              <Card className="self-start">
                <CardHeader title={t('activity')} />
                <ActivityList items={vm.activity.items} empty={tc('noActivity')} />
                <LoadMore className="border-t border-line" shown={vm.activity.items.length} more={vm.activity.more} loading={vm.activity.loadingMore} onMore={vm.activity.showMore} />
              </Card>
            </div>
          </>
        )}
      </QueryState>
      <ImportAgentsDialog open={importing} onOpenChange={setImporting} />
    </>
  )
}

function Step({ done, label, hint, to, children }: { done: boolean; label: string; hint: string; to?: string; children?: ReactNode }) {
  return (
    <li className="flex min-w-0 items-start gap-2.5 rounded-lg border border-line p-3 text-[13px]" aria-label={`${label}${done ? ' (done)' : ''}`}>
      {done ? <Check size={17} className="mt-0.5 shrink-0 text-ok" aria-hidden /> : <Circle size={17} className="mt-0.5 shrink-0 text-muted" aria-hidden />}
      <span className="flex min-w-0 flex-col gap-1">
        {to && !done ? <Link to={to} className="font-medium hover:text-accent hover:underline">{label}</Link> : <span className={done ? 'text-muted line-through' : 'font-medium'}>{label}</span>}
        {!done && <span className="text-[12px] text-muted">{hint}</span>}
        {!done && children}
      </span>
    </li>
  )
}

/** One count on the dashboard's line of figures, linking to its page. */
function Figure({ to, n, label, note }: { to: string; n: number; label: string; note?: string }) {
  return (
    <li>
      <Link to={to} className="group inline-flex items-baseline gap-1.5 rounded-md hover:text-fg">
        <span className="text-[17px] font-semibold text-fg tabular-nums">{n}</span>
        <span className="group-hover:underline">{label}</span>
        {note && <span>· {note}</span>}
      </Link>
    </li>
  )
}

function TaskCard({ title, tasks, empty, onOpen, viewAll }: { title: string; tasks: readonly Task[]; empty: string; onOpen: () => void; viewAll: string }) {
  return (
    <Card>
      <CardHeader title={title} action={tasks.length ? <Button size="sm" variant="ghost" onClick={onOpen}>{viewAll}</Button> : undefined} />
      {tasks.length === 0 ? <p className="px-4 py-5 text-[13px] text-muted">{empty}</p> : <div className="divide-y divide-line">{tasks.map((tk) => <TaskRow key={tk.id} task={tk} onClick={onOpen} />)}</div>}
    </Card>
  )
}
