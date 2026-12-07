import { AttachmentSchema, type Attachment } from '@/domain/models'

/** The files a message carries, from its saved `data` (none when it has none). */
export function attachmentsOf(data: unknown): Attachment[] {
  const r = AttachmentSchema.array().safeParse((data as { attachments?: unknown } | null | undefined)?.attachments)
  return r.success ? r.data : []
}
