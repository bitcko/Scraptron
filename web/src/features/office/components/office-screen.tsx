import { ClipboardList, Crown, ListPlus, ListTree, Orbit, Rocket, Search, Users, X } from 'lucide-react'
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
import { AgentTasks } from './agent-tasks'
import { OfficeBoard } from './office-board'
import { OfficeNavigator, type NavPlace } from './office-navigator'
import { DockPanel, OfficeRail, RailButton } from './office-rail'
import { useOfficeViewModel } from '../use-office-view-model'
import { PageGuide } from '@/features/shared/page-guide'
import { AgentName } from '@/features/shared/agent-name'

type OfficePanel = 'navigator' | 'tasks' | null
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
  // One panel docked beside the rail at a time, remembered on this browser; the navigator first (not on a phone).
  const [panel, setPanel] = useState<OfficePanel>(() => {
    const v = localStorage.getItem('office.panel')
    if (v === 'none' || (!v && window.innerWidth < 640)) return null
    return v === 'tasks' ? 'tasks' : 'navigator'
  })
  useEffect(() => localStorage.setItem('office.panel', panel ?? 'none'), [panel])
  const search = useRef<HTMLInputElement>(null)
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

  const places: NavPlace[] = [
    { id: SYSTEM, name: t('system'), color: 'var(--warn)', agents: [] },
    { id: 'lobby', name: t('lobby'), color: 'var(--accent)', agents: vm.manager ? [{ ...vm.manager, id: MANAGER, role: t('managerRole') }] : [] },
    ...vm.rooms,
    ...(vm.rooms.length ? [{ id: LOUNGE, name: t('lounge'), color: 'var(--ok)', agents: [] }] : []),
  ]
  const here = places.find((p) => p.id === room)?.name ?? t('lobby')
  const stateOf = (id: string) => live.of(id === MANAGER ? (vm.manager?.id ?? id) : id).state
  const toggle = (p: Exclude<OfficePanel, null>) => setPanel(panel === p ? null : p)

  return (
    <div className="flex h-full flex-col">
      <header className="flex h-12 shrink-0 items-center gap-2.5 border-b border-line bg-surface px-3">
        <Orbit size={18} className="shrink-0 text-accent" />
        <h1 className="truncate text-[15px] font-semibold">{vm.project ? t('projectTitle', { name: vm.project.name }) : t('title')}</h1>
        <PageGuide page="office" />
        <Combobox aria-label={t('project')} size="sm" className="hidden w-48 sm:block" value={projectId ?? ''} onChange={(v) => setParams(v ? { project: v } : {})} options={projectOptions(vm.projects, t('everyone'))} />
        <div className="ml-auto">
          <AgentSearch inputRef={search} agents={places.flatMap((p) => p.agents).filter((a, i, all) => all.findIndex((x) => x.id === a.id) === i)} stateOf={stateOf} onPick={find} />
        </div>
      </header>

      <p className="border-b border-line bg-surface-2 px-4 py-1.5 text-[12px] text-muted sm:hidden">
        {t('phoneNote')} <Link to={routes.agents} className="font-medium text-accent">{t('phoneAgents')}</Link>
      </p>
      <div className="relative flex min-h-0 flex-1">
        <OfficeRail label={t('tools')}
          tools={<>
            <RailButton icon={<ListTree size={18} />} label={t('navigator')} pressed={panel === 'navigator'} onClick={() => toggle('navigator')} />
            <RailButton icon={<ClipboardList size={18} />} label={t('board')} pressed={panel === 'tasks'} onClick={() => toggle('tasks')} />
            <RailButton icon={<Search size={18} />} label={t('find')} onClick={() => search.current?.focus()} />
            <div className="my-1 h-px w-6 bg-line" />
            <RailButton icon={<ListPlus size={18} />} label={t('assign')} accent onClick={() => setAssign({})} />
          </>}
          views={<>
            {projectId && <RailButton icon={<Users size={18} />} label={t('showOthers')} pressed={withOthers} onClick={() => setParams((p) => { const n = new URLSearchParams(p); if (withOthers) n.delete('others'); else n.set('others', '1'); return n })} />}
            <RailButton icon={<Rocket size={18} />} label={t('sciFi')} pressed={sciFi} onClick={() => setSciFi(!sciFi)} />
          </>} />

        {panel === 'navigator' && (
          <DockPanel label={t('navigator')} icon={<ListTree size={15} />} closeLabel={t('closePanel')} onClose={() => setPanel(null)}>
            <OfficeNavigator places={places} here={room} selected={open} stateOf={stateOf} onGo={go} onPick={find} />
          </DockPanel>
        )}
        {panel === 'tasks' && (
          <DockPanel label={t('board')} icon={<ClipboardList size={15} />} closeLabel={t('closePanel')} onClose={() => setPanel(null)}>
            <OfficeBoard agents={vm.agents} tasksOf={vm.tasksOf} unassigned={vm.unassigned} onPick={find}
              anyOpen={vm.tasks.some((x) => !['done', 'rejected'].includes(x.status))} />
          </DockPanel>
        )}

        <div className="relative min-w-0 flex-1">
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
        </div>

        {vm.managerOpen && vm.manager && (
          <aside aria-label={t('chatWith', { name: displayName(vm.manager) })}
            className="absolute inset-y-0 right-0 z-10 flex w-full shrink-0 flex-col border-l border-line bg-surface shadow-2xl sm:static sm:w-[420px] sm:shadow-none">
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
            className="absolute inset-y-0 right-0 z-10 flex w-full shrink-0 flex-col border-l border-line bg-surface shadow-2xl sm:static sm:w-[420px] sm:shadow-none">
            <div className="flex items-center gap-3 border-b border-line px-4 py-3">
              <AgentAvatar agent={vm.selected} size={38} />
              <div className="min-w-0 flex-1">
                <p className="truncate font-semibold"><AgentName agent={vm.selected} /></p>
                {vm.selected.display_name && <p className="truncate text-[12px] text-muted">{vm.selected.name}</p>}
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
      <footer className="flex h-7 shrink-0 items-center gap-2 border-t border-line bg-surface px-3 text-[12px] text-muted">
        <span className={cn('h-2 w-2 rounded-full', vm.workingCount ? 'bg-ok' : 'bg-line')} />
        <span>{t('working', { n: vm.workingCount })}</span>
        <span aria-hidden>·</span>
        <span className="truncate">{t('viewing', { place: here })}</span>
        <span className="ml-auto hidden truncate md:inline">{t('hint')}</span>
      </footer>
      {assign && <AssignWizard projectId={projectId} agentId={assign.agentId} onClose={() => setAssign(null)} />}
    </div>
  )
}
