import { Inbox, UserPlus, X } from 'lucide-react'
import { useTranslations } from 'use-intl'
import type { DemoRequest } from '@/domain/models'
import { QueryState } from '@/features/shared/page'
import { Badge, Button } from '@/ui/atoms'
import { timeAgo } from '@/ui/format'
import { Card, Empty, PageHeader } from '@/ui/molecules'
import { useConfirm } from '@/ui/organisms/confirm'
import { useDemoRequestsViewModel } from './use-demo-requests'

const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' })

/** Admins: what visitors wrote in the website's contact form; on a demo server, a demo account from one click. */
export function DemoRequestsScreen() {
  const t = useTranslations()
  const vm = useDemoRequestsViewModel()
  const confirm = useConfirm()

  if (!vm.admin)
    return (
      <>
        <PageHeader title={t('DemoRequests.title')} />
        <Card className="p-6 text-muted">{t('DemoRequests.adminsOnly')}</Card>
      </>
    )

  const make = async (r: DemoRequest) => {
    const yes = await confirm({
      title: t('DemoRequests.makeTitle', { name: r.name }),
      body: t('DemoRequests.makeBody', { email: r.email, days: vm.demoDays ?? 0 }),
      confirm: t('DemoRequests.make'),
      cancel: t('Common.cancel'),
    })
    if (yes) await vm.makeAccount.execute(r.id)
  }
  const decline = async (r: DemoRequest) => {
    const yes = await confirm({ title: t('DemoRequests.declineTitle', { name: r.name }), body: t('DemoRequests.declineBody'), confirm: t('DemoRequests.decline'), cancel: t('Common.cancel'), danger: true })
    if (yes) await vm.decline.execute(r.id)
  }
  const waiting = vm.requests.filter((r) => r.status === 'new').length

  return (
    <>
      <PageHeader title={t('DemoRequests.title')} sub={vm.demoDays ? t('DemoRequests.sub', { days: vm.demoDays }) : t('DemoRequests.subPlain')} />
      <QueryState loading={vm.loading} error={vm.error} onRetry={vm.retry}>
        <Card>
          {vm.requests.length === 0 ? (
            <Empty icon={<Inbox />} title={t('DemoRequests.emptyTitle')}>{t('DemoRequests.emptyBody')}</Empty>
          ) : (
            <>
              <p className="border-b border-line px-4 py-2.5 text-[12.5px] text-muted">{t('DemoRequests.waiting', { n: waiting })}</p>
              <ul className="divide-y divide-line">
                {vm.requests.map((r) => (
                  <li key={r.id} className="flex flex-col gap-2 px-4 py-3.5" aria-label={t('DemoRequests.rowLabel', { name: r.name })}>
                    <div className="flex flex-wrap items-start gap-3">
                      <div className="min-w-0 flex-1">
                        <p className="flex flex-wrap items-center gap-2 font-medium">
                          {r.name}
                          <Badge tone={r.reason === 'demo' ? 'violet' : 'slate'}>{r.reason_label}</Badge>
                          <Status r={r} />
                        </p>
                        <p className="text-[12px] text-muted">
                          <a href={`mailto:${r.email}`} className="text-accent hover:underline">{r.email}</a>
                          {r.organization && <> · {r.organization}</>} · {timeAgo(r.created_at)}
                        </p>
                      </div>
                      {r.status === 'new' && (
                        <div className="flex shrink-0 gap-2">
                          {vm.demoDays !== null && (
                            <Button size="sm" variant="primary" loading={vm.makeAccount.isRunning} onClick={() => make(r)}>
                              <UserPlus size={14} /> {t('DemoRequests.make')}
                            </Button>
                          )}
                          <Button size="sm" variant="ghost" onClick={() => decline(r)}>
                            <X size={14} /> {t('DemoRequests.decline')}
                          </Button>
                        </div>
                      )}
                    </div>
                    <p className="text-[13px] whitespace-pre-wrap">{r.message}</p>
                    {r.status !== 'new' && r.handled_at && (
                      <p className="text-[12px] text-muted">{t('DemoRequests.handled', { who: r.handled_by ?? t('DemoRequests.someone'), when: timeAgo(r.handled_at) })}</p>
                    )}
                  </li>
                ))}
              </ul>
            </>
          )}
        </Card>
      </QueryState>
    </>
  )
}

function Status({ r }: { r: DemoRequest }) {
  const t = useTranslations('DemoRequests')
  if (r.status === 'declined') return <Badge tone="slate">{t('status.declined')}</Badge>
  if (r.status === 'approved')
    return r.account_open && r.account_ends ? (
      <Badge tone="green">{t('status.open', { date: day(r.account_ends) })}</Badge>
    ) : (
      <Badge tone="slate">{t('status.ended')}</Badge>
    )
  return <Badge tone="amber">{t('status.new')}</Badge>
}
