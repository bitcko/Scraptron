import { useCallback, useState } from 'react'
import { toast } from 'sonner'
import { useTranslations } from 'use-intl'
import { useRepositories } from '@/composition/repositories'
import { MAX_ATTACHMENTS, MAX_ATTACHMENT_BYTES, type Attachment } from '@/domain/models'
import { errorMessage } from '@/ui/error-message'

/** A file in the composer: uploading, or kept and ready to go with the next message. */
export interface Pending {
  key: string
  name: string
  size: number
  attachment?: Attachment
}

/**
 * Files for the next message: each is uploaded as soon as it is added (to this chat, when there is one), shown
 * as a chip, and goes with Send. Removing one takes it back from the server too.
 */
export function useAttachments(sessionId: string | undefined) {
  const { sessions } = useRepositories()
  const t = useTranslations()
  const [items, setItems] = useState<Pending[]>([])

  const add = useCallback(
    async (files: readonly File[]) => {
      const room = MAX_ATTACHMENTS - items.length
      if (files.length > room) toast.error(t('Attach.tooMany', { n: MAX_ATTACHMENTS }))
      for (const file of files.slice(0, Math.max(0, room))) {
        if (file.size > MAX_ATTACHMENT_BYTES) {
          toast.error(t('Attach.tooBig', { name: file.name }))
          continue
        }
        const key = `${file.name}-${file.size}-${Math.random()}`
        setItems((now) => [...now, { key, name: file.name, size: file.size }])
        const r = await sessions.upload(file, sessionId)
        if (r.ok) {
          setItems((now) => now.map((p) => (p.key === key ? { ...p, name: r.value.name, attachment: r.value } : p)))
        } else {
          setItems((now) => now.filter((p) => p.key !== key))
          toast.error(errorMessage(r.error, t))
        }
      }
    },
    [items.length, sessions, sessionId, t],
  )

  const remove = useCallback(
    (key: string) => {
      const p = items.find((x) => x.key === key)
      setItems((now) => now.filter((x) => x.key !== key))
      if (p?.attachment) void sessions.removeUpload(p.attachment.id)
    },
    [items, sessions],
  )

  return {
    items,
    add,
    remove,
    /** Forget them after they were sent (they are the chat's now). */
    clear: () => setItems([]),
    /** Put them back when a send failed. */
    restore: (kept: Pending[]) => setItems(kept),
    uploading: items.some((p) => !p.attachment),
    ids: items.flatMap((p) => (p.attachment ? [p.attachment.id] : [])),
    fileUrl: sessions.fileUrl,
  }
}
