import { Bell, BellRing } from 'lucide-react'
import { NavLink } from 'react-router-dom'
import { useTranslations } from 'use-intl'
import { routes } from '@/lib/routes'
import { cn } from '@/lib/utils'
import { useNotifications } from '../use-notifications'

/** The bell: the unread count, and the way to the Notifications page. */
export function NotificationBell({ className }: { className?: string }) {
  const t = useTranslations('Notifications')
  const { unread } = useNotifications()
  const label = unread ? t('bellUnread', { n: unread }) : t('bell')

  return (
    <NavLink
      to={routes.notifications}
      aria-label={label}
      title={label}
      className={({ isActive }) =>
        cn('relative grid h-8 w-8 shrink-0 place-items-center rounded-lg text-muted hover:bg-surface-2 hover:text-fg', isActive && 'bg-surface-2 text-fg', className)
      }
    >
      <span className="relative">
      {unread ? <BellRing size={17} className="text-fg" /> : <Bell size={17} />}
      {unread > 0 && (
        <span aria-hidden className="absolute -top-2 -right-2 grid h-4 min-w-4 place-items-center rounded-full bg-danger px-1 text-[10px] leading-none font-semibold text-white tabular-nums">
          {unread > 99 ? '99+' : unread}
        </span>
      )}
      </span>
    </NavLink>
  )
}
