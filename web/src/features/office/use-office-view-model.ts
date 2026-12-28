import { useQuery } from '@tanstack/react-query'
import { useMemo, useState } from 'react'
import { useRepositories } from '@/composition/repositories'
import { unwrap } from '@/domain/result'
import type { Task } from '@/domain/models'
import { displayName, officeRooms, workingAgents } from '@/domain/services'
import { useCatalog } from '@/features/shared/use-action'
import { MANAGER, type DeskStatus, type SceneRoom } from './scene/office-scene'

/** The office: rooms from teams (one project's teams, or everyone), live desks from active sessions. */
export function useOfficeViewModel(projectId: string | undefined, withOthers = false) {
  const { sessions, tasks, manager, agents } = useRepositories()
  const boss = useQuery({ queryKey: ['manager'], queryFn: async () => unwrap(await manager.info()) })
  // The manager's own agent, to chat with it from the deck (it isn't in any team).
  const bossAgent = useQuery({ queryKey: ['agents', boss.data?.agent_id], queryFn: async () => unwrap(await agents.get(boss.data!.agent_id)), enabled: !!boss.data })
  const plansWaiting = useQuery({ queryKey: ['plans', 'pending'], queryFn: async () => unwrap(await manager.plans({ status: 'pending' })), refetchInterval: 30_000 })
  const catalog = useCatalog()
  const active = useQuery({ queryKey: ['sessions', { active: true }], queryFn: async () => unwrap(await sessions.list({ active: true })), refetchInterval: 20_000 })
  const project = catalog.projects.find((p) => p.id === projectId)
  const taskQ = useQuery({ queryKey: ['tasks', projectId ? { project_id: projectId } : {}], queryFn: async () => unwrap(await tasks.list(projectId ? { project_id: projectId } : {})), refetchInterval: 30_000 })
  /** Open work per agent (not done or rejected), most urgent first. */
  const byAgent = useMemo(() => {
    const m = new Map<string, Task[]>()
    const rank = { running: 0, review: 1, queued: 2, approved: 3, proposed: 4, failed: 5 } as Record<string, number>
    for (const t of taskQ.data ?? []) {
      if (!t.assignee_id || t.status === 'done' || t.status === 'rejected') continue
      m.set(t.assignee_id, [...(m.get(t.assignee_id) ?? []), t])
    }
    for (const list of m.values()) list.sort((a, b) => (rank[a.status] ?? 9) - (rank[b.status] ?? 9))
    return m
  }, [taskQ.data])
  const [selectedId, setSelectedId] = useState<string | null>(null)

  const rooms = useMemo(() => officeRooms(catalog.teams, catalog.agents, project, withOthers), [catalog.teams, catalog.agents, project, withOthers])
  const sceneRooms: SceneRoom[] = useMemo(
    () => rooms.map((r) => ({ id: r.id, name: r.name, color: r.color, agents: r.agents.map((a) => ({ id: a.id, label: displayName(a), role: a.role || (a.display_name ? a.name : ''), avatar: a.avatar, color: a.color, seed: a.name })) })),
    [rooms],
  )
  const bossId = boss.data?.agent_id
  const status = useMemo(() => {
    const scoped = (active.data ?? []).filter((s) => !projectId || s.project_id === projectId)
    const m = new Map<string, DeskStatus>()
    for (const [id, list] of byAgent) m.set(id, { working: false, tasks: list.length, next: list[0]?.title })
    for (const [id, w] of workingAgents(scoped)) {
      // The manager works on the command deck (MANAGER below), not at a desk, and isn't counted.
      if (id === bossId) continue
      const list = byAgent.get(id) ?? []
      m.set(id, { working: true, title: w.title, detail: projectId ? (w.count > 1 ? `${w.count} sessions` : '') : w.project, tasks: list.length, next: list[0]?.title })
    }
    const plans = (active.data ?? []).find((s) => s.agent_id === bossId)
    if (plans) m.set(MANAGER, { working: true, title: plans.title })
    return m
  }, [active.data, projectId, byAgent, bossId])

  return {
    loading: catalog.loading,
    error: catalog.error,
    retry: catalog.refetch,
    projects: catalog.projects,
    project,
    rooms,
    sceneRooms,
    status,
    /** The sessions are known, so who rests and who works is real. */
    statusReady: active.isSuccess,
    /** Everyone in this office once (an agent can be in several teams). */
    agents: rooms.flatMap((r) => r.agents).filter((a, i, all) => all.findIndex((x) => x.id === a.id) === i),
    workingCount: [...status.entries()].filter(([id, s]) => id !== MANAGER && s.working).length,
    selected: catalog.agents.find((a) => a.id === selectedId) ?? null,
    /** The manager is open in the panel (its robot or the search picked it). */
    managerOpen: selectedId === MANAGER,
    manager: bossAgent.data ?? null,
    plansWaiting: plansWaiting.data?.length ?? 0,
    select: setSelectedId,
    /** Open tasks of everyone in this office, and per agent. */
    tasks: taskQ.data ?? [],
    tasksOf: (agentId: string) => byAgent.get(agentId) ?? [],
    unassigned: (taskQ.data ?? []).filter((t) => !t.assignee_id && !['done', 'rejected'].includes(t.status)),
  } as const
}
