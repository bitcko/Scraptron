import { ArrowLeft, CircleDot, Orbit, Flag, GitBranch, GitPullRequest, History, KeyRound, MessagesSquare, NotebookText, Pencil, Plus, Settings2, SquareKanban, Trash2, Users } from 'lucide-react'
import { ImportIssuesDialog } from './import-issues'
import { NewIssueDialog } from './new-issue'
import { WorkspaceLine } from './workspace-line'
import { useEffect, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { useTranslations } from 'use-intl'
import { routes } from '@/lib/routes'
import { QueryState } from '@/features/shared/page'
import { ActivityList, AgentAvatar, ProjectStatusBadge } from '@/features/shared/status'
import { KanbanBoard } from '@/features/tasks/components/kanban-board'
import { TaskFormDialog } from '@/features/tasks/components/task-form'
import { useTaskActions } from '@/features/tasks/use-tasks-view-model'
import type { Task } from '@/domain/models'
import { displayName, isOpenTask } from '@/domain/services'
import { Button } from '@/ui/atoms'
import { Card, CardHeader, CheckList, Empty, LoadMore, Tabs } from '@/ui/molecules'
import { Dialog, DialogFooter } from '@/ui/organisms'
import { useConfirm } from '@/ui/organisms/confirm'
import { ProjectChats } from '@/features/history/components/project-chats'
import { useProjectViewModel } from '../use-projects-view-model'
import { ProjectFormDialog } from './project-form'
import { ProjectAccountsDialog } from './project-accounts'
import { MembersCard } from '@/features/people/members-card'
import { ProjectMemoryCard } from '@/features/memory/memory-cards'
import { ProductOwnerCard } from '@/features/product-owner/product-owner-card'
import { FilesCard } from '@/features/files/files-card'
import { ScrumCard } from '@/features/scrum/scrum-card'
import { RepoStatus } from './repo-status'
import { useRepoCheck } from '../use-repo-check'
import { LinkRepoDialog } from './link-repo-dialog'
import { AssignWizard } from '@/features/tasks/components/assign-wizard'
import { Badge } from '@/ui/atoms'
import { PageGuide } from '@/features/shared/page-guide'

const TABS = ['chats', 'board', 'plan', 'people', 'knowledge', 'activity'] as const
type Tab = (typeof TABS)[number]

export function ProjectScreen() {
  const { id = '' } = useParams()
  const t = useTranslations()
  const vm = useProjectViewModel(id)
  const tasks = useTaskActions()
  const confirm = useConfirm()
  const navigate = useNavigate()
  const [editing, setEditing] = useState(false)
  const [accounts, setAccounts] = useState(false)
  const [managing, setManaging] = useState<'teams' | 'agents' | null>(null)
  const [task, setTask] = useState<Task | 'new' | null>(null)
  const [assigning, setAssigning] = useState(false)
  const [importing, setImporting] = useState(false)
  const [writingIssue, setWritingIssue] = useState(false)
  const repoCheck = useRepoCheck()
  const [linking, setLinking] = useState(false)
  // The open section is in the address, so a link or the back button returns to it.
  const [params, setParams] = useSearchParams()
  const tab: Tab = TABS.find((x) => x === params.get('tab')) ?? 'chats'
  const setTab = (next: Tab) => setParams((was) => {
    const to = new URLSearchParams(was)
    if (next === 'chats') to.delete('tab')
    else to.set('tab', next)
    return to
  }, { replace: true })
  const repoKey = vm.project ? `${vm.project.repo_url}|${vm.project.default_branch}|${vm.project.preferred_worker_id ?? ''}` : ''
  // Check the repository from its worker when the page opens (and after the settings change).
  useEffect(() => {
    if (vm.project?.repo_url && vm.project.workspace_kind === 'git') void repoCheck.run({ repo_url: vm.project.repo_url, branch: vm.project.default_branch, worker_id: vm.project.preferred_worker_id, project_id: vm.project.id })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [repoKey])

  if (vm.notFound)
    return (
      <Card>
        <Empty title={t('Projects.notFound')} action={<Link to={routes.projects}><Button>{t('Projects.back')}</Button></Link>} />
      </Card>
    )

  const p = vm.project
  // Missing role = local mode (no accounts): you can do everything.
  const canManage = (p?.my_role ?? 'manager') === 'manager'
  const canEdit = (p?.my_role ?? 'manager') !== 'viewer'
  const del = async () => {
    if (!p) return
    const yes = await confirm({ title: t('Projects.deleteTitle', { name: p.name }), body: t('Projects.deleteBody'), confirm: t('Common.delete'), cancel: t('Common.cancel'), danger: true })
    if (yes && (await vm.remove.execute()) !== undefined) navigate(routes.projects)
  }

  return (
    <QueryState skeleton="detail" loading={vm.loading} error={vm.error} onRetry={vm.retry}>
      {p && (
        <>
          <Link to={routes.projects} className="mb-3 inline-flex items-center gap-1 text-[13px] text-muted hover:text-fg">
            <ArrowLeft size={14} /> {t('Projects.back')}
          </Link>
          <div className="mb-6 flex flex-wrap items-start gap-3">
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-[22px] font-semibold tracking-tight">{p.name}</h1>
                <PageGuide page="project" />
                <ProjectStatusBadge status={p.status} />
                {p.my_role && p.my_role !== 'manager' && <Badge tone="slate">{t(`Roles.${p.my_role}`)}</Badge>}
                {vm.owner && <Badge tone="violet">{t('Projects.ownedBy', { name: vm.owner })}</Badge>}
              </div>
              {p.description && <p className="mt-1 max-w-3xl text-muted">{p.description}</p>}
              <p className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 font-mono text-[12px] text-muted">
                <WorkspaceLine project={p} />
                {p.workspace_kind === 'git' && <span className="flex items-center gap-1.5"><GitBranch size={13} /> {p.default_branch}</span>}
              </p>
              {p.repo_url && p.workspace_kind === 'git' && <div className="mt-2 max-w-3xl"><RepoStatus compact={false} loading={repoCheck.loading} check={repoCheck.check} error={repoCheck.error} branch={p.default_branch} /></div>}
            </div>
            <div className="flex gap-2">
              <Button variant="primary" onClick={() => navigate(routes.projectOffice(p.id))}><Orbit size={15} /> {t('Projects.enterOffice')}</Button>
              {canManage && <Button onClick={() => setEditing(true)}><Pencil size={15} /> {t('Common.edit')}</Button>}
              {canManage && <Button onClick={() => setAccounts(true)}><KeyRound size={15} /> {t('Accounts.projectButton')}</Button>}
              {canManage && <Button variant="ghost" onClick={del} aria-label={t('Common.delete')}><Trash2 size={15} /></Button>}
            </div>
          </div>

          <Tabs
            label={t('Projects.tabs.label')}
            value={tab}
            onChange={setTab}
            items={[
              { id: 'chats', label: t('Projects.tabs.chats'), icon: <MessagesSquare size={14} aria-hidden /> },
              { id: 'board', label: t('Projects.tabs.board'), icon: <SquareKanban size={14} aria-hidden />, count: vm.tasks.filter(isOpenTask).length },
              { id: 'plan', label: t('Projects.tabs.plan'), icon: <Flag size={14} aria-hidden /> },
              { id: 'people', label: t('Projects.tabs.people'), icon: <Users size={14} aria-hidden /> },
              { id: 'knowledge', label: t('Projects.tabs.knowledge'), icon: <NotebookText size={14} aria-hidden /> },
              { id: 'activity', label: t('Projects.tabs.activity'), icon: <History size={14} aria-hidden /> },
            ]}
          >
            {tab === 'chats' && <ProjectChats projectId={p.id} canStart={canEdit} />}
            {tab === 'board' && (
              <>
                  <div className="mb-3 flex flex-wrap items-center gap-2">
                    <h2 className="flex-1 text-[16px] font-semibold">{t('Projects.tasksTitle')}</h2>
                    {canEdit ? (
                      <span className="flex flex-wrap gap-2">
                        {p.workspace_kind === 'git' && p.repo_url && (
                          <>
                            <Button size="sm" onClick={() => setImporting(true)}><GitPullRequest size={15} /> {t('Import.button')}</Button>
                            <Button size="sm" onClick={() => setWritingIssue(true)}><CircleDot size={15} /> {t('NewIssue.button')}</Button>
                          </>
                        )}
                        <Button size="sm" onClick={() => setTask('new')}><Plus size={15} /> {t('Tasks.new')}</Button>
                        <Button size="sm" variant="primary" onClick={() => setAssigning(true)}>{t('Assign.button')}</Button>
                      </span>
                    ) : (
                      <span className="text-[12px] text-muted">{t('Members.viewerNote')}</span>
                    )}
                  </div>
                  <KanbanBoard tasks={vm.tasks} agents={vm.agents} projects={[p]} projectId={p.id} actions={tasks} onOpen={setTask} />
              </>
            )}
            {tab === 'plan' && (
              <>
                <ProductOwnerCard project={p} canEdit={canEdit} />
                <ScrumCard project={p} agents={vm.agents} canEdit={canEdit} canManage={canManage} />
              </>
            )}
            {tab === 'people' && (
              <>
              <div className="mb-6 grid gap-4 md:grid-cols-2">
                <Card>
                  <CardHeader title={t('Projects.teamsTitle')} sub={t('Projects.teamsSub')} action={canManage && <Button size="sm" variant="ghost" onClick={() => setManaging('teams')}><Settings2 size={14} /> {t('Projects.manage')}</Button>} />
                  <div className="flex flex-wrap gap-2 p-4">
                    {vm.projectTeams.length === 0 && <p className="text-[13px] text-muted">{t('Projects.noTeams')}</p>}
                    {vm.projectTeams.map((tm) => (
                      <span key={tm.id} className="inline-flex items-center gap-2 rounded-full border border-line px-3 py-1 text-[13px]">
                        <span className="h-2.5 w-2.5 rounded-full" style={{ background: tm.color }} /> {tm.name}
                      </span>
                    ))}
                  </div>
                </Card>
                <Card>
                  <CardHeader title={t('Projects.agentsTitle')} sub={t('Projects.agentsSub')} action={canManage && <Button size="sm" variant="ghost" onClick={() => setManaging('agents')}><Settings2 size={14} /> {t('Projects.manage')}</Button>} />
                  <div className="flex flex-wrap gap-2 p-4">
                    {vm.projectAgents.length === 0 && <p className="text-[13px] text-muted">{t('Projects.noAgents')}</p>}
                    {vm.projectAgents.map((a) => (
                      <Link key={a.id} to={routes.agent(a.id)} className="inline-flex items-center gap-2 rounded-full border border-line py-0.5 pr-3 pl-0.5 text-[13px] hover:border-accent/50">
                        <AgentAvatar agent={a} size={22} /> {displayName(a)}
                      </Link>
                    ))}
                  </div>
                </Card>
              </div>

                <MembersCard project={p} />
              </>
            )}
            {tab === 'knowledge' && (
              <>
                <ProjectMemoryCard project={p} agents={vm.projectAgents} canEdit={canEdit} />
                <FilesCard project={p} />
              </>
            )}
            {tab === 'activity' && (
              <Card>
                <CardHeader title={t('Projects.activityTitle')} />
                <ActivityList items={vm.activity.items} showProject={false} empty={t('Common.noActivity')} />
                <LoadMore className="border-t border-line" shown={vm.activity.items.length} more={vm.activity.more} loading={vm.activity.loadingMore} onMore={vm.activity.showMore} />
              </Card>
            )}
          </Tabs>

          <ProjectFormDialog open={editing} onOpenChange={setEditing} project={p} onSubmit={vm.update.execute} busy={vm.update.isRunning} />
          {accounts && <ProjectAccountsDialog open onOpenChange={setAccounts} project={p} />}
          <Dialog
            open={managing !== null}
            onOpenChange={(o) => !o && setManaging(null)}
            title={managing === 'teams' ? t('Projects.manageTeams', { name: p.name }) : t('Projects.manageAgents', { name: p.name })}
            closeLabel={t('Common.close')}
          >
            {managing === 'teams' ? (
              <CheckList label={t('Projects.teamsTitle')} items={vm.teams} selected={p.team_ids} empty={t('Teams.emptyBody')} onToggle={(tid, on) => vm.toggleTeam.execute(tid, on)}
                render={(tm) => (<><span className="h-2.5 w-2.5 rounded-full" style={{ background: tm.color }} /><span className="flex-1">{tm.name}</span></>)} />
            ) : (
              <CheckList label={t('Projects.agentsTitle')} items={vm.agents} selected={p.agent_ids} empty={t('Teams.noAgents')} onToggle={(aid, on) => vm.toggleAgent.execute(aid, on)}
                render={(a) => (<><AgentAvatar agent={a} size={24} /><span className="flex-1">{displayName(a)}</span><span className="text-[12px] text-muted">{a.role}</span></>)} />
            )}
            <DialogFooter><Button onClick={() => setManaging(null)}>{t('Common.close')}</Button></DialogFooter>
          </Dialog>
          {linking && repoCheck.check && (
            <LinkRepoDialog project={p} check={repoCheck.check} onClose={() => setLinking(false)} onLinked={() => void repoCheck.run({ repo_url: p.repo_url, branch: p.default_branch, worker_id: repoCheck.check!.worker_id, project_id: p.id }, { again: true })} />
          )}
          {assigning && <AssignWizard projectId={p.id} onClose={() => setAssigning(false)} />}
          <ImportIssuesDialog project={p} open={importing} onClose={() => setImporting(false)} />
          {writingIssue && <NewIssueDialog project={p} onClose={() => setWritingIssue(false)} />}
          <TaskFormDialog
            open={task !== null}
            onOpenChange={(o) => !o && setTask(null)}
            // As it is now: an action in the dialog (commit, ask the reviewer again) changes it.
            task={task && task !== 'new' ? vm.tasks.find((x) => x.id === task.id) ?? task : undefined}
            projects={[p]}
            teams={vm.teams}
            agents={vm.agents}
            defaultProjectId={p.id}
            actions={tasks}
            tasks={vm.tasks}
          />
        </>
      )}
    </QueryState>
  )
}
