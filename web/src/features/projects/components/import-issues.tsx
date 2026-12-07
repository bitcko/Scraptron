import { useQuery } from '@tanstack/react-query'
import { ArrowLeft, ArrowRight } from 'lucide-react'
import { useState } from 'react'
import { useTranslations } from 'use-intl'
import { useRepositories } from '@/composition/repositories'
import type { Issue, IssueFilter, Project } from '@/domain/models'
import { unwrap } from '@/domain/result'
import { StoryProposal } from '@/features/product-owner/product-owner-card'
import { useProductOwner } from '@/features/product-owner/use-product-owner'
import { useAction } from '@/features/shared/use-action'
import { Badge, Button, Input, Spinner } from '@/ui/atoms'
import { Field, Select } from '@/ui/molecules'
import { Dialog, DialogFooter } from '@/ui/organisms'
import { errorMessage } from '@/ui/error-message'

type Step = 'pick' | 'how' | 'review' | 'refining'

/**
 * Import GitHub issues, step by step: pick them (a worker lists them with its own `gh`), choose how (as they
 * are, or refined by the Product Owner), then add them to the backlog, or approve the stories it proposes
 * next to the issues they came from. An issue already imported is marked and can't be picked again.
 */
export function ImportIssuesDialog({ project, open, onClose }: { project: Project; open: boolean; onClose: () => void }) {
  const t = useTranslations('Import')
  const tc = useTranslations('Common')
  const tr = useTranslations()
  const { projects } = useRepositories()
  const [step, setStep] = useState<Step>('pick')
  const [filter, setFilter] = useState<IssueFilter>({ state: 'open' })
  const [asked, setAsked] = useState<IssueFilter | null>(null)
  const [picked, setPicked] = useState<number[]>([])
  const [mode, setMode] = useState<'as_is' | 'refine'>('as_is')
  const list = useQuery({ queryKey: ['issues', project.id, asked], queryFn: async () => unwrap(await projects.issues(project.id, asked!)), enabled: open && !!asked, retry: false })
  const issues = list.data?.issues ?? []
  const chosen = issues.filter((x) => picked.includes(x.number))
  const run = useAction(async (m: 'as_is' | 'refine') => unwrap(await projects.importIssues(project.id, { repo: list.data!.repo, mode: m, issues: chosen })), (r) => r.message)
  const po = useProductOwner(project.id)
  // The Product Owner's proposal from these issues, once it arrives.
  const refs = chosen.map((x) => `${list.data?.repo}#${x.number}`)
  const proposal = po.proposals.find((p) => p.tasks.some((x) => refs.includes(x.source_ref)))
  const close = () => {
    setStep('pick')
    setPicked([])
    setAsked(null)
    onClose()
  }

  return (
    <Dialog open={open} onOpenChange={(o) => !o && close()} title={t('title')} description={t(`step.${step}`)} closeLabel={tc('close')} wide>
      {step === 'pick' && (
        <div className="flex flex-col gap-3">
          <div className="grid gap-2 sm:grid-cols-4">
            <Field label={t('state')}>
              <Select value={filter.state} onChange={(e) => setFilter({ ...filter, state: e.target.value as IssueFilter['state'] })}>
                {(['open', 'closed', 'all'] as const).map((s) => <option key={s} value={s}>{t(`states.${s}`)}</option>)}
              </Select>
            </Field>
            {(['label', 'milestone', 'assignee'] as const).map((k) => (
              <Field key={k} label={t(k)}>
                <Input value={filter[k] ?? ''} onChange={(e) => setFilter({ ...filter, [k]: e.target.value })} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); setAsked({ ...filter }) } }} />
              </Field>
            ))}
          </div>
          <div>
            <Button onClick={() => setAsked({ ...filter })} loading={list.isFetching}>{asked ? t('again') : t('load')}</Button>
          </div>
          {list.isFetching && !list.data ? (
            <Spinner label={t('loading')} />
          ) : list.error ? (
            <p role="alert" className="text-[13px] text-danger">{errorMessage(list.error, tr)}</p>
          ) : list.data && (
            <>
              <p className="flex items-center gap-2 text-[13px] text-muted">
                {t('found', { n: issues.length, repo: list.data.repo })}
                {issues.some((x) => !x.imported) && (
                  <Button size="sm" variant="ghost" onClick={() => setPicked(picked.length ? [] : issues.filter((x) => !x.imported).map((x) => x.number))}>{picked.length ? t('none') : t('all')}</Button>
                )}
              </p>
              <ul aria-label={t('issues')} className="flex max-h-80 flex-col divide-y divide-line overflow-y-auto rounded-lg border border-line">
                {issues.map((x) => (
                  <li key={x.number} className="px-3 py-2">
                    <label className="flex cursor-pointer items-start gap-2 text-[13px]">
                      <input type="checkbox" className="mt-0.5 h-3.5 w-3.5" disabled={x.imported} checked={x.imported || picked.includes(x.number)}
                        onChange={(e) => setPicked(e.target.checked ? [...picked, x.number] : picked.filter((n) => n !== x.number))} />
                      <span className="min-w-0 flex-1">
                        <span className="font-medium">#{x.number} {x.title}</span>
                        {x.imported && <Badge tone="emerald" className="ml-2">{t('imported')}</Badge>}
                        {x.labels.length > 0 && <span className="ml-2 text-[12px] text-muted">{x.labels.join(', ')}</span>}
                      </span>
                    </label>
                  </li>
                ))}
              </ul>
            </>
          )}
          <DialogFooter>
            <Button onClick={close}>{tc('cancel')}</Button>
            <Button variant="primary" disabled={!chosen.length} onClick={() => setStep('how')}>{t('next', { n: chosen.length })} <ArrowRight size={14} /></Button>
          </DialogFooter>
        </div>
      )}

      {step === 'how' && (
        <div role="radiogroup" aria-label={t('how')} className="flex flex-col gap-2">
          {(['as_is', 'refine'] as const).map((m) => (
            <label key={m} className="flex cursor-pointer items-start gap-2 rounded-lg border border-line p-3 text-[13px]">
              <input type="radio" name="mode" className="mt-0.5" checked={mode === m} onChange={() => setMode(m)} />
              <span><span className="font-medium">{t(`mode.${m}`)}</span><span className="block text-muted">{t(`modeHint.${m}`)}</span></span>
            </label>
          ))}
          <DialogFooter>
            <Button onClick={() => setStep('pick')}><ArrowLeft size={14} /> {t('back')}</Button>
            {mode === 'as_is' ? (
              <Button variant="primary" onClick={() => setStep('review')}>{t('review')} <ArrowRight size={14} /></Button>
            ) : (
              <Button variant="primary" loading={run.isRunning} onClick={async () => { if ((await run.execute('refine')) !== undefined) setStep('refining') }}>{t('askPo')}</Button>
            )}
          </DialogFooter>
        </div>
      )}

      {step === 'review' && (
        <div className="flex flex-col gap-3">
          <ul aria-label={t('toAdd')} className="flex flex-col gap-1 text-[13px]">
            {chosen.map((x) => (
              <li key={x.number} className="rounded-md bg-surface-2 px-3 py-1.5">
                <span className="font-medium">{x.title}</span>
                {x.labels.length > 0 && <span className="ml-2 text-[12px] text-muted">{x.labels.map((l) => l.toLowerCase()).join(', ')}</span>}
              </li>
            ))}
          </ul>
          <DialogFooter>
            <Button onClick={() => setStep('how')}><ArrowLeft size={14} /> {t('back')}</Button>
            <Button variant="primary" loading={run.isRunning} onClick={async () => { if ((await run.execute('as_is')) !== undefined) close() }}>{t('add', { n: chosen.length })}</Button>
          </DialogFooter>
        </div>
      )}

      {step === 'refining' && (
        <div className="flex flex-col gap-3">
          {!proposal ? (
            <div className="flex items-center gap-3 text-[13px] text-muted"><Spinner label={t('writing')} /> {t('writing')}</div>
          ) : (
            <div className="grid gap-4 lg:grid-cols-[2fr_3fr]">
              <section aria-label={t('fromIssues')} className="flex flex-col gap-2">
                <h3 className="text-[13px] font-semibold">{t('fromIssues')}</h3>
                {chosen.map((x) => <IssueBox key={x.number} issue={x} />)}
              </section>
              <StoryProposal plan={proposal} canDecide={proposal.can_decide !== false} busy={po.decide.isRunning} onDecide={async (d) => { if ((await po.decide.execute(proposal.id, d)) !== undefined) close() }} />
            </div>
          )}
          <DialogFooter>
            <Button onClick={close}>{proposal ? tc('close') : t('later')}</Button>
          </DialogFooter>
        </div>
      )}
    </Dialog>
  )
}

function IssueBox({ issue }: { issue: Issue }) {
  return (
    <article className="rounded-lg border border-line p-3 text-[12.5px]">
      <a href={issue.url} target="_blank" rel="noopener noreferrer" className="font-medium text-accent hover:underline">#{issue.number} {issue.title}</a>
      {issue.body && <p className="mt-1 line-clamp-6 whitespace-pre-wrap text-muted">{issue.body}</p>}
    </article>
  )
}
