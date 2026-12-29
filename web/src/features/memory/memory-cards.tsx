import { useState } from 'react'
import { Brain } from 'lucide-react'
import { useTranslations } from 'use-intl'
import type { Agent, Project } from '@/domain/models'
import { displayName, nameWithRole } from '@/domain/services'
import { useProjectOptions } from '@/features/shared/use-project-options'
import { Card, CardHeader, Combobox } from '@/ui/molecules'
import { MemoryPanel } from './memory-panel'

/** On an agent's page: what it remembers about one project (its own notes and the project's shared ones). */
export function AgentMemoryCard({ agent, projects, preferred }: { agent: Agent; projects: readonly Project[]; preferred?: string }) {
  const t = useTranslations('Memory')
  const projectOptions = useProjectOptions()
  const [projectId, setProjectId] = useState(preferred ?? projects[0]?.id ?? '')
  const project = projects.find((p) => p.id === projectId)
  const name = displayName(agent)
  return (
    <Card>
      <CardHeader
        title={<span className="flex items-center gap-2"><Brain size={15} /> {t('agentTitle')}</span>}
        sub={t('agentSub', { name })}
        action={
          projects.length > 1 && (
            <Combobox aria-label={t('project')} size="sm" className="w-48" value={projectId} onChange={setProjectId} options={projectOptions(projects)} />
          )
        }
      />
      {project ? (
        <MemoryPanel
          key={project.id}
          filter={{ agent_id: agent.id, project_id: project.id }}
          names={{ [agent.id]: name }}
          canEdit={project.my_role !== 'viewer'}
          targets={[
            { key: 'agent', label: t('onlyAgent', { name }), filter: { agent_id: agent.id, project_id: project.id } },
            { key: 'team', label: t('wholeTeam', { project: project.name }), filter: { project_id: project.id } },
          ]}
          empty={t('agentEmpty', { name, project: project.name })}
        />
      ) : (
        <p className="px-4 py-3 text-[13px] text-muted">{t('noProject')}</p>
      )}
    </Card>
  )
}

/** On a project's page: every note its agents keep (shared ones first). */
export function ProjectMemoryCard({ project, agents, canEdit }: { project: Project; agents: readonly Agent[]; canEdit: boolean }) {
  const t = useTranslations('Memory')
  const names = Object.fromEntries(agents.map((a) => [a.id, nameWithRole(a)]))
  return (
    <Card>
      <CardHeader title={<span className="flex items-center gap-2"><Brain size={15} /> {t('projectTitle')}</span>} sub={t('projectSub')} />
      <MemoryPanel
        filter={{ project_id: project.id }}
        names={names}
        canEdit={canEdit}
        targets={[
          { key: 'team', label: t('wholeTeam', { project: project.name }), filter: { project_id: project.id } },
          ...agents.map((a) => ({ key: a.id, label: t('onlyAgent', { name: nameWithRole(a) }), filter: { agent_id: a.id, project_id: project.id } })),
        ]}
        empty={t('projectEmpty')}
      />
    </Card>
  )
}
