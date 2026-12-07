import { useQuery } from '@tanstack/react-query'
import { Archive } from 'lucide-react'
import { useState } from 'react'
import { useTranslations } from 'use-intl'
import { useRepositories } from '@/composition/repositories'
import { unwrap } from '@/domain/result'
import { useAction } from '@/features/shared/use-action'
import { timeAgo } from '@/ui/format'
import { Button, Input, Switch } from '@/ui/atoms'
import { Card, CardHeader, Field } from '@/ui/molecules'

const kb = (n: number) => (n < 1_048_576 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1_048_576).toFixed(1)} MB`)

/**
 * Backups, for admins: a daily backup into a folder you choose (another disk, or a synced folder), keeping
 * the newest few, and a backup now. Restoring is done with `scraptron restore`, with the server stopped.
 */
export function BackupsCard() {
  const t = useTranslations('Backups')
  const { people } = useRepositories()
  const q = useQuery({ queryKey: ['backups'], queryFn: async () => unwrap(await people.backups()) })
  const [folder, setFolder] = useState('')
  const [keep, setKeep] = useState(7)
  // Show the saved setting whenever it changes.
  const saved = q.data ? `${q.data.setting.folder}\n${q.data.setting.keep}` : null
  const [shown, setShown] = useState<string | null>(null)
  if (q.data && saved !== shown) {
    setShown(saved)
    setFolder(q.data.setting.folder)
    setKeep(q.data.setting.keep)
  }
  const save = useAction(async (enabled: boolean) => unwrap(await people.setBackups({ enabled, folder: folder.trim(), keep })), () => t('saved'))
  const now = useAction(async () => unwrap(await people.backupNow()), (r) => r.message)
  const s = q.data?.setting
  return (
    <Card className="mb-4">
      <CardHeader title={<span className="flex items-center gap-2"><Archive size={16} aria-hidden /> {t('title')}</span>} sub={t('sub')}
        action={s && <Switch label={t('daily')} checked={s.enabled} onChange={(on) => void save.execute(on)} />} />
      {s && (
        <div className="flex flex-col gap-3 p-4">
          <div className="grid gap-3 sm:grid-cols-[1fr_8rem]">
            <Field label={t('folder')} hint={t('folderHint')}>
              <Input value={folder} placeholder="~/Backups/scraptron" onChange={(e) => setFolder(e.target.value)} />
            </Field>
            <Field label={t('keep')}>
              <Input type="number" min={1} max={365} value={keep} onChange={(e) => setKeep(Number(e.target.value))} />
            </Field>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button onClick={() => void save.execute(s.enabled)} loading={save.isRunning}>{t('save')}</Button>
            <Button variant="primary" onClick={() => void now.execute()} loading={now.isRunning} disabled={!s.folder}>{t('now')}</Button>
            <span className="text-[12px] text-muted">{s.last_at ? t('last', { when: timeAgo(s.last_at) }) : t('never')}</span>
          </div>
          {s.last_error && <p role="alert" className="text-[13px] text-danger">{t('failed', { why: s.last_error })}</p>}
          {q.data!.files.length > 0 && (
            <ul aria-label={t('files')} className="divide-y divide-line rounded-lg border border-line text-[13px]">
              {q.data!.files.map((f) => (
                <li key={f.name} className="flex items-center gap-2 px-3 py-1.5"><span className="min-w-0 flex-1 truncate font-mono text-[12px]">{f.name}</span><span className="text-muted">{kb(f.bytes)}</span></li>
              ))}
            </ul>
          )}
          <p className="text-[12px] text-muted">{t('restoreNote')}</p>
        </div>
      )}
    </Card>
  )
}
