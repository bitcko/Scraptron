import { useQuery } from '@tanstack/react-query'
import { toast } from 'sonner'
import { useTranslations } from 'use-intl'
import { useRepositories } from '@/composition/repositories'
import type { Project } from '@/domain/models'
import { unwrap } from '@/domain/result'
import { templateOf } from '@/domain/services'

/**
 * The project form's data: the workers and agents to pick from (read while the dialog is open), and putting a
 * template's agents on a new project.
 */
export function useProjectForm(open: boolean) {
  const { workers, agents, projects } = useRepositories()
  const t = useTranslations()
  const ws = useQuery({ queryKey: ['workers'], queryFn: async () => unwrap(await workers.list()), enabled: open })
  const as = useQuery({ queryKey: ['agents'], queryFn: async () => unwrap(await agents.list()), enabled: open })
  /** The template's agents you kept (`picked`, by name): found by name or made, then put on the new project. */
  const addAgents = async (p: Project, id: string, picked: readonly string[]) => {
    const want = (templateOf(id)?.agents ?? []).filter((a) => picked.includes(a.name))
    if (!want.length || !p?.id) return
    const have = await agents.list()
    let n = 0
    for (const a of want) {
      const found = have.ok ? have.value.find((x) => x.name === a.name) : undefined
      const made = found ? { ok: true as const, value: found } : await agents.create({ name: a.name, display_name: a.display_name, role: a.role, description: a.description, instructions: a.instructions, permission_mode: a.permission_mode, git_access: a.git_access })
      if (made.ok && (await projects.setAgent(p.id, made.value.id, true)).ok) n++
    }
    if (n) toast.success(t('Templates.agentsAdded', { n }))
  }
  return { workers: ws.data, workersLoaded: ws.isSuccess, agents: as.data, addAgents } as const
}
