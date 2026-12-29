import { ListChecks, Settings2, Sparkles } from 'lucide-react'
import { useState } from 'react'
import { useTranslations } from 'use-intl'
import type { Plan, PlanDecision, PlanTask, Project } from '@/domain/models'
import { ChatPanel } from '@/features/chat/components/chat-panel'
import { AssistantSettingsDialog } from '@/features/manager/components/manager-settings'
import { Badge, Button } from '@/ui/atoms'
import { Card, CardHeader, LoadingSkeleton } from '@/ui/molecules'
import { useAgentLabel } from '@/features/shared/use-agent-label'
import { useProductOwner } from './use-product-owner'

/**
 * The project's Product Owner: describe a feature in its chat; the stories it proposes (with "done when"
 * criteria, points and subtasks) wait here until you add the ones you keep to the backlog.
 */
export function ProductOwnerCard({ project, canEdit }: { project: Project; canEdit: boolean }) {
  const t = useTranslations('ProductOwner')
  const vm = useProductOwner(project.id)
  const ts = useTranslations('ManagerSettings')
  const [open, setOpen] = useState(false)
  const [settings, setSettings] = useState(false)
  return (
    <Card className="mt-6">
      <AssistantSettingsDialog who="product_owner" open={settings} onOpenChange={setSettings} />
      <CardHeader
        title={<span className="flex items-center gap-2"><Sparkles size={15} aria-hidden /> {t('title')}</span>}
        sub={t('sub')}
        action={
          <div className="flex items-center gap-2">
            <Button size="sm" variant="ghost" onClick={() => setSettings(true)} aria-label={ts('product_owner.title')}><Settings2 size={14} aria-hidden /> {ts('open')}</Button>
            {/* Open at once: the chat shows it loading until the Product Owner is there. */}
            {canEdit && !open && <Button size="sm" variant="primary" onClick={() => setOpen(true)}>{t('describe')}</Button>}
          </div>
        }
      />
      {open && (vm.agent ? (
        <ChatPanel agent={vm.agent} projects={[project]} fixedProjectId={project.id} pickers={false} className="h-[28rem] border-b border-line" />
      ) : (
        <LoadingSkeleton variant="chat" className="h-[28rem] border-b border-line p-4" label={t('loading')} />
      ))}
      {vm.proposals.length > 0 && (
        <div className="flex flex-col gap-4 p-4">
          {vm.proposals.map((p) => <StoryProposal key={p.id} plan={p} canDecide={canEdit && p.can_decide !== false} busy={vm.decide.isRunning} onDecide={(d) => vm.decide.execute(p.id, d)} />)}
        </div>
      )}
      {!open && vm.proposals.length === 0 && <p className="px-4 py-3 text-[13px] text-muted">{t('empty')}</p>}
    </Card>
  )
}

/** One proposal: tick the stories and steps to keep, then add them to the backlog (nothing starts). */
export function StoryProposal({ plan, canDecide, busy, onDecide }: { plan: Plan; canDecide: boolean; busy: boolean; onDecide: (d: PlanDecision[]) => Promise<unknown> }) {
  const t = useTranslations('ProductOwner')
  const agentLabel = useAgentLabel()
  const tk = useTranslations('Kinds')
  const stories = plan.tasks.filter((x) => x.kind === 'story')
  const [kept, setKept] = useState<Record<string, boolean>>(() => Object.fromEntries(plan.tasks.map((x) => [x.id, true])))
  const keeps = (x: PlanTask) => kept[x.id] !== false && (!x.parent_id || kept[x.parent_id] !== false)
  const count = stories.filter(keeps).length
  const titleOf = (id: string) => plan.tasks.find((x) => x.id === id)?.title ?? ''
  const decide = (all: boolean) => onDecide(plan.tasks.map((x) => ({ task_id: x.id, approve: all && keeps(x) })))
  return (
    <section aria-label={t('proposal', { summary: plan.summary })} className="rounded-xl border border-accent/40 bg-accent-soft/30">
      <header className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-3">
        <ListChecks size={15} aria-hidden className="text-accent" />
        <h3 className="text-[14px] font-semibold">{plan.summary}</h3>
        <Badge tone="violet">{t('waiting')}</Badge>
        {plan.request && <p className="w-full text-[12.5px] text-muted">“{plan.request}”</p>}
      </header>
      <ul className="flex flex-col divide-y divide-line">
        {stories.map((s) => {
          const steps = plan.tasks.filter((x) => x.parent_id === s.id)
          return (
            <li key={s.id} className="px-4 py-3">
              <label className="flex cursor-pointer items-start gap-2">
                <input type="checkbox" className="mt-1 h-3.5 w-3.5" disabled={!canDecide} checked={kept[s.id] !== false} onChange={(e) => setKept({ ...kept, [s.id]: e.target.checked })} />
                <span className="min-w-0 flex-1">
                  <span className="flex flex-wrap items-center gap-2 text-[13.5px] font-medium">
                    {s.title}
                    <Badge tone="blue">{tk('story')}</Badge>
                    {s.points != null && <Badge>{t('points', { n: s.points })}</Badge>}
                    {s.source_ref && <a href={`https://github.com/${s.source_ref.replace('#', '/issues/')}`} target="_blank" rel="noopener noreferrer" className="text-[12px] font-normal text-accent hover:underline" onClick={(e) => e.stopPropagation()}>{t('from', { ref: s.source_ref })}</a>}
                  </span>
                  {s.description && <span className="mt-0.5 block text-[12.5px] whitespace-pre-wrap text-muted">{s.description}</span>}
                </span>
              </label>
              {s.acceptance.length > 0 && (
                <div className="mt-2 ml-6">
                  <p className="text-[12px] font-semibold">{t('doneWhen')}</p>
                  <ul className="ml-4 list-disc text-[12.5px]">{s.acceptance.map((a) => <li key={a}>{a}</li>)}</ul>
                </div>
              )}
              {steps.length > 0 && (
                <ul aria-label={t('stepsOf', { title: s.title })} className="mt-2 ml-6 flex flex-col gap-1">
                  {steps.map((x) => (
                    <li key={x.id}>
                      <label className="flex cursor-pointer items-start gap-2 text-[12.5px]">
                        <input type="checkbox" className="mt-0.5 h-3.5 w-3.5" disabled={!canDecide || kept[s.id] === false} checked={keeps(x)} onChange={(e) => setKept({ ...kept, [x.id]: e.target.checked })} />
                        <span className="min-w-0 flex-1">
                          <span className="font-medium">{x.title}</span>
                          <span className="text-muted"> · {agentLabel(x.assignee_id, x.assignee_name) ?? t('noAgent')}</span>
                          {x.depends_on.length > 0 && <span className="text-muted"> · {t('after', { titles: x.depends_on.map(titleOf).join(', ') })}</span>}
                        </span>
                      </label>
                    </li>
                  ))}
                </ul>
              )}
            </li>
          )
        })}
      </ul>
      {canDecide && (
        <footer className="flex flex-wrap items-center gap-2 border-t border-line px-4 py-3">
          <Button variant="primary" loading={busy} disabled={count === 0} onClick={() => void decide(true)}>{t('add', { n: count })}</Button>
          <Button variant="ghost" disabled={busy} onClick={() => void decide(false)}>{t('rejectAll')}</Button>
          <span className="text-[12px] text-muted">{t('nothingStarts')}</span>
        </footer>
      )}
    </section>
  )
}
