import { Building2, Check, ChevronRight, ClipboardList, Crown, Settings2, X } from 'lucide-react'
import { useId, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { useTranslations } from 'use-intl'
import { quoted } from '@/domain/services'
import type { Agent, ManagerChange, Plan } from '@/domain/models'
import { displayName, planProgress } from '@/domain/services'
import { ChatPanel } from '@/features/chat/components/chat-panel'
import { QueryState } from '@/features/shared/page'
import { AgentAvatar, TaskStatusBadge } from '@/features/shared/status'
import { agentOption } from '@/features/shared/options'
import { routes } from '@/lib/routes'
import { cn } from '@/lib/utils'
import { Badge, Button } from '@/ui/atoms'
import { timeAgo } from '@/ui/format'
import { Card, Combobox, Empty, PageHeader, SearchInput } from '@/ui/molecules'
import { useManagerViewModel } from '../use-manager-view-model'
import { ManagerSettingsDialog } from './manager-settings'
import { PageGuide } from '@/features/shared/page-guide'

/** Earlier plans shown at first, and how many more each "Show more" adds. */
const PAGE = 8

export function ManagerScreen() {
  const t = useTranslations('Manager')
  const vm = useManagerViewModel()
  const [settings, setSettings] = useState(false)
  const [shown, setShown] = useState(PAGE)
  const waiting = vm.pending.length + vm.pendingChanges.length
  const searching = vm.query.trim() !== ''
  return (
    <>
      <PageHeader guide={<PageGuide page="ceo" />}
        title={<span className="flex items-center gap-2"><Crown size={20} className="text-accent" /> {t('title')}</span>}
        sub={t('sub')}
        actions={<Button onClick={() => setSettings(true)}><Settings2 size={15} /> {t('settings')}</Button>}
      />
      <ManagerSettingsDialog open={settings} onOpenChange={setSettings} />
      <QueryState skeleton="chat" loading={vm.loading} error={vm.error} onRetry={vm.retry}>
        <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_400px]">
          {/* The chat takes the room; minimized, its card folds down to the chat's top bar. */}
          <Card className="flex h-[calc(100dvh-190px)] min-h-[420px] flex-col overflow-hidden max-sm:h-[calc(100dvh-130px)] has-[[data-chat-size=min]]:h-auto has-[[data-chat-size=min]]:min-h-0 has-[[data-chat-size=min]]:self-start">
            {vm.agent && (
              <>
                <div className="flex items-center gap-3 border-b border-line px-4 py-3">
                  <AgentAvatar agent={vm.agent} size={36} />
                  <div>
                    <p className="font-semibold">{displayName(vm.agent)}</p>
                    <p className="text-[12px] text-muted">{t('role')}</p>
                  </div>
                </div>
                <ChatPanel agent={vm.agent} projects={vm.projects} manager className="min-h-0 flex-1" />
              </>
            )}
          </Card>
          {/* Plans scroll on their own next to the chat, so a long list never pushes the chat away. */}
          <section aria-label={t('plans')} className="flex min-h-0 flex-col gap-3 xl:h-[calc(100dvh-190px)] xl:min-h-[420px]">
            <div className="flex flex-col gap-2">
              <h2 className="flex items-center gap-2 text-[15px] font-semibold"><ClipboardList size={17} aria-hidden /> {t('plans')}</h2>
              {vm.anything && <SearchInput value={vm.query} onChange={vm.setQuery} label={t('searchPlans')} placeholder={t('searchPlaceholder')} />}
            </div>
            <div className="flex min-h-0 flex-col gap-3 xl:-mr-2 xl:overflow-y-auto xl:pr-2 xl:pb-2">
              <Group title={t('waiting')} count={waiting} tone={waiting ? 'amber' : 'slate'}>
                {vm.pendingChanges.map((c) => <PendingChange key={c.id} change={c} busy={vm.decideChange.isRunning} onDecide={(approve) => vm.decideChange.execute(c.id, approve)} />)}
                {waiting === 0 && (searching ? <p className="px-1 text-[13px] text-muted">{t('noMatches', { query: vm.query })}</p> : <Card><Empty title={t('noPlans')}>{t('noPlansBody')}</Empty></Card>)}
                {vm.pending.map((p, i) => <PendingPlan key={p.id} plan={p} agents={vm.agents} busy={vm.decide.isRunning} defaultOpen={i === 0} searching={searching} onDecide={(d) => vm.decide.execute(p.id, d)} />)}
              </Group>
              {vm.others.length > 0 && (
                <Group title={t('history')} count={vm.others.length}>
                  {vm.others.slice(0, shown).map((p) => <PlanSummary key={p.id} plan={p} searching={searching} />)}
                  {vm.others.length > shown && (
                    <Button size="sm" variant="ghost" className="self-center" onClick={() => setShown((n) => n + PAGE)}>{t('showMore', { n: Math.min(PAGE, vm.others.length - shown) })}</Button>
                  )}
                </Group>
              )}
              {vm.decidedChanges.length > 0 && (
                <Group title={t('changesHistory')} count={vm.decidedChanges.length}>
                  {vm.decidedChanges.map((c) => <ChangeSummary key={c.id} change={c} />)}
                </Group>
              )}
            </div>
          </section>
        </div>
      </QueryState>
    </>
  )
}

/** A part of the plans list that folds away: waiting plans, earlier plans, earlier changes. */
function Group({ title, count, tone = 'slate', children }: { title: string; count: number; tone?: 'amber' | 'slate'; children: ReactNode }) {
  const [open, setOpen] = useState(true)
  const id = useId()
  return (
    <div className="flex flex-col gap-3">
      <h3 className="text-[14px] font-semibold">
        <button type="button" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)} className="flex w-full cursor-pointer items-center gap-2 rounded-md py-0.5 text-left hover:text-accent">
          <ChevronRight size={15} aria-hidden className={cn('shrink-0 text-muted transition-transform motion-reduce:transition-none', open && 'rotate-90')} />
          <span>{title}</span> <Badge tone={tone}>{count}</Badge>
        </button>
      </h3>
      {open && <div id={id} className="flex flex-col gap-3">{children}</div>}
    </div>
  )
}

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

function PendingPlan({ plan, agents, busy, defaultOpen, searching, onDecide }: { plan: Plan; agents: readonly Agent[]; busy: boolean; defaultOpen: boolean; searching: boolean; onDecide: (d: { task_id: string; approve: boolean; assignee_id?: string }[]) => void }) {
  const t = useTranslations('Manager')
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
            {x.assignee_name && <span className="truncate text-[12px] text-muted">{x.assignee_name}</span>}
            <TaskStatusBadge status={x.status} />
          </li>
        ) : (
          <li key={x.id} className={cn('rounded-lg border border-line p-2.5', !approve[x.id] && 'border-dashed bg-surface-2')}>
            <label className="flex cursor-pointer items-start gap-2">
              <input type="checkbox" className="mt-1 h-4 w-4 accent-[var(--accent)]" checked={!!approve[x.id]} onChange={(e) => setApprove({ ...approve, [x.id]: e.target.checked })} />
              <span className="min-w-0 flex-1">
                <span className={cn('block text-[13.5px] font-medium', !approve[x.id] && 'text-muted line-through')}>{x.title}</span>
                {x.optional && <Badge className="mt-1">{t('optional')}</Badge>}
                {x.description && <span className="mt-0.5 line-clamp-3 block text-[12.5px] text-muted">{x.description}</span>}
                {x.depends_on.length > 0 && <span className="mt-1 block text-[12px] font-medium text-muted">{t('after', { tasks: quoted(plan.tasks.filter((y) => x.depends_on.includes(y.id)).map((y) => y.title)) })}</span>}
              </span>
            </label>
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

function PlanSummary({ plan, searching }: { plan: Plan; searching: boolean }) {
  const t = useTranslations('Manager')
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
            {x.assignee_id && <Link to={routes.agent(x.assignee_id)} className="truncate text-[12px] text-muted hover:text-accent">{x.assignee_name}</Link>}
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
  const a = (c.payload.agent ?? {}) as { role?: string; description?: string; display_name?: string; provider?: string | null }
  return a
}

/** What a new GitHub issue would say: shown in full before it goes out under the CEO's name. */
function issueDetails(c: ManagerChange) {
  if (c.kind !== 'create_issue') return null
  return (c.payload.issue ?? {}) as { title?: string; body?: string; labels?: string[] }
}

function PendingChange({ change, busy, onDecide }: { change: ManagerChange; busy: boolean; onDecide: (approve: boolean) => void }) {
  const t = useTranslations('Manager')
  const hire = hireDetails(change)
  const issue = issueDetails(change)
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
        </dl>
      )}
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

function ChangeSummary({ change }: { change: ManagerChange }) {
  const t = useTranslations('Manager')
  return (
    <Card className="p-4">
      <p className="text-[12px] font-medium text-muted">{t('changeKind')} · {timeAgo(change.decided_at ?? change.created_at)} · {t(`status.${change.status}`)}</p>
      <h4 className="font-semibold">{change.summary}</h4>
      {change.result && <p className="mt-1 line-clamp-3 text-[12.5px] text-muted">{change.result}</p>}
    </Card>
  )
}
