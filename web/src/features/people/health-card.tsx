import { useQuery } from '@tanstack/react-query'
import { Activity, Check, X } from 'lucide-react'
import { useTranslations } from 'use-intl'
import { useRepositories } from '@/composition/repositories'
import { unwrap } from '@/domain/result'
import { useAction } from '@/features/shared/use-action'
import { timeAgo } from '@/ui/format'
import { Badge, Button } from '@/ui/atoms'
import { Card, CardHeader } from '@/ui/molecules'

/** Admins: is the server well? The database, its workers, and what failed lately (method, path, message). */
export function HealthCard() {
  const t = useTranslations('Health')
  const { people } = useRepositories()
  const q = useQuery({ queryKey: ['health'], queryFn: async () => unwrap(await people.health()), refetchInterval: 30_000 })
  const clear = useAction(async () => unwrap(await people.clearErrors()), () => t('cleared'))
  const h = q.data
  const online = h?.workers.filter((w) => w.online).length ?? 0
  return (
    <Card className="mb-4">
      <CardHeader
        title={<span className="flex items-center gap-2"><Activity size={16} aria-hidden /> {t('title')}</span>}
        sub={h ? t('sub', { version: h.version }) : undefined}
        action={h && h.errors.length > 0 && <Button size="sm" onClick={() => void clear.execute()} loading={clear.isRunning}>{t('clear')}</Button>}
      />
      {h && (
        <div className="flex flex-col gap-3 p-4">
          <ul className="flex flex-wrap gap-2 text-[13px]" aria-label={t('title')}>
            <li><Badge tone={h.database ? 'green' : 'red'}>{h.database ? <Check size={12} /> : <X size={12} />} {t('database')}</Badge></li>
            <li><Badge tone={online ? 'green' : 'slate'}>{t('workers', { online, all: h.workers.length })}</Badge></li>
            <li><Badge tone={h.errors_today ? 'amber' : 'green'}>{t('errorsToday', { n: h.errors_today })}</Badge></li>
          </ul>
          {h.errors.length === 0 ? (
            <p className="text-[13px] text-muted">{t('noErrors')}</p>
          ) : (
            <ul className="divide-y divide-line rounded-lg border border-line" aria-label={t('errors')}>
              {h.errors.map((e) => (
                <li key={e.id} className="flex flex-col gap-0.5 px-3 py-2 text-[12.5px]">
                  <span className="flex flex-wrap items-center gap-2">
                    <code className="font-mono">{e.method} {e.path}</code>
                    <Badge tone="red">{e.status}</Badge>
                    <span className="ml-auto text-muted">{timeAgo(e.at)}</span>
                  </span>
                  <span className="break-words text-muted">{e.message}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </Card>
  )
}
