import { FileText, Loader2, Paperclip, X } from 'lucide-react'
import { useTranslations } from 'use-intl'
import type { Attachment } from '@/domain/models'
import { fileSize } from '@/ui/format'
import type { Pending } from '../use-attachments'

const PICTURES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp']

/** Files on a sent message: pictures as a small preview, the rest as a link to download. */
export function AttachmentList({ files, url }: { files: readonly Attachment[]; url: (id: string) => string }) {
  const t = useTranslations('Attach')
  return (
    <ul aria-label={t('files', { n: files.length })} className="mt-1 flex max-w-[85%] flex-wrap justify-end gap-1.5 self-end">
      {files.map((f) => (
        <li key={f.id}>
          <a
            href={url(f.id)}
            target="_blank"
            rel="noopener noreferrer"
            download={PICTURES.includes(f.mime) ? undefined : f.name}
            title={t('open', { name: f.name })}
            className="flex max-w-56 items-center gap-2 rounded-lg border border-line bg-surface px-2 py-1.5 text-[12px] hover:bg-surface-2"
          >
            {PICTURES.includes(f.mime) ? (
              <img src={url(f.id)} alt="" className="h-9 w-9 shrink-0 rounded object-cover" />
            ) : (
              <FileText size={16} aria-hidden className="shrink-0 text-muted" />
            )}
            <span className="min-w-0">
              <span className="block truncate font-medium">{f.name}</span>
              <span className="block text-muted">{fileSize(f.size)}</span>
            </span>
          </a>
        </li>
      ))}
    </ul>
  )
}

/** Files in the composer, before Send: uploading, or ready, each with ×. */
export function PendingFiles({ items, onRemove }: { items: readonly Pending[]; onRemove: (key: string) => void }) {
  const t = useTranslations('Attach')
  if (!items.length) return null
  return (
    <ul aria-label={t('pending')} className="flex flex-wrap gap-1.5 px-3 pt-2.5">
      {items.map((p) => (
        <li key={p.key} className="flex max-w-60 items-center gap-1.5 rounded-lg border border-line bg-surface-2 py-1 pr-1 pl-2 text-[12px]">
          {p.attachment ? <Paperclip size={12} aria-hidden className="shrink-0 text-muted" /> : <Loader2 size={12} aria-label={t('uploading')} className="shrink-0 animate-spin text-muted motion-reduce:animate-none" />}
          <span className="min-w-0 truncate font-medium">{p.name}</span>
          <span className="shrink-0 text-muted">{fileSize(p.size)}</span>
          <button type="button" aria-label={t('remove', { name: p.name })} title={t('remove', { name: p.name })} onClick={() => onRemove(p.key)} className="shrink-0 cursor-pointer rounded p-0.5 text-muted hover:bg-surface hover:text-danger">
            <X size={12} />
          </button>
        </li>
      ))}
    </ul>
  )
}
