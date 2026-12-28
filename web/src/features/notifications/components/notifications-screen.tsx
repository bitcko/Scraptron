import { useState } from 'react'
import { Bell, BellRing, Check, CheckCheck, PartyPopper } from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import { useLocale, useTranslations } from 'use-intl'
import type { Notification } from '@/domain/models'
import { cn } from '@/lib/utils'
import { Button } from '@/ui/atoms'
import { Card, Empty, PageHeader } from '@/ui/molecules'
import { DevicesCard } from './devices-card'
import { KIND_ICON } from './kind-icon'
import { timeAgo, useDesktopAlerts, useNotificationPages, useNotifications } from '../use-notifications'
import { PageGuide } from '@/features/shared/page-guide'

/** Every notification, newest first: open one (it goes where it points and counts as read), mark them read, see older ones. */
export function NotificationsScreen() {
  const t = useTranslations('Notifications')
  const navigate = useNavigate()
  const [onlyUnread, setOnlyUnread] = useState(false)
  const { unread, markRead } = useNotifications()
  const page = useNotificationPages(onlyUnread)
  const { permission, enable } = useDesktopAlerts()

  const open = (n: Notification) => {
    if (!n.read_at) void markRead({ ids: [n.id] })
    if (n.link) navigate(n.link)
  }

  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader guide={<PageGuide page="notifications" />}
        title={t('title')}
        sub={t('sub')}
        actions={
          unread > 0 && (
            <Button size="sm" onClick={() => void markRead({ all: true })}>
              <CheckCheck size={14} /> {t('markAll')}
            </Button>
          )
        }
      />

      {permission === 'default' && (
        <Card className="mb-4 flex flex-wrap items-center gap-3 bg-accent-soft/40 px-4 py-3 text-[13px]">
          <BellRing size={16} className="shrink-0 text-accent" />
          <span className="min-w-0 flex-1">{t('desktopHint')}</span>
          <Button size="sm" variant="primary" onClick={() => void enable()}>
            {t('desktopOn')}
          </Button>
        </Card>
      )}

      <div role="group" aria-label={t('filter')} className="mb-3 flex gap-1.5">
        <Button size="sm" variant={onlyUnread ? 'ghost' : 'primary'} aria-pressed={!onlyUnread} onClick={() => setOnlyUnread(false)}>
          {t('filterAll')}
        </Button>
        <Button size="sm" variant={onlyUnread ? 'primary' : 'ghost'} aria-pressed={onlyUnread} onClick={() => setOnlyUnread(true)}>
          {t('filterUnread', { n: unread })}
        </Button>
      </div>

      <Card className="overflow-hidden">
        {page.loading ? (
          <p className="px-4 py-10 text-center text-[13px] text-muted">{t('loading')}</p>
        ) : page.items.length === 0 ? (
          onlyUnread ? (
            <Empty icon={<PartyPopper size={24} />} title={t('caughtUp')}>{t('caughtUpHint')}</Empty>
          ) : (
            <Empty icon={<Bell size={24} />} title={t('empty')}>{t('emptyHint')}</Empty>
          )
        ) : (
          <ul aria-label={t('title')} className="divide-y divide-line">
            {page.items.map((n) => (
              <Row key={n.id} n={n} onOpen={() => open(n)} onRead={() => void markRead({ ids: [n.id] })} />
            ))}
          </ul>
        )}
      </Card>

      {page.more && (
        <div className="mt-4 flex justify-center">
          <Button size="sm" loading={page.loadingMore} onClick={page.loadMore}>
            {t('older')}
          </Button>
        </div>
      )}

      <div className="mt-6"><DevicesCard /></div>
    </div>
  )
}

function Row({ n, onOpen, onRead }: { n: Notification; onOpen: () => void; onRead: () => void }) {
  const t = useTranslations('Notifications')
  const locale = useLocale()
  const k = KIND_ICON[n.kind]
  const unread = !n.read_at
  return (
    <li className={cn('flex items-start gap-1 pr-2', unread && 'bg-accent-soft/25')}>
      <button type="button" onClick={onOpen} className="flex min-w-0 flex-1 cursor-pointer items-start gap-3 px-4 py-3 text-left hover:bg-surface-2">
        <k.icon size={17} className={cn('mt-0.5 shrink-0', k.tone)} />
        <span className="min-w-0 flex-1">
          <span className={cn('block text-[13.5px]', unread ? 'font-semibold' : 'text-fg')}>{n.title}</span>
          {n.body && <span className="mt-0.5 line-clamp-3 block text-[13px] whitespace-pre-line text-muted">{n.body}</span>}
          <time dateTime={n.created_at} title={new Date(n.created_at).toLocaleString(locale)} className="mt-1 block text-[12px] text-muted">
            {timeAgo(n.created_at, locale)}
          </time>
        </span>
        {unread && <span aria-label={t('unread')} className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-accent" />}
      </button>
      {unread && (
        <Button size="icon" variant="ghost" className="mt-2.5" aria-label={t('markReadOne', { title: n.title })} title={t('markRead')} onClick={onRead}>
          <Check size={15} />
        </Button>
      )}
    </li>
  )
}
