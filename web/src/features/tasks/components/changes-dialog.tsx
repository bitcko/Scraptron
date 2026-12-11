import { useState } from 'react'
import { useTranslations } from 'use-intl'
import type { Task } from '@/domain/models'
import { Button, Textarea } from '@/ui/atoms'
import { Dialog, DialogFooter } from '@/ui/organisms'

/** Review → Running: what should change goes into the chat with it. */
export function ChangesDialog({ open, task, busy, onCancel, onSend }: { open: boolean; task?: Task; busy: boolean; onCancel: () => void; onSend: (comment: string) => Promise<void> }) {
  const t = useTranslations('Review')
  const tc = useTranslations('Common')
  const [comment, setComment] = useState('')
  const [missing, setMissing] = useState(false)
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onCancel()} title={t('backTitle', { title: task?.title ?? '' })} closeLabel={tc('close')}>
      <div className="flex flex-col gap-2">
        <Textarea autoFocus aria-label={t('comment')} aria-invalid={missing} rows={4} placeholder={t('commentPlaceholder')} value={comment} onChange={(e) => { setComment(e.target.value); setMissing(false) }} />
        {missing && <p className="text-[12px] text-danger">{t('commentNeeded')}</p>}
      </div>
      <DialogFooter>
        <Button onClick={onCancel}>{tc('cancel')}</Button>
        <Button variant="primary" loading={busy} onClick={async () => {
          if (!comment.trim()) return setMissing(true)
          await onSend(comment.trim())
          setComment('')
        }}>{t('sendBack')}</Button>
      </DialogFooter>
    </Dialog>
  )
}
