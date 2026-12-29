import { Bot, Gem, Rocket, Sparkles } from 'lucide-react'
import { Link } from 'react-router-dom'
import { useTranslations } from 'use-intl'
import type { Activity, Agent, Priority, ProjectStatus, Provider, Task, TaskStatus } from '@/domain/models'
import { initials, type AgentState, type AgentStatus } from '@/domain/services'
import { routes } from '@/lib/routes'
import { cn } from '@/lib/utils'
import { Avatar, Badge, type Tone } from '@/ui/atoms'
import { timeAgo } from '@/ui/format'
import { useAgentLabel } from './use-agent-label'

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
  antigravity: { tone: 'violet', icon: <Rocket size={11} /> },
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
  const agentLabel = useAgentLabel()
  const t = useTranslations('Common')
  return (
    <button type="button" onClick={onClick} className="flex w-full items-center gap-3 px-4 py-2.5 text-left hover:bg-surface-2">
      <PriorityDot priority={task.priority} />
      <div className="min-w-0 flex-1">
        <p className="truncate font-medium">{task.title}</p>
        <p className="truncate text-[12px] text-muted">
          {task.project_name} · {agentLabel(task.assignee_id, task.assignee_name) ?? t('unassigned')}
        </p>
      </div>
      <TaskStatusBadge status={task.status} />
    </button>
  )
}

const STATE_TONE: Record<AgentState, Tone> = { working: 'green', active: 'blue', inactive: 'slate' }
const STATE_DOT: Record<AgentState, string> = { working: 'scraptron-live bg-ok', active: 'bg-accent', inactive: 'border border-muted/70 bg-surface' }

/** What the agent does now: working (on what), active (a chat waits for a message) or inactive. */
export function AgentStateBadge({ status, showTitle = false }: { status: AgentStatus; showTitle?: boolean }) {
  const t = useTranslations('AgentState')
  const hint = status.state === 'working' && status.title ? t('workingOn', { title: status.title }) : t(`${status.state}Hint`)
  return (
    <span title={hint} className="inline-flex min-w-0 items-center gap-1.5">
      <Badge tone={STATE_TONE[status.state]} className="gap-1.5">
        <span aria-hidden className={cn('h-1.5 w-1.5 shrink-0 rounded-full', STATE_DOT[status.state])} />
        {t(status.state)}
        {status.count > 1 && <span className="tabular-nums opacity-80">×{status.count}</span>}
      </Badge>
      {showTitle && status.state === 'working' && status.title && <span className="min-w-0 truncate text-[12px] text-muted">{status.title}</span>}
    </span>
  )
}

/**
 * A small round mark for the agent's state (on an avatar's corner); its name is read out, unless `decorative`
 * (a label next to it says the state already).
 */
export function AgentStateDot({ state, className, decorative = false }: { state: AgentState; className?: string; decorative?: boolean }) {
  const t = useTranslations('AgentState')
  const cls = cn('inline-block h-3 w-3 shrink-0 rounded-full ring-2 ring-surface', STATE_DOT[state], className)
  return decorative ? <span aria-hidden className={cls} /> : <span role="img" aria-label={t(state)} title={t(state)} className={cls} />
}
