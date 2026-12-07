import { useQuery } from '@tanstack/react-query'
import { useTranslations } from 'use-intl'
import { useRepositories } from '@/composition/repositories'
import type { ScheduleInput } from '@/domain/models'
import { unwrap } from '@/domain/result'
import { useAction } from '@/features/shared/use-action'

/** A project's Scrum Master, its sprints and its schedules. */
export function useScrum(projectId: string) {
  const { manager, agents, projects } = useRepositories()
  const t = useTranslations('Scrum')
  const sm = useQuery({ queryKey: ['scrum-master'], queryFn: async () => unwrap(await manager.scrumMaster()) })
  const agent = useQuery({ queryKey: ['agents', sm.data?.agent_id], queryFn: async () => unwrap(await agents.get(sm.data!.agent_id)), enabled: !!sm.data })
  const sprints = useQuery({ queryKey: ['sprints', projectId], queryFn: async () => unwrap(await projects.sprints(projectId)) })
  const schedules = useQuery({ queryKey: ['schedules', projectId], queryFn: async () => unwrap(await projects.schedules(projectId)) })
  const all = sprints.data ?? []
  return {
    agent: agent.data,
    active: all.find((s) => s.status === 'active'),
    proposed: all.filter((s) => s.status === 'proposed'),
    /** The last closed sprint, with its retrospective. */
    lastDone: all.find((s) => s.status === 'done' && s.retro),
    schedules: schedules.data ?? [],
    decide: useAction(async (id: string, approve: boolean, keep?: string[]) => unwrap(await projects.decideSprint(id, approve, keep)), (s) => (s.status === 'active' ? t('started', { name: s.name }) : t('rejected'))),
    close: useAction(async (id: string) => unwrap(await projects.closeSprint(id)), (r) => r.message),
    startRetro: useAction(async (id: string) => unwrap(await projects.startRetro(id)), (r) => (r.status === 'running' ? t('retroStarted') : r.error || t('retroWaits'))),
    addSchedule: useAction(async (i: ScheduleInput) => unwrap(await projects.addSchedule(projectId, i)), () => t('scheduleAdded')),
    setSchedule: useAction(async (id: string, on: boolean) => { unwrap(await projects.setSchedule(id, on)); return true }),
    removeSchedule: useAction(async (id: string) => { unwrap(await projects.removeSchedule(id)); return true }),
  } as const
}
