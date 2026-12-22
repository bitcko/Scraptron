import { Check, CornerDownLeft, GitCommitHorizontal, RotateCcw, ShieldAlert, ShieldCheck } from 'lucide-react'
import { useState } from 'react'
import { useTranslations } from 'use-intl'
import type { Project, Task } from '@/domain/models'
import { workWarning } from '@/domain/services'
import { Button } from '@/ui/atoms'
import { Markdown } from '@/ui/markdown'
import { RichTextEditor } from '@/ui/rich-text/editor'
import { RichTextView } from '@/ui/rich-text/field'
import type { useTaskActions } from '../use-tasks-view-model'

/** What was last said about a task's work: a reviewer's approval, or the changes asked for. */
export function ReviewLine({ task, className = 'mt-1 text-[12px]' }: { task: Task; className?: string }) {
  const t = useTranslations('Review')
  if (task.review_verdict === 'accepted' && task.status === 'review') {
    return <p className={`${className} flex items-center gap-1 font-medium text-ok`}><ShieldCheck size={12} aria-hidden className="shrink-0" /> {t('approvedBy', { name: task.review_by })}</p>
  }
  if (task.review_waiting && task.status === 'review') {
    return <p className={`${className} text-muted`}>{t('waiting')}</p>
  }
  if (task.review_verdict === 'failed' && task.status === 'review') {
    return <p className={`${className} flex items-center gap-1 font-medium text-warn`}><ShieldAlert size={12} aria-hidden className="shrink-0" /> {t('failedBy', { name: task.review_by })}</p>
  }
  if (task.review_verdict === 'changes' && task.status === 'running') {
    return <p className={`${className} text-muted`}>{t('changesBy', { name: task.review_by })}</p>
  }
  return null
}

/**
 * A finished task waiting for you: accept it (and, for code, merge its branch), or send it back to its chat
 * with what to change. Not a form of its own: it sits inside the task form.
 */
export function ReviewPanel({ task, project, actions, onDone }: { task: Task; project?: Project; actions: ReturnType<typeof useTaskActions>; onDone: () => void }) {
  const t = useTranslations('Review')
  const [comment, setComment] = useState('')
  const [missing, setMissing] = useState(false)
  const git = (project?.workspace_kind ?? 'git') === 'git'
  const [merge, setMerge] = useState(false)
  const base = project?.default_branch || 'main'
  const busy = actions.accept.isRunning || actions.requestChanges.isRunning || actions.commit.isRunning
  // The agent couldn't commit (Codex's sandbox, git off) or didn't: you can, so it can be merged.
  const uncommitted = git && !!task.session_id && workWarning(task) === 'uncommitted'
  const accept = async () => {
    if ((await actions.accept.execute(task.id, git && merge)) !== undefined) onDone()
  }
  const sendBack = async () => {
    if (!comment.trim()) return setMissing(true)
    if ((await actions.requestChanges.execute(task.id, comment.trim())) !== undefined) onDone()
  }
  return (
    <section aria-label={t('label')} className="flex flex-col gap-3 rounded-xl border border-line bg-surface-2/60 p-3">
      <h3 className="text-[13px] font-semibold">{t('title')}</h3>
      {task.review_verdict === 'accepted' && (
        <div className="flex flex-col gap-1.5 text-[13px]">
          <p className="flex items-start gap-1.5 font-medium text-ok"><ShieldCheck size={14} aria-hidden className="mt-0.5 shrink-0" /> <span>{t('approvedBy', { name: task.review_by })}</span></p>
          {task.review_note && <RichTextView text={task.review_note} className="rounded-lg bg-surface px-2.5 py-1.5" />}
        </div>
      )}
      {task.review_waiting && <p className="text-[13px] text-muted">{t('waiting')}</p>}
      {task.review_verdict === 'failed' && (
        <div className="flex flex-col gap-1.5 text-[13px]">
          <p className="flex items-start gap-1.5 font-medium text-warn"><ShieldAlert size={14} aria-hidden className="mt-0.5 shrink-0" /> <span>{t('failedBy', { name: task.review_by })}</span></p>
          {task.review_note && <div className="rounded-lg bg-surface px-2.5 py-1.5 text-muted"><Markdown text={task.review_note} /></div>}
          <div>
            <Button size="sm" onClick={() => actions.reviewAgain.execute(task.id)} loading={actions.reviewAgain.isRunning} disabled={busy}>
              <RotateCcw size={13} /> {t('askAgain', { name: task.review_by })}
            </Button>
          </div>
        </div>
      )}
      {task.review_rounds >= 3 && <p className="text-[13px] font-medium text-warn">{t('yourCall')}</p>}
      {uncommitted && (
        <div className="flex flex-col gap-1.5 text-[13px]">
          <p className="text-muted">{t('uncommittedHint', { base })}</p>
          <div>
            <Button size="sm" onClick={() => actions.commit.execute(task.session_id!)} loading={actions.commit.isRunning} disabled={busy}>
              <GitCommitHorizontal size={13} /> {t('commit')}
            </Button>
          </div>
        </div>
      )}
      <div className="flex flex-wrap items-center gap-3">
        <Button variant="primary" onClick={accept} loading={actions.accept.isRunning} disabled={busy}>
          <Check size={14} /> {t('accept')}
        </Button>
        {git && task.session_id && (
          <label className="flex cursor-pointer items-center gap-1.5 text-[13px]">
            <input type="checkbox" className="h-3.5 w-3.5" checked={merge} onChange={(e) => setMerge(e.target.checked)} /> {t('merge', { base })}
          </label>
        )}
      </div>
      <div className="flex flex-col gap-1.5">
        <RichTextEditor
          label={t('comment')}
          invalid={missing}
          placeholder={t('commentPlaceholder')}
          value={comment}
          onSubmit={() => void sendBack()}
          onChange={(v) => {
            setComment(v)
            setMissing(false)
          }}
        />
        {missing && <p className="text-[12px] text-danger">{t('commentNeeded')}</p>}
        <div>
          <Button onClick={sendBack} loading={actions.requestChanges.isRunning} disabled={busy}>
            <CornerDownLeft size={14} /> {t('sendBack')}
          </Button>
        </div>
      </div>
    </section>
  )
}
