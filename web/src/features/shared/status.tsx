import { Bot, Gem, Sparkles } from 'lucide-react'
import { Link } from 'react-router-dom'
import { useTranslations } from 'use-intl'
import type { Activity, Agent, Priority, ProjectStatus, Provider, Task, TaskStatus } from '@/domain/models'
import { initials } from '@/domain/services'
import { routes } from '@/lib/routes'
import { cn } from '@/lib/utils'
import { Avatar, Badge, type Tone } from '@/ui/atoms'
import { timeAgo } from '@/ui/format'

const TASK_TONE: Record<TaskStatus, Tone> = {
  backlog: 'slate', proposed: 'violet', approved: 'slate', queued: 'blue', running: 'green', review: 'amber', done: 'emerald', rejected: 'rose', failed: 'red',
}
const PROJECT_TONE: Record<ProjectStatus, Tone> = { active: 'green', paused: 'amber', done: 'emerald', archived: 'slate' }

export function TaskStatusBadge({ status }: { status: TaskStatus }) {
  const t = useTranslations('Status')
  return <Badge dot tone={TASK_TONE[status]}>{t(status)}</Badge>
}

export function ProjectStatusBadge({ status }: { status: ProjectStatus }) {
  const t = useTranslations('Status')
  return <Badge dot tone={PROJECT_TONE[status]}>{t(status)}</Badge>
}

/** How each tool's badge looks. */
const PROVIDER_LOOK: Record<Provider, { tone: Tone; icon: React.ReactNode }> = {
  claude: { tone: 'amber', icon: <Sparkles size={11} /> },
  codex: { tone: 'slate', icon: <Bot size={11} /> },
  gemini: { tone: 'blue', icon: <Gem size={11} /> },
}

export function ProviderBadge({ provider, local = '' }: { provider: Agent['provider']; local?: Agent['local'] }) {
  const t = useTranslations('Status')
  return (
    <>
      <Badge tone={PROVIDER_LOOK[provider].tone}>
        {PROVIDER_LOOK[provider].icon} {t(provider)}
      </Badge>
      {local && <span title={t('localTitle')}><Badge tone="violet">{t(local)}</Badge></span>}
    </>
  )
}

export function PriorityDot({ priority }: { priority: Priority }) {
  const t = useTranslations('Status')
  if (priority === 'normal') return null
  return <span title={t(priority)} className={cn('inline-block h-2 w-2 shrink-0 rounded-full', priority === 'high' ? 'bg-danger' : 'bg-muted/50')} />
}

/** The agent's emoji, else the initials of its person name (Sara → S), else of its name. */
export function AgentAvatar({ agent, size = 36 }: { agent: Pick<Agent, 'name' | 'avatar' | 'color'> & { display_name?: string }; size?: number }) {
  return <Avatar text={agent.avatar || initials(agent.display_name || agent.name)} color={agent.color} size={size} />
}

export function ActivityList({ items, showProject = true, empty }: { items: readonly Activity[]; showProject?: boolean; empty: string }) {
  if (!items.length) return <p className="px-4 py-6 text-center text-[13px] text-muted">{empty}</p>
  return (
    <ul className="divide-y divide-line">
      {items.map((a) => (
        <li key={a.id} className="flex gap-3 px-4 py-2.5 text-[13px]">
          <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-accent/70" />
          <div className="min-w-0 flex-1">
            <p className="break-words">{a.message}</p>
            <p className="text-[12px] text-muted">
              <span className="meta">{timeAgo(a.created_at)}</span>
              {showProject && a.project_name && a.project_id && (
                <>
                  {' · '}
                  <Link to={routes.project(a.project_id)} className="hover:text-fg hover:underline">
                    {a.project_name}
                  </Link>
                </>
              )}
            </p>
          </div>
        </li>
      ))}
    </ul>
  )
}

export function TaskRow({ task, onClick }: { task: Task; onClick?: () => void }) {
  const t = useTranslations('Common')
  return (
    <button type="button" onClick={onClick} className="flex w-full items-center gap-3 px-4 py-2.5 text-left hover:bg-surface-2">
      <PriorityDot priority={task.priority} />
      <div className="min-w-0 flex-1">
        <p className="truncate font-medium">{task.title}</p>
        <p className="truncate text-[12px] text-muted">
          {task.project_name} · {task.assignee_name ?? t('unassigned')}
        </p>
      </div>
      <TaskStatusBadge status={task.status} />
    </button>
  )
}
