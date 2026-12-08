import { Building2, Check, ClipboardList, Crown, Settings2, X } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useTranslations } from 'use-intl'
import { quoted } from '@/domain/services'
import type { Agent, ManagerChange, Plan } from '@/domain/models'
import { displayName } from '@/domain/services'
import { ChatPanel } from '@/features/chat/components/chat-panel'
import { QueryState } from '@/features/shared/page'
import { AgentAvatar, TaskStatusBadge } from '@/features/shared/status'
import { agentOption } from '@/features/shared/options'
import { routes } from '@/lib/routes'
import { cn } from '@/lib/utils'
import { Badge, Button } from '@/ui/atoms'
import { timeAgo } from '@/ui/format'
import { Card, Combobox, Empty, PageHeader } from '@/ui/molecules'
import { useManagerViewModel } from '../use-manager-view-model'
import { ManagerSettingsDialog } from './manager-settings'

export function ManagerScreen() {
  const t = useTranslations('Manager')
  const vm = useManagerViewModel()
  const [settings, setSettings] = useState(false)
  return (
    <>
      <PageHeader
        title={<span className="flex items-center gap-2"><Crown size={20} className="text-accent" /> {t('title')}</span>}
        sub={t('sub')}
        actions={<Button onClick={() => setSettings(true)}><Settings2 size={15} /> {t('settings')}</Button>}
      />
      <ManagerSettingsDialog open={settings} onOpenChange={setSettings} />
      <QueryState skeleton="chat" loading={vm.loading} error={vm.error} onRetry={vm.retry}>
        <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_440px]">
          <Card className="flex h-[calc(100dvh-190px)] min-h-[420px] flex-col overflow-hidden max-sm:h-[calc(100dvh-130px)]">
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
          <section aria-label={t('plans')} className="flex flex-col gap-4">
            <h2 className="flex items-center gap-2 text-[15px] font-semibold"><ClipboardList size={17} /> {t('waiting')} <Badge tone={vm.pending.length + vm.pendingChanges.length ? 'amber' : 'slate'}>{vm.pending.length + vm.pendingChanges.length}</Badge></h2>
            {vm.pendingChanges.map((c) => <PendingChange key={c.id} change={c} busy={vm.decideChange.isRunning} onDecide={(approve) => vm.decideChange.execute(c.id, approve)} />)}
            {vm.pending.length === 0 && vm.pendingChanges.length === 0 && (
              <Card><Empty title={t('noPlans')}>{t('noPlansBody')}</Empty></Card>
            )}
            {vm.pending.map((p) => <PendingPlan key={p.id} plan={p} agents={vm.agents} busy={vm.decide.isRunning} onDecide={(d) => vm.decide.execute(p.id, d)} />)}
            {vm.others.length > 0 && <h2 className="mt-2 text-[15px] font-semibold">{t('history')}</h2>}
            {vm.others.map((p) => <PlanSummary key={p.id} plan={p} />)}
            {vm.decidedChanges.length > 0 && <h2 className="mt-2 text-[15px] font-semibold">{t('changesHistory')}</h2>}
            {vm.decidedChanges.map((c) => <ChangeSummary key={c.id} change={c} />)}
          </section>
        </div>
      </QueryState>
    </>
  )
}

function PendingPlan({ plan, agents, busy, onDecide }: { plan: Plan; agents: readonly Agent[]; busy: boolean; onDecide: (d: { task_id: string; approve: boolean; assignee_id?: string }[]) => void }) {
  const t = useTranslations('Manager')
  const [approve, setApprove] = useState<Record<string, boolean>>(() => Object.fromEntries(plan.tasks.map((x) => [x.id, true])))
  const [assignee, setAssignee] = useState<Record<string, string>>(() => Object.fromEntries(plan.tasks.map((x) => [x.id, x.assignee_id ?? ''])))
  const chosen = plan.tasks.filter((x) => approve[x.id])
  const missing = chosen.some((x) => !assignee[x.id])
  const canDecide = plan.can_decide !== false
  const submit = (all: boolean) =>
    onDecide(plan.tasks.map((x) => ({ task_id: x.id, approve: all && !!approve[x.id], assignee_id: assignee[x.id] || undefined })))
  return (
    <Card className="border-amber-500/40 p-4">
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <p className="text-[12px] font-medium text-muted">{plan.project_name}{plan.user_name ? ` · ${t('askedBy', { name: plan.user_name })}` : ''} · {timeAgo(plan.created_at)}</p>
          <h3 className="font-semibold">{plan.summary}</h3>
          {plan.request && <p className="mt-0.5 text-[12.5px] text-muted">“{plan.request}”</p>}
        </div>
        <Badge tone="amber">{t('needsApproval')}</Badge>
      </div>
      <ul className="mt-3 flex flex-col gap-2">
        {plan.tasks.map((x) => (
          <li key={x.id} className={cn('rounded-lg border border-line p-2.5', !approve[x.id] && 'border-dashed bg-surface-2')}>
            <label className="flex cursor-pointer items-start gap-2">
              <input type="checkbox" className="mt-1 h-4 w-4 accent-[var(--accent)]" checked={!!approve[x.id]} onChange={(e) => setApprove({ ...approve, [x.id]: e.target.checked })} />
              <span className="min-w-0 flex-1">
                <span className={cn('block text-[13.5px] font-medium', !approve[x.id] && 'text-muted line-through')}>{x.title}</span>
                {x.description && <span className="mt-0.5 line-clamp-3 block text-[12.5px] text-muted">{x.description}</span>}
                {x.depends_on.length > 0 && <span className="mt-1 block text-[12px] font-medium text-muted">{t('after', { tasks: quoted(plan.tasks.filter((y) => x.depends_on.includes(y.id)).map((y) => y.title)) })}</span>}
              </span>
            </label>
            <Combobox aria-label={t('assignee', { task: x.title })} size="sm" className="mt-2" placeholder={t('pickAgent')} value={assignee[x.id] ?? ''} onChange={(v) => setAssignee({ ...assignee, [x.id]: v })} options={agents.map((a) => agentOption(a))} />
          </li>
        ))}
      </ul>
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

function PlanSummary({ plan }: { plan: Plan }) {
  const t = useTranslations('Manager')
  return (
    <Card className="p-4">
      <p className="text-[12px] font-medium text-muted">{plan.project_name} · {timeAgo(plan.created_at)} · {t(`status.${plan.status}`)}</p>
      <h3 className="font-semibold">{plan.summary}</h3>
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
    </Card>
  )
}

/** What a hire would bring: the new agent's role and when to use it. */
function hireDetails(c: ManagerChange) {
  if (c.kind !== 'create_agent') return null
  const a = (c.payload.agent ?? {}) as { role?: string; description?: string; display_name?: string; provider?: string | null }
  return a
}

function PendingChange({ change, busy, onDecide }: { change: ManagerChange; busy: boolean; onDecide: (approve: boolean) => void }) {
  const t = useTranslations('Manager')
  const hire = hireDetails(change)
  return (
    <Card className="border-amber-500/40 p-4">
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-1.5 text-[12px] font-medium text-muted"><Building2 size={13} /> {t('changeKind')} · {timeAgo(change.created_at)}</p>
          <h3 className="font-semibold">{change.summary}</h3>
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
      <h3 className="font-semibold">{change.summary}</h3>
      {change.result && <p className="mt-1 line-clamp-3 text-[12.5px] text-muted">{change.result}</p>}
    </Card>
  )
}
