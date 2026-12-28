import { Activity, Bot, FolderKanban, Users, type LucideIcon } from 'lucide-react'
import type { Task } from '@/domain/models'
import { Link, useNavigate } from 'react-router-dom'
import { useTranslations } from 'use-intl'
import { routes } from '@/lib/routes'
import { QueryState } from '@/features/shared/page'
import { ActivityList, TaskRow } from '@/features/shared/status'
import { Button } from '@/ui/atoms'
import { Card, CardHeader, LoadMore, PageHeader } from '@/ui/molecules'
import { useDashboardViewModel } from '../use-dashboard-view-model'
import { PageGuide } from '@/features/shared/page-guide'
import { DayChart, StatusChart } from './dashboard-charts'

export function DashboardScreen() {
  const t = useTranslations('Dashboard')
  const tc = useTranslations('Common')
  const vm = useDashboardViewModel()
  const navigate = useNavigate()

  return (
    <>
      <PageHeader guide={<PageGuide page="dashboard" />} title={t('title')} sub={vm.counts ? t('summary', { waiting: vm.counts.tasks_pending, working: vm.activeSessions }) : t('sub')} />
      <QueryState skeleton="dashboard" loading={vm.loading} error={vm.error} onRetry={vm.retry}>
        {vm.counts && (
          <>
            <ul aria-label={t('figures')} className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
              <Figure to={routes.projects} icon={FolderKanban} n={vm.counts.projects} label={t('projectsN', { n: vm.counts.projects })} note={t('activeProjects', { n: vm.counts.active_projects })} />
              <Figure to={routes.teams} icon={Users} n={vm.counts.teams} label={t('teamsN', { n: vm.counts.teams })} />
              <Figure to={routes.agents} icon={Bot} n={vm.counts.agents} label={t('agentsN', { n: vm.counts.agents })} />
              <Figure to={routes.office} icon={Activity} n={vm.activeSessions} label={t('workingN', { n: vm.activeSessions })} />
            </ul>

            <div className="mb-6 grid gap-4 lg:grid-cols-3">
              <StatusChart counts={vm.counts} />
              <DayChart title={t('turnsChart')} tone="bg-accent" days={vm.daily.map((d) => ({ date: d.date, n: d.turns }))} line={(date, n) => t('dayTurns', { date, n })} />
              <DayChart title={t('doneChart')} tone="bg-ok" days={vm.daily.map((d) => ({ date: d.date, n: d.done }))} line={(date, n) => t('dayDone', { date, n })} />
            </div>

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
    </>
  )
}

/** One count as a card at the top of the dashboard, linking to its page. */
function Figure({ to, icon: Icon, n, label, note }: { to: string; icon: LucideIcon; n: number; label: string; note?: string }) {
  return (
    <li className="min-w-0">
      <Link to={to} className="group flex h-full flex-col rounded-xl border border-line bg-surface p-4 transition-colors hover:border-accent/50 hover:bg-surface-2">
        <span className="flex items-start justify-between gap-2">
          <span className="text-[26px] leading-none font-semibold tracking-[-0.025em] tabular-nums">{n}</span>
          <Icon size={18} aria-hidden className="shrink-0 text-muted transition-colors group-hover:text-accent" />
        </span>
        <span className="mt-2 text-[13px] font-medium"> {label}</span>
        {note && <span className="mt-0.5 text-[12px] text-muted">{note}</span>}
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
