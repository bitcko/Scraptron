import { ArrowLeft, ListPlus, MessageSquare, Pencil, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { useTranslations } from 'use-intl'
import { routes } from '@/lib/routes'
import { QueryState } from '@/features/shared/page'
import { ActivityList, AgentAvatar, AgentStateBadge, AgentStateDot, ProviderBadge, TaskRow } from '@/features/shared/status'
import { usePaged } from '@/features/shared/use-paged'
import { Badge, Button } from '@/ui/atoms'
import { Card, CardHeader, Empty, LoadMore } from '@/ui/molecules'
import { useConfirm } from '@/ui/organisms/confirm'
import { useAgentViewModel } from '../use-agents-view-model'
import { ChatPanel } from '@/features/chat/components/chat-panel'
import { displayName, ownsAgent } from '@/domain/services'
import { useMe } from '@/features/auth/use-auth'
import { PROVIDERS, TOOL_INFO, type Provider } from '@/domain/models'
import { AgentFormDialog } from './agent-form'
import { AgentTasks } from '@/features/office/components/agent-tasks'
import { AgentMemoryCard } from '@/features/memory/memory-cards'
import { AssignWizard } from '@/features/tasks/components/assign-wizard'
import { PageGuide } from '@/features/shared/page-guide'

/** The badge of an agent imported from a tool's own agent files. */
const IMPORTED_FROM = { claude: 'fromClaude', codex: 'fromCodex', gemini: null, antigravity: null } as const satisfies Record<Provider, string | null>

export function AgentScreen() {
  const { id = '' } = useParams()
  const [search] = useSearchParams()
  const openChat = search.get('chat') ? { projectId: search.get('project') ?? undefined, sessionId: search.get('chat') ?? undefined } : undefined
  const t = useTranslations()
  const vm = useAgentViewModel(id)
  const confirm = useConfirm()
  const navigate = useNavigate()
  const [editing, setEditing] = useState(false)
  const [assigning, setAssigning] = useState(false)
  const me = useMe()

  const open = vm.tasks.filter((tk) => !['done', 'rejected'].includes(tk.status))
  const finished = vm.tasks.filter((tk) => ['done', 'rejected'].includes(tk.status))
  const finishedPage = usePaged(finished, id, 10)

  if (vm.notFound)
    return (
      <Card>
        <Empty title={t('Agents.notFound')} action={<Link to={routes.agents}><Button>{t('Agents.back')}</Button></Link>} />
      </Card>
    )
  const a = vm.agent
  const del = async () => {
    if (!a) return
    if (await confirm({ title: t('Agents.deleteTitle', { name: a.name }), body: t('Agents.deleteBody'), confirm: t('Common.delete'), cancel: t('Common.cancel'), danger: true })) {
      if ((await vm.remove.execute()) !== undefined) navigate(routes.agents)
    }
  }

  return (
    <QueryState skeleton="detail" loading={vm.loading} error={vm.error} onRetry={vm.retry}>
      {a && (
        <>
          <Link to={routes.agents} className="mb-3 inline-flex items-center gap-1 text-[13px] text-muted hover:text-fg">
            <ArrowLeft size={14} /> {t('Agents.back')}
          </Link>
          <div className="mb-6 flex flex-wrap items-start gap-4">
            <span className="relative shrink-0">
              <AgentAvatar agent={a} size={64} />
              {vm.statusReady && <AgentStateDot decorative state={vm.status.state} className="absolute right-0 bottom-0 h-3.5 w-3.5" />}
            </span>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <h1 className="text-[22px] font-semibold tracking-tight">{displayName(a)}</h1>
                <PageGuide page="agent" />
                {vm.statusReady && <AgentStateBadge status={vm.status} showTitle />}
              </div>
              <p className="text-muted">{a.display_name ? `${a.name} · ` : ''}{a.role}</p>
              <div className="mt-2 flex flex-wrap items-center gap-1.5">
                <ProviderBadge provider={a.provider} local={a.local} />
                <Badge>{t(`Modes.${a.permission_mode}`)}</Badge>
                {a.model && <Badge>{a.model}</Badge>}
                {PROVIDERS.map((p) => IMPORTED_FROM[p] && a.source === TOOL_INFO[p].importSource && <Badge key={p} tone="violet">{t(`Agents.${IMPORTED_FROM[p]}`)}</Badge>)}
                {vm.agentTeams.map((tm) => (
                  <span key={tm.id} className="inline-flex items-center gap-1.5 rounded-full border border-line px-2 py-0.5 text-[12px]">
                    <span className="h-2 w-2 rounded-full" style={{ background: tm.color }} /> {tm.name}
                  </span>
                ))}
              </div>
            </div>
            {ownsAgent(a, me) && (
              <div className="flex gap-2">
                <Button onClick={() => setEditing(true)}><Pencil size={15} /> {t('Common.edit')}</Button>
                <Button variant="ghost" aria-label={t('Common.delete')} onClick={del}><Trash2 size={15} /></Button>
              </div>
            )}
          </div>

          <div className="grid gap-4 lg:grid-cols-5">
            <div className="flex min-w-0 flex-col gap-4 lg:col-span-3">
              <Card>
                <CardHeader title={t('Agents.description')} />
                <p className="px-4 py-3 text-[13.5px] whitespace-pre-wrap">{a.description || '—'}</p>
              </Card>
              <Card>
                <CardHeader title={t('Agents.instructions')} sub={t('Agents.instructionsHint')} />
                <pre className="max-h-96 overflow-auto px-4 py-3 font-mono text-[12.5px] whitespace-pre-wrap text-muted">{a.instructions || '—'}</pre>
              </Card>
              <AgentMemoryCard agent={a} projects={vm.projects} preferred={vm.agentProjects[0]?.id} />
            </div>
            <div className="flex min-w-0 flex-col gap-4 lg:col-span-2">
              <Card className="overflow-hidden">
                <CardHeader title={<span className="flex items-center gap-2"><MessageSquare size={15} /> {t('Agents.chatTitle', { name: displayName(a) })}</span>} />
                <ChatPanel key={openChat?.sessionId ?? 'latest'} agent={a} projects={vm.projects} open={openChat} className="h-[calc(100dvh-230px)] max-h-[760px] min-h-[420px] max-sm:h-[calc(100dvh-140px)]" />
              </Card>
              <Card>
                <CardHeader
                  title={t('Agents.tasksTitle')}
                  sub={t('Agents.tasksSub', { open: open.length, done: finished.length })}
                  action={<Button size="sm" variant="primary" onClick={() => setAssigning(true)}><ListPlus size={14} /> {t('Agents.assignTask')}</Button>}
                />
                <AgentTasks tasks={open} showProject scroll={false} />
                {finished.length > 0 && (
                  <details className="border-t border-line">
                    <summary className="cursor-pointer px-4 py-2.5 text-[13px] text-muted hover:text-fg">{t('Agents.finished', { n: finished.length })}</summary>
                    <div className="divide-y divide-line">{finishedPage.items.map((tk) => <TaskRow key={tk.id} task={tk} />)}</div>
                    <LoadMore className="border-t border-line" shown={finishedPage.shown} total={finishedPage.total} more={finishedPage.more} onMore={finishedPage.showMore} />
                  </details>
                )}
              </Card>
              <Card>
                <CardHeader title={t('Agents.projects')} />
                <div className="flex flex-wrap gap-2 p-4">
                  {vm.agentProjects.length === 0 && <span className="text-[13px] text-muted">{t('Common.none')}</span>}
                  {vm.agentProjects.map((p) => (
                    <Link key={p.id} to={routes.project(p.id)} className="rounded-full border border-line px-3 py-1 text-[13px] hover:border-accent/50">{p.name}</Link>
                  ))}
                </div>
              </Card>
              <Card>
                <CardHeader title={t('Dashboard.activity')} />
                <ActivityList items={vm.activity.items} empty={t('Common.noActivity')} />
                <LoadMore className="border-t border-line" shown={vm.activity.items.length} more={vm.activity.more} loading={vm.activity.loadingMore} onMore={vm.activity.showMore} />
              </Card>
            </div>
          </div>
          {assigning && vm.agent && <AssignWizard agentId={vm.agent.id} onClose={() => setAssigning(false)} />}
          <AgentFormDialog open={editing} onOpenChange={setEditing} agent={a} teams={vm.teams} usedNames={vm.usedNames} onSubmit={vm.update.execute} busy={vm.update.isRunning} />
        </>
      )}
    </QueryState>
  )
}
