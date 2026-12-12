import { useTranslations } from 'use-intl'
import { Card, CardHeader } from '@/ui/molecules'

const shortDate = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })
const day = (iso: string) => shortDate.format(new Date(`${iso}T00:00:00Z`))

type Counts = { tasks_pending: number; tasks_running: number; tasks_review: number; tasks_done: number }

/** Where the tasks are: one bar split by status, with a labelled count for each part (never colour alone). */
export function StatusChart({ counts }: { counts: Counts }) {
  const t = useTranslations('Dashboard')
  const parts = [
    { key: 'waiting', label: t('statusWaiting'), n: counts.tasks_pending, tone: 'bg-fg/30' },
    { key: 'running', label: t('statusRunning'), n: counts.tasks_running, tone: 'bg-accent' },
    { key: 'review', label: t('statusReview'), n: counts.tasks_review, tone: 'bg-warn' },
    { key: 'done', label: t('statusDone'), n: counts.tasks_done, tone: 'bg-ok' },
  ]
  const total = parts.reduce((sum, p) => sum + p.n, 0)
  return (
    <Card>
      <CardHeader title={t('byStatus')} />
      <div className="px-4 pt-3 pb-4">
        {total === 0 ? (
          <p className="py-2 text-[13px] text-muted">{t('noTasks')}</p>
        ) : (
          <>
            <div aria-hidden className="flex h-3 gap-[2px] overflow-hidden rounded-full">
              {parts.filter((p) => p.n > 0).map((p) => (
                <span key={p.key} className={`block h-full ${p.tone}`} style={{ flexGrow: p.n }} title={t('statusLine', { label: p.label, n: p.n })} />
              ))}
            </div>
            <ul aria-label={t('byStatus')} className="mt-3 grid grid-cols-2 gap-x-4 gap-y-1.5 text-[13px]">
              {parts.map((p) => (
                <li key={p.key} className="flex items-center gap-2">
                  <span aria-hidden className={`size-2.5 shrink-0 rounded-full ${p.tone}`} />
                  <span className="text-muted">{p.label}</span>
                  <span className="ml-auto font-medium tabular-nums">{p.n}</span>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
    </Card>
  )
}

/** One count per day as bars from a shared baseline, with a tooltip on hover and a table for screen readers. */
export function DayChart({ title, days, tone, line }: {
  title: string
  days: readonly { date: string; n: number }[]
  /** The bars' colour class. */
  tone: string
  /** What one day says, in the tooltip and the table. */
  line: (date: string, n: number) => string
}) {
  const t = useTranslations('Dashboard')
  const max = Math.max(0, ...days.map((d) => d.n))
  return (
    <Card>
      <CardHeader title={title} sub={max ? t('peak', { n: max }) : undefined} />
      <div className="px-4 pt-3 pb-3">
        {max === 0 ? (
          <p className="py-2 text-[13px] text-muted">{t('quiet')}</p>
        ) : (
          <>
            <ol aria-hidden className="flex h-24 items-end gap-[2px] border-b border-line">
              {days.map((d) => (
                <li key={d.date} className="group relative flex h-full flex-1 items-end">
                  <span className={`block w-full rounded-t-[3px] ${d.n ? tone : ''} opacity-80 transition-opacity group-hover:opacity-100`} style={{ height: d.n ? `${Math.max(4, (d.n / max) * 100)}%` : 0 }} />
                  <span className="pointer-events-none absolute bottom-full left-1/2 z-10 mb-1 hidden -translate-x-1/2 rounded-md border border-line bg-surface px-2 py-1 text-[12px] whitespace-nowrap shadow-sm group-hover:block">
                    {line(day(d.date), d.n)}
                  </span>
                </li>
              ))}
            </ol>
            <div aria-hidden className="mt-1.5 flex justify-between text-[11.5px] text-muted">
              <span>{days[0] && day(days[0].date)}</span>
              <span>{days.at(-1) && day(days.at(-1)!.date)}</span>
            </div>
          </>
        )}
        <table className="sr-only">
          <caption>{title}</caption>
          <tbody>
            {days.map((d) => (
              <tr key={d.date}><td>{line(day(d.date), d.n)}</td></tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  )
}
