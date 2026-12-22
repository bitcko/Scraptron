import { ExternalLink } from 'lucide-react'
import { useState } from 'react'
import { Controller, useForm } from 'react-hook-form'
import { useTranslations } from 'use-intl'
import type { OpenedIssue, Project } from '@/domain/models'
import { checkIssueLabels, checkIssueTitle, issueLabels } from '@/domain/services'
import { Button, Input } from '@/ui/atoms'
import { Field } from '@/ui/molecules'
import { Dialog, DialogFooter } from '@/ui/organisms'
import { RichTextEditor } from '@/ui/rich-text/editor'
import { useNewIssue } from '../use-new-issue'

/**
 * Write a GitHub issue on the project's repository. It goes out with the person's own GitHub sign-in (`gh` on a
 * machine of theirs), so it reads as theirs; once opened, a link to it.
 */
export function NewIssueDialog({ project, onClose }: { project: Project; onClose: () => void }) {
  const t = useTranslations('NewIssue')
  const tr = useTranslations()
  const open = useNewIssue(project.id)
  const [opened, setOpened] = useState<OpenedIssue | null>(null)
  type Values = { title: string; body: string; labels: string }
  const { register, control, handleSubmit, formState: { errors } } = useForm<Values>({ mode: 'onTouched', defaultValues: { title: '', body: '', labels: '' } })
  const check = (f: (v: string) => string | null) => (v: string) => { const k = f(v); return k ? tr(`Errors.${k}`) : true }
  const submit = handleSubmit(async (v) => {
    const r = await open.execute({ title: v.title.trim(), body: v.body, labels: issueLabels(v.labels) })
    if (r !== undefined) setOpened(r)
  })

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={t('title')} description={t('sub')} closeLabel={tr('Common.close')} wide>
      {opened ? (
        <div className="flex flex-col gap-3">
          <p className="text-[13.5px]">{t('opened', { ref: `${opened.repo}#${opened.number}` })}</p>
          <a href={opened.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 text-[13.5px] font-medium text-accent hover:underline">
            {t('see', { n: opened.number })} <ExternalLink size={14} />
          </a>
          <DialogFooter><Button variant="primary" onClick={onClose}>{tr('Common.close')}</Button></DialogFooter>
        </div>
      ) : (
        <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
          <Field label={t('titleLabel')} error={errors.title?.message}>
            <Input aria-invalid={!!errors.title} autoFocus {...register('title', { validate: check(checkIssueTitle) })} />
          </Field>
          <Field group label={t('body')} hint={t('bodyHint')}>
            <Controller control={control} name="body" render={({ field }) => <RichTextEditor label={t('body')} className="min-h-44" value={field.value} onChange={field.onChange} />} />
          </Field>
          <Field label={t('labels')} hint={t('labelsHint')} error={errors.labels?.message}>
            <Input aria-invalid={!!errors.labels} placeholder="bug, ui" {...register('labels', { validate: check(checkIssueLabels) })} />
          </Field>
          <DialogFooter>
            <Button onClick={onClose}>{tr('Common.cancel')}</Button>
            <Button type="submit" variant="primary" loading={open.isRunning}>{t('open')}</Button>
          </DialogFooter>
        </form>
      )}
    </Dialog>
  )
}
