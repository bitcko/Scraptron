import { FlaskConical } from 'lucide-react'
import { useTranslations } from 'use-intl'
import type { ShareUse, UsageRow } from '@/domain/models'
import { QueryState } from '@/features/shared/page'
import { Badge } from '@/ui/atoms'
import { Card, CardHeader, PageHeader } from '@/ui/molecules'
import { useUsageViewModel } from '../use-usage-view-model'
import { PageGuide } from '@/features/shared/page-guide'

const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' })
const money = (n: number) => usd.format(n)
const hrs = (n: number) => (Math.round(n * 10) / 10).toString()
const shortDate = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })
const day = (iso: string) => shortDate.format(new Date(`${iso}T00:00:00Z`))

/**
 * What your agents used: turns and hours of agent time over the last 30 days (the cost Claude Code reports
 * is shown for information), by project, agent and machine; and this month's use of shared machines
 * against their caps, yours on others' machines and others' on yours.
 */
export function UsageScreen() {
  const t = useTranslations('Usage')
  const vm = useUsageViewModel()
  const r = vm.report
  return (
    <>
      <PageHeader guide={<PageGuide page="usage" />} title={t('title')} sub={t('sub')} actions={vm.demo ? <Badge tone="amber"><FlaskConical size={13} /> {t('demo')}</Badge> : undefined} />
      {vm.demo && <p className="mb-5 rounded-xl border border-line bg-surface-2 px-4 py-2.5 text-[13px] text-muted">{t('demoNote')}</p>}
      <QueryState skeleton="dashboard" loading={vm.loading} error={vm.error} onRetry={vm.retry}>
        {r && (
          <>
            <section aria-label={t('totals')} className="mb-6">
              <p className="text-[19px] leading-snug font-medium tracking-[-0.01em]">
                {t.rich('headline', { turns: r.turns, hours: hrs(r.hours), b: (c) => <strong className="font-semibold tabular-nums">{c}</strong> })}
              </p>
              <p className="mt-1 text-[13px] text-muted">
                <span className="font-medium text-fg">{t('cost')}: <span className="tabular-nums">{money(r.cost)}</span></span>. {t('costSub')}
              </p>
            </section>
            {(r.my_shares.length > 0 || r.on_my_machines.length > 0) && (
              <div className="mb-6 grid gap-4 lg:grid-cols-2">
                {r.my_shares.length > 0 && <Shares title={t('myShares')} rows={r.my_shares} who={t('ownerColumn')} />}
                {r.on_my_machines.length > 0 && <Shares title={t('onMyMachines')} rows={r.on_my_machines} who={t('personColumn')} />}
              </div>
            )}
            <Card className="mb-6">
              <CardHeader title={t('daily')} />
              <DailyBars days={r.days} max={vm.maxDay} />
            </Card>
            <div className="grid gap-4 lg:grid-cols-3">
              <Breakdown title={t('byProject')} rows={r.by_project} total={r.turns} />
              <Breakdown title={t('byAgent')} rows={r.by_agent} total={r.turns} />
              <Breakdown title={t('byWorker')} rows={r.by_worker} total={r.turns} badges />
            </div>
          </>
        )}
      </QueryState>
    </>
  )
}

/** This month's use of shares against their caps. */
function Shares({ title, rows, who }: { title: string; rows: readonly ShareUse[]; who: string }) {
  const t = useTranslations('Usage')
  const of = (used: number, cap: number | null, unit: 'turns' | 'hours') => (cap == null ? t(`${unit}NoCap`, { n: unit === 'hours' ? hrs(used) : used }) : t(`${unit}OfCap`, { n: unit === 'hours' ? hrs(used) : used, cap }))
  const pct = (used: number, cap: number | null) => (cap ? Math.min(100, Math.round((used / cap) * 100)) : 0)
  return (
    <Card>
      <CardHeader title={title} sub={t('thisMonth')} />
      <table className="w-full text-[13px]">
        <thead className="text-left text-[12px] text-muted">
          <tr><th scope="col" className="px-4 py-2 font-medium">{t('machine')}</th><th scope="col" className="px-2 py-2 font-medium">{who}</th><th scope="col" className="px-2 py-2 font-medium">{t('turns')}</th><th scope="col" className="px-4 py-2 font-medium">{t('hours')}</th></tr>
        </thead>
        <tbody className="divide-y divide-line">
          {rows.map((x) => {
            const full = (x.cap_turns != null && x.turns >= x.cap_turns) || (x.cap_hours != null && x.hours >= x.cap_hours)
            return (
              <tr key={`${x.worker}-${x.person}`}>
                <td className="px-4 py-2 font-medium">{x.worker}{full && <Badge tone="red" className="ml-2">{t('capReached')}</Badge>}</td>
                <td className="px-2 py-2">{x.person}</td>
                {(['turns', 'hours'] as const).map((u) => {
                  const used = u === 'turns' ? x.turns : x.hours
                  const cap = u === 'turns' ? x.cap_turns : x.cap_hours
                  return (
                    <td key={u} className="px-2 py-2 tabular-nums">
                      {of(used, cap, u)}
                      {cap != null && <div className="mt-1 h-1 w-24 rounded-full bg-surface-2"><div className={`h-full rounded-full ${pct(used, cap) >= 100 ? 'bg-danger' : 'bg-accent/70'}`} style={{ width: `${pct(used, cap)}%` }} /></div>}
                    </td>
                  )
                })}
              </tr>
            )
          })}
        </tbody>
      </table>
    </Card>
  )
}

/** Turns per day: bars from a shared baseline, a tooltip on hover, and a table for screen readers. */
function DailyBars({ days, max }: { days: readonly { date: string; turns: number; hours: number; cost: number }[]; max: number }) {
  const t = useTranslations('Usage')
  return (
    <div className="px-4 pt-3 pb-3">
      <p aria-hidden className="mb-1 text-[11.5px] text-muted tabular-nums">{t('scale', { n: max })}</p>
      <ol aria-hidden className="relative flex h-40 items-end gap-[3px] border-t border-dashed border-b border-t-line border-b-line">
        {days.map((d, i) => (
          <li key={d.date} className="group relative flex h-full flex-1 items-end">
            <span className={`block w-full rounded-t-[2px] transition-colors group-hover:bg-accent ${i === days.length - 1 ? 'bg-accent' : 'bg-fg/25'}`} style={{ height: `${max ? Math.max(2, (d.turns / max) * 100) : 0}%` }} />
            <span className="pointer-events-none absolute bottom-full left-1/2 z-10 mb-1 hidden -translate-x-1/2 rounded-md border border-line bg-surface px-2 py-1 text-[12px] whitespace-nowrap shadow-sm group-hover:block">
              {t('dayUse', { date: day(d.date), turns: d.turns, hours: hrs(d.hours) })}
            </span>
          </li>
        ))}
      </ol>
      <div aria-hidden className="mt-1.5 flex justify-between text-[11.5px] text-muted">
        <span>{days[0] && day(days[0].date)}</span>
        <span>{days.at(-1) && day(days.at(-1)!.date)}</span>
      </div>
      <table className="sr-only">
        <caption>{t('daily')}</caption>
        <tbody>
          {days.map((d) => (
            <tr key={d.date}><th scope="row">{day(d.date)}</th><td>{t('dayUse', { date: day(d.date), turns: d.turns, hours: hrs(d.hours) })}</td></tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

/** Rows sorted by use, each with its part of the total as a thin bar. */
function Breakdown({ title, rows, total, badges }: { title: string; rows: readonly UsageRow[]; total: number; badges?: boolean }) {
  const t = useTranslations('Usage')
  return (
    <Card>
      <CardHeader title={title} />
      {rows.length === 0 ? (
        <p className="px-4 py-3 text-[13px] text-muted">{t('nothing')}</p>
      ) : (
        <ul aria-label={title} className="divide-y divide-line text-[13px]">
          {rows.map((row) => {
            const pct = total ? Math.round((row.turns / total) * 100) : 0
            return (
              <li key={row.name} className="px-4 py-2.5">
                <div className="flex items-center gap-2">
                  <span className="min-w-0 flex-1 truncate font-medium">{row.name}</span>
                  {badges && <Badge tone={row.shared ? 'violet' : 'slate'}>{row.shared ? t('sharedBadge') : t('mineBadge')}</Badge>}
                  <span className="tabular-nums">{t('rowUse', { turns: row.turns, hours: hrs(row.hours) })}</span>
                </div>
                <div className="mt-1.5 h-1.5 rounded-full bg-surface-2" title={t('share', { pct })}>
                  <div className="h-full rounded-full bg-accent/70" style={{ width: `${pct}%` }} />
                </div>
                {row.cost > 0 && <p className="mt-1 text-[11.5px] text-muted">{t('reported', { cost: money(row.cost) })}</p>}
              </li>
            )
          })}
        </ul>
      )}
    </Card>
  )
}
