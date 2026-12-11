import { FolderKanban, Plus } from 'lucide-react'
import { WorkspaceLine } from './workspace-line'
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useTranslations } from 'use-intl'
import { routes } from '@/lib/routes'
import { QueryState } from '@/features/shared/page'
import { AgentAvatar, ProjectStatusBadge } from '@/features/shared/status'
import { Badge, Button } from '@/ui/atoms'
import { Card, Empty, LoadMore, NoResults, PageHeader, SearchInput } from '@/ui/molecules'
import { useProjectsViewModel } from '../use-projects-view-model'
import { ProjectFormDialog } from './project-form'
import { PageGuide } from '@/features/shared/page-guide'

export function ProjectsScreen() {
  const t = useTranslations('Projects')
  const vm = useProjectsViewModel()
  const [open, setOpen] = useState(false)

  return (
    <>
      <PageHeader guide={<PageGuide page="projects" />}
        title={t('title')}
        sub={t('sub')}
        actions={
          <Button variant="primary" onClick={() => setOpen(true)}>
            <Plus size={16} /> {t('new')}
          </Button>
        }
      />
      <QueryState skeleton="cards" loading={vm.loading} error={vm.error} onRetry={vm.refetch}>
        {vm.projects.length === 0 ? (
          <Card>
            <Empty icon={<FolderKanban size={28} />} title={t('emptyTitle')} action={<Button variant="primary" onClick={() => setOpen(true)}>{t('new')}</Button>}>
              {t('emptyBody')}
            </Empty>
          </Card>
        ) : (
          <>
          {vm.projects.length > 1 && <SearchInput className="mb-5 w-full max-w-sm" label={t('search')} placeholder={t('searchPlaceholder')} value={vm.list.query} onChange={vm.list.setQuery} />}
          {vm.list.found.length === 0 && <NoResults query={vm.list.query} onClear={() => vm.list.setQuery('')} />}
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {vm.list.page.items.map((p) => {
              const people = vm.agents.filter((a) => p.agent_ids.includes(a.id) || vm.teams.some((tm) => p.team_ids.includes(tm.id) && tm.member_ids.includes(a.id)))
              const owner = vm.ownerOf(p)
              return (
                <Link key={p.id} to={routes.project(p.id)} className="group rounded-xl border border-line bg-surface p-4 transition hover:border-accent/50 hover:shadow-sm">
                  <div className="flex items-start gap-2">
                    <h2 className="min-w-0 flex-1 truncate text-[16px] font-semibold group-hover:text-accent">{p.name}</h2>
                    <ProjectStatusBadge status={p.status} />
                  </div>
                  {owner && (
                    <div className="mt-1.5">
                      <Badge tone="violet">{t('ownedBy', { name: owner })}</Badge>
                    </div>
                  )}
                  <p className="mt-1 line-clamp-2 min-h-10 text-[13px] text-muted">{p.description || '—'}</p>
                  <p className="mt-3 flex items-center gap-1.5 truncate font-mono text-[12px] text-muted">
                    <WorkspaceLine project={p} />
                  </p>
                  <div className="mt-3 flex items-center gap-3 border-t border-line pt-3 text-[12px] text-muted">
                    <div className="flex -space-x-2">
                      {people.slice(0, 5).map((a) => (
                        <span key={a.id} className="rounded-full ring-2 ring-surface">
                          <AgentAvatar agent={a} size={24} />
                        </span>
                      ))}
                    </div>
                    <span className="ml-auto">{t('openTasks', { n: p.open_tasks })}</span>
                    <span>{t('doneTasks', { n: p.done_tasks })}</span>
                  </div>
                </Link>
              )
            })}
          </div>
          <LoadMore shown={vm.list.page.shown} total={vm.list.page.total} more={vm.list.page.more} onMore={vm.list.page.showMore} />
          </>
        )}
      </QueryState>
      <ProjectFormDialog open={open} onOpenChange={setOpen} onSubmit={vm.create.execute} busy={vm.create.isRunning} />
    </>
  )
}
