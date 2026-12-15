import { useState } from 'react'
import { Check, Copy, Inbox, UserPlus, X } from 'lucide-react'
import { useTranslations } from 'use-intl'
import type { DemoRequest, NewDemoAccount } from '@/domain/models'
import { QueryState } from '@/features/shared/page'
import { Badge, Button } from '@/ui/atoms'
import { timeAgo } from '@/ui/format'
import { Card, Empty, LoadMore, NoResults, PageHeader, SearchInput } from '@/ui/molecules'
import { useSearchList } from '@/features/shared/use-paged'
import { Dialog, DialogFooter } from '@/ui/organisms'
import { useConfirm } from '@/ui/organisms/confirm'
import { useDemoRequestsViewModel } from './use-demo-requests'
import { PageGuide } from '@/features/shared/page-guide'

const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' })

/** Admins: what visitors wrote in the website's contact form; on a demo server, a demo account from one click. */
export function DemoRequestsScreen() {
  const t = useTranslations()
  const vm = useDemoRequestsViewModel()
  const list = useSearchList(vm.requests, (r) => [r.name, r.email, r.organization, r.reason_label], 20)
  const confirm = useConfirm()
  const [made, setMade] = useState<NewDemoAccount | null>(null)

  if (!vm.admin)
    return (
      <>
        <PageHeader guide={<PageGuide page="demoRequests" />} title={t('DemoRequests.title')} />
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
    if (!yes) return
    const account = await vm.makeAccount.execute(r.id)
    if (account) setMade(account)
  }
  const decline = async (r: DemoRequest) => {
    const yes = await confirm({ title: t('DemoRequests.declineTitle', { name: r.name }), body: t('DemoRequests.declineBody'), confirm: t('DemoRequests.decline'), cancel: t('Common.cancel'), danger: true })
    if (yes) await vm.decline.execute(r.id)
  }
  const waiting = vm.requests.filter((r) => r.status === 'new').length

  return (
    <>
      <PageHeader guide={<PageGuide page="demoRequests" />} title={t('DemoRequests.title')} sub={vm.demoDays ? t('DemoRequests.sub', { days: vm.demoDays }) : t('DemoRequests.subPlain')} />
      <QueryState loading={vm.loading} error={vm.error} onRetry={vm.retry}>
        <Card>
          {vm.requests.length === 0 ? (
            <Empty icon={<Inbox />} title={t('DemoRequests.emptyTitle')}>{t('DemoRequests.emptyBody')}</Empty>
          ) : (
            <>
              <div className="flex flex-wrap items-center gap-3 border-b border-line px-4 py-2.5">
                <p className="min-w-0 flex-1 text-[12.5px] text-muted">{t('DemoRequests.waiting', { n: waiting })}</p>
                {vm.requests.length > 5 && <SearchInput className="w-full sm:w-64" label={t('DemoRequests.search')} placeholder={t('DemoRequests.searchPlaceholder')} value={list.query} onChange={list.setQuery} />}
              </div>
              {list.found.length === 0 && <NoResults className="m-4" query={list.query} onClear={() => list.setQuery('')} />}
              <ul className="divide-y divide-line">
                {list.page.items.map((r) => (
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
              <LoadMore className="border-t border-line" shown={list.page.shown} total={list.page.total} more={list.page.more} onMore={list.page.showMore} />
            </>
          )}
        </Card>
      </QueryState>
      {made && <MadeDialog account={made} onClose={() => setMade(null)} />}
    </>
  )
}

/** The account is made: says whether the visitor was emailed, and shows the sign-in details once, with a ready message to copy if they need it. */
function MadeDialog({ account, onClose }: { account: NewDemoAccount; onClose: () => void }) {
  const t = useTranslations('DemoRequests')
  const common = useTranslations('Common')
  const [copied, setCopied] = useState(false)
  const date = account.request.account_ends ? day(account.request.account_ends) : ''
  const message = t('message', { name: account.request.name, url: account.sign_in, email: account.email, password: account.password, date })
  const rows: [string, string][] = [
    [t('address'), account.sign_in],
    [t('email'), account.email],
    [t('password'), account.password],
  ]
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={t(account.emailed ? 'madeTitle' : 'madeTitleNoEmail', { name: account.request.name })} description={t(account.emailed ? 'madeBody' : 'madeBodyNoEmail', { email: account.email })} closeLabel={common('close')}>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 rounded-lg border border-line bg-surface-2 p-3 text-[13px]">
        {rows.map(([k, v]) => (
          <div key={k} className="contents">
            <dt className="text-muted">{k}</dt>
            <dd className="min-w-0 font-mono break-all">{v}</dd>
          </div>
        ))}
      </dl>
      {date && <p className="mt-2 text-[12px] text-muted">{t('closes', { date })}</p>}
      <DialogFooter>
        <Button
          onClick={async () => {
            await navigator.clipboard?.writeText(message)
            setCopied(true)
            setTimeout(() => setCopied(false), 1500)
          }}
        >
          {copied ? <Check size={14} /> : <Copy size={14} />} {copied ? t('copied') : t('copy')}
        </Button>
        <Button variant="primary" onClick={onClose}>{t('done')}</Button>
      </DialogFooter>
    </Dialog>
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
