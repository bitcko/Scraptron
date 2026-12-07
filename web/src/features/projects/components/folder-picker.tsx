import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { ArrowUp, Check, ChevronRight, File, Folder, FolderGit2, Home, RefreshCw } from 'lucide-react'
import { useTranslations } from 'use-intl'
import { useRepositories } from '@/composition/repositories'
import type { Worker } from '@/domain/models'
import { isOwnWorker } from '@/domain/services'
import { unwrap } from '@/domain/result'
import { cn } from '@/lib/utils'
import { Button, Input, Spinner } from '@/ui/atoms'
import { Combobox } from '@/ui/molecules'
import { errorMessage } from '@/ui/error-message'

/**
 * Browse the folders of one of your own workers and pick one (the repository agents will work in).
 * Folders open on click; git repositories are marked and can be picked straight from the list.
 */
export function FolderPicker({ workers, workerId, start, onPick, onClose, git = true }: {
  workers: readonly Worker[]
  /** Picking a repository (marks folders that aren't one); false for a project without git. */
  git?: boolean
  /** The worker to start on (the project's preferred one), if it is yours. */
  workerId?: string
  /** The folder to start in (what's typed already), else home. */
  start?: string
  onPick: (path: string, workerId: string) => void
  onClose: () => void
}) {
  const t = useTranslations()
  const { workers: repo } = useRepositories()
  const mine = workers.filter((w) => isOwnWorker(w) && w.online)
  const first = mine.find((w) => w.id === workerId) ?? mine.find((w) => w.is_local) ?? mine[0]
  const [wid, setWid] = useState(first?.id ?? '')
  const [path, setPath] = useState(start?.startsWith('~') || start?.startsWith('/') ? start : '~')
  const [typed, setTyped] = useState(path)
  const [hidden, setHidden] = useState(false)
  if (!wid && first) setWid(first.id)
  const q = useQuery({
    queryKey: ['folders', wid, path, hidden],
    queryFn: async () => unwrap(await repo.browse(wid, path, hidden)),
    enabled: !!wid,
    retry: false,
  })
  const l = q.data
  // Show where we really are (a typed path may resolve elsewhere).
  const [at, setAt] = useState<string | undefined>()
  if (l?.path && l.path !== at) {
    setAt(l.path)
    setTyped(l.path)
  }
  const open = (p: string) => setPath(p)
  const join = (name: string) => (l?.path === '/' ? `/${name}` : `${l?.path}/${name}`)

  if (!mine.length) {
    return (
      <div className="rounded-xl border border-line bg-surface-2 p-3 text-[13px]">
        <p className="text-muted">{t('Folders.noWorker')}</p>
        <Button size="sm" className="mt-2" onClick={onClose}>{t('Common.close')}</Button>
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-2 rounded-xl border border-line bg-surface-2 p-2.5" role="region" aria-label={t('Folders.title')}>
      <div className="flex flex-wrap items-center gap-2">
        {mine.length > 1 && (
          <Combobox aria-label={t('Folders.worker')} size="sm" className="w-44" value={wid} onChange={(v) => { setWid(v); setPath('~') }} options={mine.map((w) => ({ value: w.id, label: w.name }))} />
        )}
        <Button size="sm" variant="ghost" className="h-8 px-2" aria-label={t('Folders.home')} title={t('Folders.home')} onClick={() => open('~')}><Home size={14} /></Button>
        <Button size="sm" variant="ghost" className="h-8 px-2" aria-label={t('Folders.up')} title={t('Folders.up')} disabled={!l?.parent} onClick={() => l?.parent && open(l.parent)}><ArrowUp size={14} /></Button>
        {/* Not a <form>: the picker sits inside the project form. */}
        <div className="flex min-w-0 flex-1 gap-1.5">
          <Input
            aria-label={t('Folders.path')}
            className="h-8 min-w-0 flex-1 font-mono text-[12.5px]"
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault()
                if (typed.trim()) open(typed.trim())
              }
            }}
          />
          <Button size="sm" className="h-8" onClick={() => typed.trim() && open(typed.trim())}>{t('Folders.go')}</Button>
        </div>
        <Button size="sm" variant="ghost" className="h-8 px-2" aria-label={t('Folders.refresh')} title={t('Folders.refresh')} onClick={() => q.refetch()}><RefreshCw size={14} /></Button>
      </div>

      <div className="h-64 overflow-y-auto rounded-lg border border-line bg-surface">
        {q.isFetching && !l ? (
          <div className="grid h-full place-items-center"><Spinner label={t('Common.loading')} /></div>
        ) : q.error ? (
          <p role="alert" className="p-3 text-[13px] text-danger">{errorMessage(q.error, t)}</p>
        ) : l?.error ? (
          <p role="alert" className="p-3 text-[13px] text-danger">{l.error}</p>
        ) : !l?.entries.length ? (
          <p className="p-3 text-[13px] text-muted">{t('Folders.empty')}</p>
        ) : (
          <ul aria-label={t('Folders.list')}>
            {l.entries.map((e) => (
              <li key={e.name} className="group flex items-center gap-1 border-b border-line/60 last:border-0">
                {e.dir ? (
                  <button
                    type="button"
                    onClick={() => open(join(e.name))}
                    className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 px-2.5 py-1.5 text-left text-[13px] hover:bg-surface-2"
                  >
                    {e.git ? <FolderGit2 size={15} className="shrink-0 text-accent" /> : <Folder size={15} className="shrink-0 text-muted" />}
                    <span className="min-w-0 flex-1 truncate">{e.name}</span>
                    {e.git && <span className="rounded bg-accent-soft px-1.5 text-[11px] font-medium text-accent">{t('Folders.repo')}</span>}
                    <ChevronRight size={14} className="shrink-0 text-muted" />
                  </button>
                ) : (
                  <span className="flex min-w-0 flex-1 items-center gap-2 px-2.5 py-1.5 text-[13px] text-muted">
                    <File size={14} className="shrink-0" />
                    <span className="truncate">{e.name}</span>
                  </span>
                )}
                {e.git && (
                  <Button size="sm" variant="primary" className="mr-1.5 h-7 shrink-0 px-2 text-[12px]" aria-label={t('Folders.chooseNamed', { name: e.name })} onClick={() => onPick(join(e.name), wid)}>
                    {t('Folders.choose')}
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
      {l?.truncated && <p className="text-[12px] text-muted">{t('Folders.truncated')}</p>}

      <div className="flex flex-wrap items-center gap-2">
        <label className="flex cursor-pointer items-center gap-1.5 text-[12.5px] text-muted">
          <input type="checkbox" className="h-3.5 w-3.5" checked={hidden} onChange={(e) => setHidden(e.target.checked)} /> {t('Folders.hidden')}
        </label>
        <span className={cn('ml-auto truncate text-[12px]', l?.git ? 'text-ok' : 'text-muted')}>{l && !l.error && git ? (l.git ? t('Folders.thisIsRepo') : t('Folders.notRepo')) : ''}</span>
        <Button size="sm" onClick={onClose}>{t('Common.cancel')}</Button>
        <Button size="sm" variant="primary" disabled={!l || !!l.error} onClick={() => l && onPick(l.path, wid)}>
          <Check size={13} /> {t('Folders.useThis')}
        </Button>
      </div>
    </div>
  )
}
