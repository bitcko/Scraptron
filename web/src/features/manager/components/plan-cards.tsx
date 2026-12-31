import { Building2, Check, ChevronRight, X } from 'lucide-react'
import { useId, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { useTranslations } from 'use-intl'
import type { Agent, ManagerChange, Plan } from '@/domain/models'
import { planProgress, quoted } from '@/domain/services'
import { agentOption } from '@/features/shared/options'
import { TaskStatusBadge } from '@/features/shared/status'
import { routes } from '@/lib/routes'
import { cn } from '@/lib/utils'
import { Badge, Button } from '@/ui/atoms'
import { timeAgo } from '@/ui/format'
import { Card, Combobox } from '@/ui/molecules'
import { useAgentLabel } from '@/features/shared/use-agent-label'

/** A plan's title that opens and closes its task list. */
function PlanToggle({ open, onToggle, controls, children }: { open: boolean; onToggle: () => void; controls: string; children: ReactNode }) {
  return (
    <h4 className="font-semibold">
      <button type="button" aria-expanded={open} aria-controls={controls} onClick={onToggle} className="flex w-full cursor-pointer items-start gap-1.5 text-left hover:text-accent">
        <ChevronRight size={15} aria-hidden className={cn('mt-[3px] shrink-0 text-muted transition-transform motion-reduce:transition-none', open && 'rotate-90')} />
        <span className="min-w-0">{children}</span>
      </button>
    </h4>
  )
}

/** What a task asks for: its first lines, and all of it when you want to read it before you approve. */
function TaskText({ text }: { text: string }) {
  const t = useTranslations('Manager')
  const [all, setAll] = useState(false)
  const long = text.length > 180 || text.split('\n').length > 3
  return (
    <div className="mt-0.5 pl-6 text-[12.5px] text-muted">
      <p className={cn('wrap-anywhere whitespace-pre-wrap', long && !all && 'line-clamp-3')}>{text}</p>
      {long && <button type="button" aria-expanded={all} onClick={() => setAll(!all)} className="mt-0.5 cursor-pointer font-medium text-accent hover:underline">{t(all ? 'lessText' : 'allText')}</button>}
    </div>
  )
}

export function PendingPlan({ plan, agents, busy, defaultOpen, searching, onDecide }: { plan: Plan; agents: readonly Agent[]; busy: boolean; defaultOpen: boolean; searching: boolean; onDecide: (d: { task_id: string; approve: boolean; assignee_id?: string }[]) => void }) {
  const t = useTranslations('Manager')
  const agentLabel = useAgentLabel()
  // Optional tasks are the manager's nice-to-haves: yours to tick. Tasks already approved (by you, or your plan
  // approval setting) only show where they are.
  const [approve, setApprove] = useState<Record<string, boolean>>(() => Object.fromEntries(plan.tasks.map((x) => [x.id, !x.optional])))
  const [assignee, setAssignee] = useState<Record<string, string>>(() => Object.fromEntries(plan.tasks.map((x) => [x.id, x.assignee_id ?? ''])))
  const undecided = plan.tasks.filter((x) => x.status === 'proposed')
  const chosen = undecided.filter((x) => approve[x.id])
  const missing = chosen.some((x) => !assignee[x.id])
  const canDecide = plan.can_decide !== false
  // Until you open or close it yourself: the first plan is open, and a search opens what it found.
  const [opened, setOpened] = useState<boolean | null>(null)
  const open = opened ?? (defaultOpen || searching)
  const list = useId()
  const submit = (all: boolean) =>
    onDecide(undecided.map((x) => ({ task_id: x.id, approve: all && !!approve[x.id], assignee_id: assignee[x.id] || undefined })))
  return (
    <Card className="border-amber-500/40 p-4">
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <p className="text-[12px] font-medium text-muted">{plan.project_name}{plan.user_name ? ` · ${t('askedBy', { name: plan.user_name })}` : ''} · {timeAgo(plan.created_at)}</p>
          <PlanToggle open={open} onToggle={() => setOpened(!open)} controls={list}>{plan.summary}</PlanToggle>
          {plan.request && <p className={cn('mt-0.5 text-[12.5px] text-muted', !open && 'line-clamp-2')}>“{plan.request}”</p>}
          {!open && <p className="mt-1 text-[12px] text-muted">{t('chosen', { chosen: chosen.length, n: undecided.length })}</p>}
        </div>
        <Badge tone="amber">{t('needsApproval')}</Badge>
      </div>
      {open && (
      <ul id={list} className="mt-3 flex flex-col gap-2">
        {plan.tasks.map((x) => x.status !== 'proposed' ? (
          <li key={x.id} className="flex items-center gap-2 rounded-lg border border-line p-2.5 text-[13.5px]">
            <span className="min-w-0 flex-1 truncate font-medium">{x.title}</span>
            {x.assignee_name && <span className="truncate text-[12px] text-muted">{agentLabel(x.assignee_id, x.assignee_name)}</span>}
            <TaskStatusBadge status={x.status} />
          </li>
        ) : (
          <li key={x.id} className={cn('rounded-lg border border-line p-2.5', !approve[x.id] && 'border-dashed bg-surface-2')}>
            <label className="flex cursor-pointer items-start gap-2">
              <input type="checkbox" className="mt-1 h-4 w-4 accent-[var(--accent)]" checked={!!approve[x.id]} onChange={(e) => setApprove({ ...approve, [x.id]: e.target.checked })} />
              <span className="min-w-0 flex-1">
                <span className={cn('block text-[13.5px] font-medium', !approve[x.id] && 'text-muted line-through')}>{x.title}</span>
                {x.optional && <Badge className="mt-1">{t('optional')}</Badge>}
                {x.depends_on.length > 0 && <span className="mt-1 block text-[12px] font-medium text-muted">{t('after', { tasks: quoted(plan.tasks.filter((y) => x.depends_on.includes(y.id)).map((y) => y.title)) })}</span>}
              </span>
            </label>
            {x.description && <TaskText text={x.description} />}
            <Combobox aria-label={t('assignee', { task: x.title })} size="sm" className="mt-2" placeholder={t('pickAgent')} value={assignee[x.id] ?? ''} onChange={(v) => setAssignee({ ...assignee, [x.id]: v })} options={agents.map((a) => agentOption(a))} />
          </li>
        ))}
      </ul>
      )}
      {missing && <p className="mt-2 text-[12px] text-danger">{t('missingAgent')}</p>}
      <div className="mt-3 flex flex-wrap items-center justify-end gap-2">
        {!canDecide && <p className="mr-auto text-[12px] text-muted">{t('managersOnly')}</p>}
        <Button variant="ghost" disabled={busy || !canDecide} onClick={() => submit(false)}><X size={15} /> {t('reject')}</Button>
        <Button variant="primary" disabled={busy || !canDecide || chosen.length === 0 || missing} onClick={() => submit(true)}>
          <Check size={15} /> {t('approve', { n: chosen.length })}
        </Button>
      </div>
    </Card>
  )
}

export function PlanSummary({ plan, searching }: { plan: Plan; searching: boolean }) {
  const t = useTranslations('Manager')
  const agentLabel = useAgentLabel()
  const [opened, setOpened] = useState<boolean | null>(null)
  const open = opened ?? searching
  const list = useId()
  const { done, total } = planProgress(plan)
  return (
    <Card className="p-4">
      <p className="text-[12px] font-medium text-muted">{plan.project_name} · {timeAgo(plan.created_at)} · {t(`status.${plan.status}`)}</p>
      <PlanToggle open={open} onToggle={() => setOpened(!open)} controls={list}>{plan.summary}</PlanToggle>
      {!open && total > 0 && (
        <div className="mt-2 flex items-center gap-2 text-[12px] text-muted">
          <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-surface-2" aria-hidden><span className="block h-full rounded-full bg-ok" style={{ width: `${(done / total) * 100}%` }} /></span>
          <span>{t('progress', { done, n: total })}</span>
        </div>
      )}
      {open && (
      <div id={list}>
      <ul className="mt-2 divide-y divide-line">
        {plan.tasks.map((x) => (
          <li key={x.id} className="flex items-center gap-2 py-1.5 text-[13px]">
            <span className="min-w-0 flex-1 truncate">{x.title}</span>
            {x.assignee_id && <Link to={routes.agent(x.assignee_id)} className="truncate text-[12px] text-muted hover:text-accent">{agentLabel(x.assignee_id, x.assignee_name)}</Link>}
            <TaskStatusBadge status={x.status} />
          </li>
        ))}
      </ul>
      <Link to={routes.projectOffice(plan.project_id)} className="mt-2 inline-block text-[12.5px] text-accent hover:underline">{t('watch')}</Link>
      </div>
      )}
    </Card>
  )
}

/** What a hire would bring: the new agent's role and when to use it. */
function hireDetails(c: ManagerChange) {
  if (c.kind !== 'create_agent') return null
  const a = (c.payload.agent ?? {}) as { role?: string; description?: string; display_name?: string; provider?: string | null; instructions?: string | null }
  return a
}

/** What a new GitHub issue would say: shown in full before it goes out under the CEO's name. */
function issueDetails(c: ManagerChange) {
  if (c.kind !== 'create_issue') return null
  return (c.payload.issue ?? {}) as { title?: string; body?: string; labels?: string[] }
}

/** Changes that can't be taken back. */
const DELETES: readonly string[] = ['delete_skill', 'delete_mcp_server', 'delete_card', 'delete_schedule']

export function PendingChange({ change, busy, onDecide }: { change: ManagerChange; busy: boolean; onDecide: (approve: boolean) => void }) {
  const t = useTranslations('Manager')
  const hire = hireDetails(change)
  const issue = issueDetails(change)
  // The brief an agent gets each time: read before it is let loose.
  const schedule = change.kind === 'create_schedule' || change.kind === 'resume_schedule' ? ((change.payload.schedule ?? {}) as { description?: string }) : null
  return (
    <Card className="border-amber-500/40 p-4">
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-1.5 text-[12px] font-medium text-muted"><Building2 size={13} /> {t('changeKind')} · {timeAgo(change.created_at)}</p>
          <h4 className="font-semibold">{change.summary}</h4>
        </div>
        <Badge tone="amber">{t('needsApproval')}</Badge>
      </div>
      {hire && (
        <dl className="mt-2 grid gap-1 text-[12.5px]">
          {hire.display_name && <div><dt className="inline font-medium">{t('hirePerson')}: </dt><dd className="inline text-muted">{hire.display_name}</dd></div>}
          {hire.role && <div><dt className="inline font-medium">{t('hireRole')}: </dt><dd className="inline text-muted">{hire.role}</dd></div>}
          {hire.description && <div><dt className="inline font-medium">{t('hireWhen')}: </dt><dd className="inline text-muted">{hire.description}</dd></div>}
          {hire.instructions && <div><dt className="font-medium">{t('hireInstructions')}</dt><dd className="max-h-48 overflow-y-auto whitespace-pre-wrap rounded-md bg-surface-2 px-3 py-2 text-muted">{hire.instructions}</dd></div>}
        </dl>
      )}
      {change.kind === 'change_permissions' && <p className="mt-2 text-[12.5px] text-muted">{t('permissionsNote')}</p>}
      {change.kind === 'open_pull_request' && <p className="mt-2 text-[12.5px] text-muted">{t('pullRequestNote')}</p>}
      {DELETES.includes(change.kind) && <p className="mt-2 text-[12.5px] text-muted">{t('deleteNote')}</p>}
      {schedule?.description && <p aria-label={t('scheduleBrief')} className="mt-2 max-h-48 overflow-y-auto whitespace-pre-wrap rounded-md bg-surface-2 px-3 py-2 text-[12.5px] text-muted">{schedule.description}</p>}
      {change.kind === 'change_instructions' && (['old', 'instructions'] as const).map((k) => (
        <div key={k} className="mt-2 text-[12.5px]">
          <p className="font-medium">{t(k === 'old' ? 'instructionsNow' : 'instructionsNew')}</p>
          <p className="max-h-48 overflow-y-auto whitespace-pre-wrap rounded-md bg-surface-2 px-3 py-2 text-muted">{String(change.payload[k] || '–')}</p>
        </div>
      ))}
      {change.kind === 'create_mcp_server' && <p className="mt-2 text-[12.5px] text-muted">{t('mcpServerNote')}</p>}
      {change.kind === 'archive_project' && <p className="mt-2 text-[12.5px] text-muted">{t('archiveNote')}</p>}
      {change.kind === 'update_project' && <p className="mt-2 text-[12.5px] text-muted">{t('repoNote')}</p>}
      {issue && (
        <div className="mt-2 flex flex-col gap-1.5 text-[12.5px]">
          {issue.labels && issue.labels.length > 0 && <p><span className="font-medium">{t('issueLabels')}: </span><span className="text-muted">{issue.labels.join(', ')}</span></p>}
          {issue.body && <p aria-label={t('issueBody')} className="max-h-48 overflow-y-auto whitespace-pre-wrap rounded-md bg-surface-2 px-3 py-2 text-muted">{issue.body}</p>}
          <p className="text-muted">{t('issueNote')}</p>
        </div>
      )}
      <div className="mt-3 flex flex-wrap items-center justify-end gap-2">
        <Button variant="ghost" disabled={busy} onClick={() => onDecide(false)}><X size={15} /> {t('rejectChange')}</Button>
        <Button variant="primary" disabled={busy} onClick={() => onDecide(true)}><Check size={15} /> {t('approveChange')}</Button>
      </div>
    </Card>
  )
}

export function ChangeSummary({ change }: { change: ManagerChange }) {
  const t = useTranslations('Manager')
  return (
    <Card className="p-4">
      <p className="text-[12px] font-medium text-muted">{t('changeKind')} · {timeAgo(change.decided_at ?? change.created_at)} · {t(`status.${change.status}`)}</p>
      <h4 className="font-semibold">{change.summary}</h4>
      {change.result && <p className="mt-1 line-clamp-3 text-[12.5px] text-muted">{change.result}</p>}
    </Card>
  )
}
