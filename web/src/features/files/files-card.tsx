import { useQuery } from '@tanstack/react-query'
import { ChevronRight, Download, ExternalLink, File, Folder, FolderOpen } from 'lucide-react'
import { useState } from 'react'
import { useTranslations } from 'use-intl'
import { useRepositories } from '@/composition/repositories'
import type { Project, ProjectFiles } from '@/domain/models'
import { unwrap } from '@/domain/result'
import { Button } from '@/ui/atoms'
import { errorMessage } from '@/ui/error-message'
import { Markdown } from '@/ui/markdown'
import { Card, CardHeader, LoadingSkeleton } from '@/ui/molecules'

type FileContent = NonNullable<ProjectFiles['file']>

const size = (n: number) => (n < 1024 ? `${n} B` : n < 1_048_576 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1_048_576).toFixed(1)} MB`)

/** The file's text (UTF-8), for text and Markdown previews. */
function textOf(f: FileContent): string {
  const bin = atob(f.data)
  return new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)))
}

function blobOf(f: FileContent): Blob {
  const bin = atob(f.data)
  return new Blob([Uint8Array.from(bin, (c) => c.charCodeAt(0))], { type: f.mime })
}

/**
 * The project's files, read from the machine they are on. Folders open on click; a file shows a preview:
 * images as pictures, Markdown rendered safely, text as text, PDFs in a new tab, anything else to download.
 * Nothing in a file runs here.
 */
export function FilesCard({ project }: { project: Project }) {
  const t = useTranslations('Files')
  const tr = useTranslations()
  const { projects } = useRepositories()
  const [open, setOpen] = useState(false)
  const [path, setPath] = useState('')
  const [file, setFile] = useState<string | null>(null)
  const list = useQuery({ queryKey: ['files', project.id, path], queryFn: async () => unwrap(await projects.files(project.id, path, false)), enabled: open, retry: false })
  const read = useQuery({ queryKey: ['file', project.id, file], queryFn: async () => unwrap(await projects.files(project.id, file!, true)), enabled: open && !!file, retry: false })
  const crumbs = path ? path.split('/') : []
  const go = (p: string) => {
    setPath(p)
    setFile(null)
  }
  return (
    <Card className="mt-6">
      <CardHeader title={<span className="flex items-center gap-2"><FolderOpen size={15} aria-hidden /> {t('title')}</span>} sub={t('sub')}
        action={<Button size="sm" onClick={() => setOpen(!open)} aria-expanded={open}>{open ? t('hide') : t('show')}</Button>} />
      {open && (
        <div className="grid gap-0 md:grid-cols-[minmax(14rem,1fr)_2fr]">
          <div className="border-line md:border-r">
            <nav aria-label={t('where')} className="flex flex-wrap items-center gap-1 border-b border-line px-4 py-2 text-[12.5px]">
              <button type="button" className="font-medium text-accent hover:underline" onClick={() => go('')}>{project.name}</button>
              {crumbs.map((c, i) => (
                <span key={i} className="flex items-center gap-1">
                  <ChevronRight size={12} aria-hidden className="text-muted" />
                  <button type="button" className="text-accent hover:underline" onClick={() => go(crumbs.slice(0, i + 1).join('/'))}>{c}</button>
                </span>
              ))}
            </nav>
            {list.isFetching && !list.data ? (
              <LoadingSkeleton variant="lines" className="p-4" label={t('loading')} />
            ) : list.error ? (
              <p role="alert" className="p-4 text-[13px] text-danger">{errorMessage(list.error, tr)}</p>
            ) : (
              <ul aria-label={t('list')} className="max-h-96 divide-y divide-line overflow-y-auto">
                {list.data?.listing?.entries.map((e) => {
                  const full = path ? `${path}/${e.name}` : e.name
                  return (
                    <li key={e.name}>
                      <button type="button" onClick={() => (e.dir ? go(full) : setFile(full))}
                        className={`flex w-full items-center gap-2 px-4 py-1.5 text-left text-[13px] hover:bg-surface-2 ${file === full ? 'bg-accent-soft/50' : ''}`}>
                        {e.dir ? <Folder size={14} aria-hidden className="shrink-0 text-muted" /> : <File size={14} aria-hidden className="shrink-0 text-muted" />}
                        <span className="min-w-0 flex-1 truncate">{e.name}</span>
                        {!e.dir && <span className="shrink-0 text-[11.5px] text-muted">{size(e.size)}</span>}
                      </button>
                    </li>
                  )
                })}
                {list.data?.listing && list.data.listing.entries.length === 0 && <li className="px-4 py-3 text-[13px] text-muted">{t('empty')}</li>}
              </ul>
            )}
          </div>
          <section aria-label={t('preview')} className="min-h-40 p-4">
            {!file ? (
              <p className="text-[13px] text-muted">{t('pick')}</p>
            ) : read.isFetching ? (
              <LoadingSkeleton variant="lines" label={t('loading')} />
            ) : read.error ? (
              <p role="alert" className="text-[13px] text-danger">{errorMessage(read.error, tr)}</p>
            ) : read.data?.file ? (
              <Preview file={read.data.file} />
            ) : null}
          </section>
        </div>
      )}
    </Card>
  )
}

function Preview({ file }: { file: FileContent }) {
  const t = useTranslations('Files')
  const name = file.path.split('/').pop() ?? file.path
  const download = () => {
    const url = URL.createObjectURL(blobOf(file))
    const a = document.createElement('a')
    a.href = url
    a.download = name
    a.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="min-w-0 flex-1 truncate text-[13.5px] font-semibold">{name}</h3>
        <span className="text-[12px] text-muted">{size(file.size)}</span>
        <Button size="sm" onClick={download}><Download size={13} /> {t('download')}</Button>
      </div>
      {file.mime.startsWith('image/') ? (
        // An image tag: an SVG can't run scripts here.
        <img src={`data:${file.mime};base64,${file.data}`} alt={name} className="max-h-[28rem] max-w-full rounded-lg border border-line bg-[repeating-conic-gradient(#8881_0_25%,transparent_0_50%)] bg-[length:16px_16px] object-contain" />
      ) : file.mime === 'text/markdown' ? (
        <div className="max-h-[28rem] overflow-auto rounded-lg border border-line p-3 text-[13px]"><Markdown text={textOf(file)} /></div>
      ) : file.mime === 'text/plain' ? (
        <pre className="max-h-[28rem] overflow-auto rounded-lg bg-surface-2 p-3 font-mono text-[12px] whitespace-pre-wrap">{textOf(file)}</pre>
      ) : file.mime === 'application/pdf' ? (
        <div><Button onClick={() => window.open(URL.createObjectURL(blobOf(file)), '_blank', 'noopener')}><ExternalLink size={13} /> {t('openPdf')}</Button></div>
      ) : (
        <p className="text-[13px] text-muted">{t('noPreview')}</p>
      )}
    </div>
  )
}
