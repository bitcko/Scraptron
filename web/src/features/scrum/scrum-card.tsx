import { Flag, MessagesSquare, Repeat, Settings2, Trash2, UserRound } from 'lucide-react'
import { useState } from 'react'
import { useTranslations } from 'use-intl'
import type { Agent, Project, Retro, Schedule, ScheduleInput, Sprint } from '@/domain/models'
import { ChatPanel } from '@/features/chat/components/chat-panel'
import { AssistantSettingsDialog } from '@/features/manager/components/manager-settings'
import { agentOption } from '@/features/shared/options'
import { Badge, Button, Input, Switch } from '@/ui/atoms'
import { Markdown } from '@/ui/markdown'
import { Card, CardHeader, Combobox, Field, LoadingSkeleton, Select, TimePicker } from '@/ui/molecules'
import { RichTextEditor } from '@/ui/rich-text/editor'
import { useConfirm } from '@/ui/organisms/confirm'
import { useScrum } from './use-scrum'

const points = (s: Sprint) => s.items.reduce((n, x) => n + (x.points ?? 1), 0)
const donePoints = (s: Sprint) => s.items.filter((x) => x.status === 'done').reduce((n, x) => n + (x.points ?? 1), 0)

/**
 * The project's Scrum Master: plan a sprint in its chat; a proposed sprint waits here (keep the items you
 * want, then start it); the running one shows its progress until you close it (or its last day passes).
 * Then the last sprint's retrospective: the Scrum Master asks the team, and its report shows here. Below,
 * the project's schedules: tasks that repeat, and stand-up summaries.
 */
export function ScrumCard({ project, agents, canEdit, canManage }: { project: Project; agents: readonly Agent[]; canEdit: boolean; canManage: boolean }) {
  const t = useTranslations('Scrum')
  const tc = useTranslations('Common')
  const vm = useScrum(project.id)
  const confirm = useConfirm()
  const ts = useTranslations('ManagerSettings')
  const [settings, setSettings] = useState(false)
  const [open, setOpen] = useState(false)
  return (
    <Card className="mt-6">
      <CardHeader title={<span className="flex items-center gap-2"><Flag size={15} aria-hidden /> {t('title')}</span>} sub={t('sub')}
        action={
          <div className="flex items-center gap-2">
            <Button size="sm" variant="ghost" onClick={() => setSettings(true)} aria-label={ts('scrum_master.title')}><Settings2 size={14} aria-hidden /> {ts('open')}</Button>
            {canEdit && !open && <Button size="sm" variant="primary" onClick={() => setOpen(true)}>{t('plan')}</Button>}
          </div>
        } />
      <AssistantSettingsDialog who="scrum_master" open={settings} onOpenChange={setSettings} />
      {open && (vm.agent ? (
        <ChatPanel agent={vm.agent} projects={[project]} fixedProjectId={project.id} pickers={false} className="h-[26rem] border-b border-line" />
      ) : (
        <LoadingSkeleton variant="chat" className="h-[26rem] border-b border-line p-4" label={tc('loading')} />
      ))}
      <div className="flex flex-col gap-4 p-4">
        {vm.active && (
          <section aria-label={t('activeLabel', { name: vm.active.name })} className="rounded-xl border border-line p-3">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-[14px] font-semibold">{vm.active.name}</h3>
              <Badge tone="green">{t('running')}</Badge>
              <span className="text-[12px] text-muted">{t('ends', { date: vm.active.ends_on })}</span>
              {canManage && (
                <Button size="sm" variant="ghost" className="ml-auto" onClick={async () => {
                  if (await confirm({ title: t('closeTitle', { name: vm.active!.name }), body: t('closeBody'), confirm: t('close'), cancel: t('cancel') })) await vm.close.execute(vm.active!.id)
                }}>{t('close')}</Button>
              )}
            </div>
            {vm.active.goal && <p className="mt-1 text-[13px] text-muted">{vm.active.goal}</p>}
            <p className="mt-2 text-[12.5px]">{t('progress', { done: donePoints(vm.active), total: points(vm.active) })}</p>
            <div className="mt-1 h-2 rounded-full bg-surface-2" role="progressbar" aria-label={t('progressLabel')} aria-valuemin={0} aria-valuemax={points(vm.active)} aria-valuenow={donePoints(vm.active)}>
              <div className="h-full rounded-full bg-ok" style={{ width: `${points(vm.active) ? Math.round((100 * donePoints(vm.active)) / points(vm.active)) : 0}%` }} />
            </div>
          </section>
        )}
        {vm.proposed.map((s) => <Proposed key={s.id} sprint={s} canManage={canManage} busy={vm.decide.isRunning} onDecide={(approve, keep) => vm.decide.execute(s.id, approve, keep)} />)}
        {!vm.active && vm.proposed.length === 0 && !vm.lastDone && <p className="text-[13px] text-muted">{t('none')}</p>}
        {vm.lastDone?.retro && <RetroSection sprint={vm.lastDone} retro={vm.lastDone.retro} canEdit={canEdit} busy={vm.startRetro.isRunning} onStart={() => vm.startRetro.execute(vm.lastDone!.id)} />}
        <Schedules schedules={vm.schedules} agents={agents} canEdit={canEdit} vm={vm} />
      </div>
    </Card>
  )
}

function Proposed({ sprint, canManage, busy, onDecide }: { sprint: Sprint; canManage: boolean; busy: boolean; onDecide: (approve: boolean, keep?: string[]) => Promise<unknown> }) {
  const t = useTranslations('Scrum')
  const [keep, setKeep] = useState<string[]>(sprint.task_ids)
  return (
    <section aria-label={t('proposedLabel', { name: sprint.name })} className="rounded-xl border border-accent/40 bg-accent-soft/30 p-3">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="text-[14px] font-semibold">{sprint.name}</h3>
        <Badge tone="violet">{t('waiting')}</Badge>
        <span className="text-[12px] text-muted">{t('days', { from: sprint.starts_on, to: sprint.ends_on })}</span>
      </div>
      {sprint.goal && <p className="mt-1 text-[13px] text-muted">{sprint.goal}</p>}
      <ul className="mt-2 flex flex-col gap-1">
        {sprint.items.map((x) => (
          <li key={x.id}>
            <label className="flex cursor-pointer items-center gap-2 text-[13px]">
              <input type="checkbox" className="h-3.5 w-3.5" disabled={!canManage} checked={keep.includes(x.id)} onChange={(e) => setKeep(e.target.checked ? [...keep, x.id] : keep.filter((k) => k !== x.id))} />
              <span className="flex-1">{x.title}</span>
              {x.agent && <span className="flex items-center gap-1 text-[12px] text-muted"><UserRound size={12} aria-hidden />{[x.agent, x.agent_role].filter(Boolean).join(' · ')}</span>}
              {x.points != null && <span className="text-[12px] text-muted">{t('pts', { n: x.points })}</span>}
            </label>
          </li>
        ))}
      </ul>
      {canManage && (
        <div className="mt-3 flex gap-2">
          <Button variant="primary" loading={busy} disabled={!keep.length} onClick={() => void onDecide(true, keep)}>{t('start', { n: keep.length })}</Button>
          <Button variant="ghost" disabled={busy} onClick={() => void onDecide(false)}>{t('reject')}</Button>
        </div>
      )}
    </section>
  )
}

const RETRO_TONE = { waiting: 'amber', running: 'blue', done: 'green' } as const

/** A closed sprint's retrospective: while the Scrum Master talks with the team, then its outcome and report. */
function RetroSection({ sprint, retro, canEdit, busy, onStart }: { sprint: Sprint; retro: Retro; canEdit: boolean; busy: boolean; onStart: () => Promise<unknown> }) {
  const t = useTranslations('Scrum')
  const [full, setFull] = useState(false)
  const lists = [
    ['wentWell', retro.went_well],
    ['toImprove', retro.to_improve],
    ['actions', retro.actions],
  ] as const
  return (
    <section aria-label={t('retroLabel', { name: sprint.name })} className="rounded-xl border border-line p-3">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="flex items-center gap-2 text-[14px] font-semibold"><MessagesSquare size={14} aria-hidden /> {t('retroTitle', { name: sprint.name })}</h3>
        <Badge tone={RETRO_TONE[retro.status]}>{t(`retroStatus.${retro.status}`)}</Badge>
        {retro.status === 'waiting' && canEdit && <Button size="sm" variant="primary" className="ml-auto" loading={busy} onClick={() => void onStart()}>{t('retroStart')}</Button>}
      </div>
      {retro.status === 'waiting' && <p className="mt-1 text-[13px] text-muted">{retro.error ? t('retroWaitsWhy', { why: retro.error }) : t('retroWaits')}</p>}
      {retro.status === 'running' && <p className="mt-1 text-[13px] text-muted">{t('retroRunning')}</p>}
      {retro.status === 'done' && (
        <>
          <p className="mt-1 text-[13px]">{retro.summary}</p>
          <div className="mt-2 grid gap-3 sm:grid-cols-3">
            {lists.map(([key, items]) => (
              <div key={key}>
                <h4 className="text-[12.5px] font-semibold">{t(key)}</h4>
                {items.length === 0 ? <p className="text-[12.5px] text-muted">{t('nothingNoted')}</p> : (
                  <ul className="mt-1 list-disc pl-4 text-[12.5px]">{items.map((x, i) => <li key={i}>{x}</li>)}</ul>
                )}
              </div>
            ))}
          </div>
          {(retro.next_sprint_id || retro.plan_id) && <p className="mt-2 text-[12.5px] text-muted">{t('retroProposed', { sprint: retro.next_sprint_id ? 'yes' : 'no', stories: retro.plan_id ? 'yes' : 'no' })}</p>}
          <Button size="sm" variant="ghost" className="mt-2" aria-expanded={full} onClick={() => setFull(!full)}>{full ? t('hideReport') : t('showReport')}</Button>
          {full && <div className="mt-2 rounded-lg bg-surface-2 p-3 text-[13px]"><Markdown text={retro.report} /></div>}
        </>
      )}
    </section>
  )
}

const DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const

function Schedules({ schedules, agents, canEdit, vm }: { schedules: readonly Schedule[]; agents: readonly Agent[]; canEdit: boolean; vm: ReturnType<typeof useScrum> }) {
  const t = useTranslations('Scrum')
  const [adding, setAdding] = useState(false)
  const blank: ScheduleInput = { kind: 'standup', title: '', description: '', assignee_id: null, every: 'weekdays', hour: 9, weekday: 0 }
  const [draft, setDraft] = useState<ScheduleInput>(blank)
  const when = (s: Pick<Schedule, 'every' | 'hour' | 'weekday'>) => t(`when.${s.every}`, { hour: String(s.hour).padStart(2, '0'), day: t(`day.${DAYS[s.weekday] ?? 'mon'}`) })
  return (
    <section aria-label={t('schedules')} className="flex flex-col gap-2">
      <h3 className="flex items-center gap-2 text-[13px] font-semibold"><Repeat size={14} aria-hidden /> {t('schedules')}</h3>
      {schedules.length === 0 && !adding && <p className="text-[13px] text-muted">{t('noSchedules')}</p>}
      <ul className="flex flex-col divide-y divide-line">
        {schedules.map((s) => (
          <li key={s.id} className="flex flex-wrap items-center gap-2 py-1.5 text-[13px]">
            <span className="min-w-0 flex-1"><span className="font-medium">{s.title}</span> <span className="text-muted">· {t(`kind.${s.kind}`)} · {when(s)}</span></span>
            {canEdit && <Switch label={t('enabled', { title: s.title })} checked={s.enabled} onChange={(on) => void vm.setSchedule.execute(s.id, on)} />}
            {canEdit && <Button size="icon" variant="ghost" aria-label={t('remove', { title: s.title })} onClick={() => void vm.removeSchedule.execute(s.id)}><Trash2 size={14} /></Button>}
          </li>
        ))}
      </ul>
      {canEdit && !adding && <div><Button size="sm" onClick={() => setAdding(true)}>{t('addSchedule')}</Button></div>}
      {adding && (
        <div className="flex flex-col gap-2 rounded-lg border border-line p-3">
          <div className="grid gap-2 sm:grid-cols-2">
            <Field label={t('what')}>
              <Select value={draft.kind} onChange={(e) => setDraft({ ...draft, kind: e.target.value as ScheduleInput['kind'] })}>
                <option value="standup">{t('kind.standup')}</option>
                <option value="task">{t('kind.task')}</option>
              </Select>
            </Field>
            <Field label={t('titleField')}>
              <Input value={draft.title} placeholder={draft.kind === 'task' ? t('taskPlaceholder') : t('standupPlaceholder')} onChange={(e) => setDraft({ ...draft, title: e.target.value })} />
            </Field>
          </div>
          {draft.kind === 'task' && (
            <>
              <Field label={t('agent')}>
                <Combobox value={draft.assignee_id ?? ''} onChange={(v) => setDraft({ ...draft, assignee_id: v || null })} options={[{ value: '', label: t('pickAgent') }, ...agents.map((a) => agentOption(a))]} />
              </Field>
              <Field group label={t('brief')}>
                <RichTextEditor label={t('brief')} value={draft.description ?? ''} onChange={(description) => setDraft((d) => ({ ...d, description }))} />
              </Field>
            </>
          )}
          <div className="grid gap-2 sm:grid-cols-3">
            <Field label={t('repeats')}>
              <Select value={draft.every} onChange={(e) => setDraft({ ...draft, every: e.target.value as ScheduleInput['every'] })}>
                {(['daily', 'weekdays', 'weekly'] as const).map((e) => <option key={e} value={e}>{t(`every.${e}`)}</option>)}
              </Select>
            </Field>
            {draft.every === 'weekly' && (
              <Field label={t('onDay')}>
                <Select value={draft.weekday} onChange={(e) => setDraft({ ...draft, weekday: Number(e.target.value) })}>
                  {DAYS.map((d, i) => <option key={d} value={i}>{t(`day.${d}`)}</option>)}
                </Select>
              </Field>
            )}
            <Field group label={t('atHour')}>
              {/* Schedules run on the hour. */}
              <TimePicker label={t('atHour')} step={60} value={`${String(draft.hour).padStart(2, '0')}:00`} onChange={(v) => setDraft({ ...draft, hour: Number(v.slice(0, 2)) })} />
            </Field>
          </div>
          <div className="flex gap-2">
            <Button variant="primary" loading={vm.addSchedule.isRunning} onClick={async () => {
              if ((await vm.addSchedule.execute(draft)) !== undefined) {
                setDraft(blank)
                setAdding(false)
              }
            }}>{t('save')}</Button>
            <Button variant="ghost" onClick={() => setAdding(false)}>{t('cancel')}</Button>
          </div>
        </div>
      )}
    </section>
  )
}
