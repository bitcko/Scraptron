import { Crown, Orbit, ClipboardList, ListPlus, Rocket, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { useTranslations } from 'use-intl'
import { displayName } from '@/domain/services'
import { ChatPanel } from '@/features/chat/components/chat-panel'
import { QueryState } from '@/features/shared/page'
import { AgentAvatar } from '@/features/shared/status'
import { useAgentStatuses } from '@/features/shared/use-agent-status'
import { useProjectOptions } from '@/features/shared/use-project-options'
import { routes } from '@/lib/routes'
import { cn } from '@/lib/utils'
import { Button } from '@/ui/atoms'
import { Combobox, Empty } from '@/ui/molecules'
import { HOME, LOUNGE, MANAGER, OfficeScene } from '../scene/office-scene'
import { AgentSearch } from './agent-search'
import { AssignWizard } from '@/features/tasks/components/assign-wizard'
import { TaskStatusBadge } from '@/features/shared/status'
import { AgentTasks } from './agent-tasks'
import { useOfficeViewModel } from '../use-office-view-model'

const PANEL = 420
/** The toolbar's view of the whole solar system. */
const SYSTEM = '@system'

/** The 3D office. `?project=<id>` shows that project's teams; click a person to chat with them. */
export function OfficeScreen() {
  const t = useTranslations('Office')
  const projectOptions = useProjectOptions()
  const [params, setParams] = useSearchParams()
  const projectId = params.get('project') ?? undefined
  const agentParam = params.get('agent')
  const withOthers = params.get('others') === '1'
  const vm = useOfficeViewModel(projectId, withOthers)
  // The same working / active / inactive as the Agents page and the floating agent.
  const live = useAgentStatuses()
  // The open chat lives in the URL (?agent=), so it survives a reload and can be linked.
  const selectAgent = (id: string | null) =>
    setParams((p) => {
      const next = new URLSearchParams(p)
      if (id) next.set('agent', id)
      else next.delete('agent')
      return next
    })
  useEffect(() => vm.select(agentParam), [agentParam]) // eslint-disable-line react-hooks/exhaustive-deps
  const host = useRef<HTMLDivElement>(null)
  const scene = useRef<OfficeScene | null>(null)
  const [room, setRoom] = useState<string>('lobby')
  const [assign, setAssign] = useState<{ agentId?: string } | null>(null)
  const [board, setBoard] = useState(false)
  // Starships and rocks around the station; on unless turned off here (remembered on this browser).
  const [sciFi, setSciFi] = useState(() => localStorage.getItem('office.scifi') !== 'off')
  const [tab, setTab] = useState<'tasks' | 'chat'>('tasks')
  const navigate = useNavigate()

  // Create the scene once; it reports clicks on people.
  useEffect(() => {
    if (!host.current) return
    // A planet's id comes as "@planet:<project id>" (or the home planet): go to that project's office.
    const pick = (id: string) => {
      if (!id.startsWith('@planet:')) return selectAgent(id)
      const p = id.slice('@planet:'.length)
      setParams(p === HOME ? {} : { project: p })
    }
    const s = new OfficeScene(host.current, pick, { manager: t('manager'), lounge: t('lounge'), loungeSub: t('loungeSub'), home: t('everyone'), board: t('board'), boardIdle: t('boardIdle') })
    scene.current = s
    return () => s.dispose()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  useEffect(() => {
    scene.current?.setSciFi(sciFi)
    localStorage.setItem('office.scifi', sciFi ? 'on' : 'off')
  }, [sciFi])
  useEffect(() => scene.current?.setSystem(vm.projects.map((p) => ({ id: p.id, name: p.name })), projectId ?? null), [vm.projects, projectId])
  useEffect(() => scene.current?.setRooms(vm.sceneRooms), [vm.sceneRooms])
  // Other rooms: back to the lobby.
  const [roomsShown, setRoomsShown] = useState(vm.sceneRooms)
  if (roomsShown !== vm.sceneRooms) {
    setRoomsShown(vm.sceneRooms)
    setRoom('lobby')
  }
  // Not before the sessions are known: everyone would walk to the lounge and back.
  useEffect(() => {
    if (vm.statusReady) scene.current?.setStatus(vm.status)
  }, [vm.status, vm.sceneRooms, vm.statusReady])
  const open = vm.managerOpen ? MANAGER : (vm.selected?.id ?? null)
  useEffect(() => {
    scene.current?.select(open)
    scene.current?.setInsetRight(open && window.innerWidth >= 900 ? PANEL : 0)
    if (open) scene.current?.focusAgent(open)
    // Again once the rooms are built: opened from a link, the desk isn't there yet.
  }, [open, vm.sceneRooms])

  /** From the search box: open that agent and fly to them (also when they were open already). */
  const find = (id: string) => {
    selectAgent(id)
    scene.current?.focusAgent(id)
  }
  const go = (id: string) => {
    setRoom(id)
    if (id === 'lobby') scene.current?.focusLobby()
    else if (id === SYSTEM) scene.current?.focusSystem()
    else scene.current?.focusRoom(id)
  }

  return (
    <div className="flex h-full flex-col">
      <div className="flex flex-wrap items-center gap-2 border-b border-line bg-surface px-4 py-2.5">
        <Orbit size={18} className="text-accent" />
        <h1 className="mr-2 text-[16px] font-semibold">{vm.project ? t('projectTitle', { name: vm.project.name }) : t('title')}</h1>
        <Combobox aria-label={t('project')} size="sm" className="w-full sm:w-48" value={projectId ?? ''} onChange={(v) => setParams(v ? { project: v } : {})} options={projectOptions(vm.projects, t('everyone'))} />
        <nav className="flex flex-wrap gap-1" aria-label={t('rooms')}>
          {[{ id: SYSTEM, name: t('system'), color: 'var(--warn)' }, { id: 'lobby', name: t('lobby'), color: 'var(--accent)' }, ...vm.rooms, ...(vm.rooms.length ? [{ id: LOUNGE, name: t('lounge'), color: 'var(--ok)' }] : [])].map((r) => (
            <button key={r.id} type="button" onClick={() => go(r.id)}
              className={cn('flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-[13px] font-medium', room === r.id ? 'bg-accent-soft text-accent' : 'text-muted hover:bg-surface-2 hover:text-fg')}>
              <span className="h-2 w-2 rounded-full" style={{ background: r.color }} /> {r.name}
            </button>
          ))}
        </nav>
        <AgentSearch agents={vm.manager ? [...vm.agents, { ...vm.manager, id: MANAGER, role: t('managerRole') }] : vm.agents} stateOf={(id) => live.of(id === MANAGER ? (vm.manager?.id ?? id) : id).state} onPick={find} />
        {projectId && (
          <label className="flex items-center gap-1.5 text-[13px] text-muted">
            <input type="checkbox" className="h-4 w-4 accent-[var(--accent)]" checked={withOthers}
              onChange={(e) => setParams((p) => { const n = new URLSearchParams(p); if (e.target.checked) n.set('others', '1'); else n.delete('others'); return n })} />
            {t('showOthers')}
          </label>
        )}
        <span className="ml-auto hidden text-[12.5px] text-muted xl:inline">{t('working', { n: vm.workingCount })}. {t('hint')}</span>
        <Button size="sm" aria-pressed={sciFi} onClick={() => setSciFi(!sciFi)} className={cn(sciFi && 'border-accent text-accent')} title={t('sciFiHint')}>
          <Rocket size={15} /> {t('sciFi')}
        </Button>
        <Button size="sm" aria-pressed={board} onClick={() => setBoard(!board)} className={cn('ml-auto xl:ml-0', board && 'border-accent text-accent')}>
          <ClipboardList size={15} /> {t('board')}
        </Button>
        <Button size="sm" variant="primary" onClick={() => setAssign({})}><ListPlus size={15} /> {t('assign')}</Button>
      </div>

      <p className="border-b border-line bg-surface-2 px-4 py-1.5 text-[12px] text-muted sm:hidden">
        {t('phoneNote')} <Link to={routes.agents} className="font-medium text-accent">{t('phoneAgents')}</Link>
      </p>
      <div className="relative min-h-0 flex-1">
        <div ref={host} className="absolute inset-0 isolate bg-[#12122a]" />
        <QueryState skeleton="block" loading={vm.loading} error={vm.error} onRetry={vm.retry}>
          {vm.rooms.length === 0 && (
            <div className="absolute inset-0 grid place-items-center bg-bg/80">
              <Empty icon={<Orbit size={30} />} title={vm.project ? t('emptyProject') : t('empty')}
                action={<Button variant="primary" onClick={() => navigate(vm.project ? routes.project(vm.project.id) : routes.teams)}>{vm.project ? t('addTeams') : t('createTeams')}</Button>}>
                {t('emptyBody')}
              </Empty>
            </div>
          )}
        </QueryState>

        {board && (
          <aside aria-label={t('board')} className="absolute top-3 bottom-3 left-3 z-10 flex w-80 flex-col overflow-hidden rounded-xl border border-line bg-surface/95 shadow-xl backdrop-blur">
            <div className="flex items-center gap-2 border-b border-line px-3 py-2.5">
              <ClipboardList size={16} className="text-accent" />
              <h2 className="flex-1 text-[14px] font-semibold">{t('board')}</h2>
              <Button size="icon" variant="ghost" aria-label={t('close')} onClick={() => setBoard(false)}><X size={15} /></Button>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto p-2">
              {vm.rooms.flatMap((r) => r.agents).filter((a, i, all) => all.findIndex((x) => x.id === a.id) === i).map((a) => {
                const list = vm.tasksOf(a.id)
                if (!list.length) return null
                return (
                  <section key={a.id} className="mb-2">
                    <button type="button" onClick={() => selectAgent(a.id)} className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-1.5 py-1.5 text-left hover:bg-surface-2">
                      <AgentAvatar agent={a} size={24} />
                      <span className="min-w-0 flex-1 truncate text-[13px] font-semibold">{displayName(a)}</span>
                      <span className="text-[12px] text-muted">{list.length}</span>
                    </button>
                    <ul className="ml-8 flex flex-col gap-1">
                      {list.map((x) => (
                        <li key={x.id} className="flex items-center gap-2 text-[12.5px]">
                          <span className="min-w-0 flex-1 truncate">{x.title}</span>
                          <TaskStatusBadge status={x.status} />
                        </li>
                      ))}
                    </ul>
                  </section>
                )
              })}
              {vm.unassigned.length > 0 && (
                <section className="mt-2 border-t border-line pt-2">
                  <p className="px-1.5 pb-1 text-[12.5px] font-semibold">{t('unassigned', { n: vm.unassigned.length })}</p>
                  <ul className="flex flex-col gap-1">
                    {vm.unassigned.map((x) => (
                      <li key={x.id} className="flex items-center gap-2 px-1.5 text-[12.5px]">
                        <span className="min-w-0 flex-1 truncate">{x.title}</span>
                        <span className="text-muted">{x.project_name}</span>
                      </li>
                    ))}
                  </ul>
                </section>
              )}
              {vm.tasks.filter((x) => !['done', 'rejected'].includes(x.status)).length === 0 && <p className="p-4 text-center text-[13px] text-muted">{t('noOpenTasks')}</p>}
            </div>
          </aside>
        )}

        {vm.managerOpen && vm.manager && (
          <aside aria-label={t('chatWith', { name: displayName(vm.manager) })}
            className="absolute inset-y-0 right-0 z-10 flex w-full flex-col border-l border-line bg-surface shadow-2xl sm:w-[420px]">
            <div className="flex items-center gap-3 border-b border-line px-4 py-3">
              <AgentAvatar agent={vm.manager} size={38} />
              <div className="min-w-0 flex-1">
                <p className="flex items-center gap-1.5 truncate font-semibold"><Crown size={14} className="text-accent" /> {displayName(vm.manager)}</p>
                <p className="truncate text-[12px] text-muted">{t('managerRole')}</p>
              </div>
              <Button variant="ghost" size="icon" aria-label={t('close')} onClick={() => selectAgent(null)}><X size={16} /></Button>
            </div>
            <Link to={routes.ceo} className="flex items-center justify-between gap-2 border-b border-line bg-surface-2 px-4 py-2 text-[12.5px] text-muted hover:text-fg">
              <span>{vm.plansWaiting ? t('plansWaiting', { n: vm.plansWaiting }) : t('noPlansWaiting')}</span>
              <span className="font-medium text-accent">{t('openManager')}</span>
            </Link>
            <ChatPanel key="manager" agent={vm.manager} projects={vm.projects} manager className="min-h-0 flex-1" />
          </aside>
        )}

        {vm.selected && !vm.managerOpen && (
          <aside aria-label={t('chatWith', { name: displayName(vm.selected) })}
            className="absolute inset-y-0 right-0 z-10 flex w-full flex-col border-l border-line bg-surface shadow-2xl sm:w-[420px]">
            <div className="flex items-center gap-3 border-b border-line px-4 py-3">
              <AgentAvatar agent={vm.selected} size={38} />
              <div className="min-w-0 flex-1">
                <p className="truncate font-semibold">{displayName(vm.selected)}</p>
                <p className="truncate text-[12px] text-muted">{vm.selected.display_name ? `${vm.selected.name} · ` : ''}{vm.selected.role}</p>
              </div>
              <Button variant="ghost" size="icon" aria-label={t('close')} onClick={() => selectAgent(null)}><X size={16} /></Button>
            </div>
            <div role="tablist" aria-label={t('panelTabs')} className="flex gap-1 border-b border-line px-3 pt-2">
              {(['tasks', 'chat'] as const).map((k) => (
                <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)}
                  className={cn('-mb-px cursor-pointer border-b-2 px-3 py-1.5 text-[13px] font-medium', tab === k ? 'border-accent text-accent' : 'border-transparent text-muted hover:text-fg')}>
                  {k === 'tasks' ? t('tasksTab', { n: vm.tasksOf(vm.selected!.id).length }) : t('chatTab')}
                </button>
              ))}
            </div>
            {tab === 'tasks' ? (
              <AgentTasks tasks={vm.tasksOf(vm.selected.id)} showProject={!projectId} onAssign={() => setAssign({ agentId: vm.selected!.id })} />
            ) : (
              <ChatPanel key={`${vm.selected.id}-${projectId ?? ''}`} agent={vm.selected} projects={vm.projects} fixedProjectId={projectId} className="min-h-0 flex-1" />
            )}
          </aside>
        )}
      </div>
      {assign && <AssignWizard projectId={projectId} agentId={assign.agentId} onClose={() => setAssign(null)} />}
    </div>
  )
}
