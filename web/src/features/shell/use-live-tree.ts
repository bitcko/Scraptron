import { useQuery } from '@tanstack/react-query'
import { useCallback, useEffect, useState } from 'react'
import { useRepositories } from '@/composition/repositories'
import type { Session } from '@/domain/models'
import { unwrap } from '@/domain/result'
import { SESSIONS_ALL_KEY } from '@/features/shared/use-agent-status'

/** One chat in the sidebar's tree. */
export interface TreeChat {
  id: string
  agentId: string
  projectId: string
  title: string
  agent: string
  provider: string
  branch: string
  status: Session['status']
  updatedAt: string
}
export interface TreeProject {
  id: string
  name: string
  chats: TreeChat[]
}
export interface TreeMachine {
  /** The worker's id, or `none` for chats that have no machine yet. */
  key: string
  name: string | null
  projects: TreeProject[]
  working: number
}

const DAY = 24 * 3600 * 1000
const working = (s: Pick<Session, 'status'>) => s.status === 'running' || s.status === 'starting'

/**
 * What the tree shows: chats working now, and from the last day the ones waiting for you (idle and awake) or failed.
 * Chats of a project only (the managers' own chats live on their pages), not merged ones, grouped machine → project.
 */
export function buildTree(sessions: readonly Session[], now = Date.now()): TreeMachine[] {
  const recent = (s: Session) => now - new Date(s.updated_at).getTime() < DAY
  const shown = sessions.filter(
    (s) => s.project_id && !s.merged_at && (working(s) || (s.status === 'idle' && !s.asleep && recent(s)) || (s.status === 'failed' && recent(s))),
  )
  const machines = new Map<string, TreeMachine>()
  for (const s of shown) {
    const key = s.worker_id ?? 'none'
    const m = machines.get(key) ?? { key, name: s.worker_name, projects: [], working: 0 }
    machines.set(key, m)
    let p = m.projects.find((x) => x.id === s.project_id)
    if (!p) m.projects.push((p = { id: s.project_id!, name: s.project_name, chats: [] }))
    p.chats.push({
      id: s.id, agentId: s.agent_id, projectId: s.project_id!, title: s.task_title || s.title, agent: s.agent_name,
      provider: s.provider, branch: s.branch, status: s.status, updatedAt: s.updated_at,
    })
    if (working(s)) m.working++
  }
  const byName = (a: string | null, b: string | null) => (a ?? '￿').localeCompare(b ?? '￿')
  const list = [...machines.values()].sort((a, b) => byName(a.name, b.name))
  for (const m of list) {
    m.projects.sort((a, b) => a.name.localeCompare(b.name))
    for (const p of m.projects) p.chats.sort((a, b) => Number(working(b)) - Number(working(a)) || b.updatedAt.localeCompare(a.updatedAt))
  }
  return list
}

const CLOSED_KEY = 'scraptron.tree.closed'
const readClosed = (): string[] => {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(CLOSED_KEY) ?? '[]')
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []
  } catch {
    return []
  }
}

/** The sidebar's tree: live (session events refresh `sessions`), with folded branches remembered on this browser. */
export function useLiveTree() {
  const { sessions } = useRepositories()
  const q = useQuery({ queryKey: SESSIONS_ALL_KEY, queryFn: async () => unwrap(await sessions.list()) })
  // Elapsed times move on by themselves.
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 60_000)
    return () => clearInterval(t)
  }, [])
  const [closed, setClosed] = useState<string[]>(readClosed)
  const toggle = useCallback((key: string) => {
    setClosed((c) => {
      const next = c.includes(key) ? c.filter((k) => k !== key) : [...c, key]
      localStorage.setItem(CLOSED_KEY, JSON.stringify(next))
      return next
    })
  }, [])
  return { machines: buildTree(q.data ?? [], now), now, isOpen: (key: string) => !closed.includes(key), toggle }
}
