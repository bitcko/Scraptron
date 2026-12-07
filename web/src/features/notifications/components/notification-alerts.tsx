import { createElement } from 'react'
import { toast } from 'sonner'
import { useLocation, useNavigate } from 'react-router-dom'
import { useTranslations } from 'use-intl'
import { NotificationSchema, type Notification } from '@/domain/models'
import { useLiveEvent } from '@/features/shared/live-context'
import { KIND_ICON } from './kind-icon'
import { desktopOptions } from '../desktop-options'
import { useNotifications } from '../use-notifications'

/**
 * Pops up each new notification as it happens: a toast in the app, and a desktop alert when
 * Scraptron is in a background tab (if you turned those on). Nothing pops up for the chat you are looking at.
 */
export function NotificationAlerts() {
  const t = useTranslations('Notifications')
  const navigate = useNavigate()
  const location = useLocation()
  const { markRead } = useNotifications()
  useLiveEvent((e) => {
    if (e.type !== 'notification') return
    const p = NotificationSchema.safeParse(e.notification)
    if (!p.success) return
    const n = p.data
    const here = location.pathname + location.search
    const visible = document.visibilityState === 'visible'
    if (visible && n.link && sameView(here, n.link) && n.kind !== 'question') return
    if (!visible && typeof window !== 'undefined' && 'Notification' in window && window.Notification.permission === 'granted') {
      desktop(n, () => {
        window.focus()
        if (n.link) navigate(n.link)
        void markRead({ ids: [n.id] })
      })
    }
    const k = KIND_ICON[n.kind]
    const show = n.kind === 'task_failed' || n.kind === 'error' ? toast.error : n.kind === 'task_done' ? toast.success : toast
    show(n.title, {
      id: n.id,
      description: n.body || undefined,
      icon: n.kind === 'task_failed' || n.kind === 'error' || n.kind === 'task_done' ? undefined : createElement(k.icon, { size: 16, className: k.tone }),
      duration: n.kind === 'question' ? 12_000 : 6_000,
      action: n.link
        ? {
            label: t('open'),
            onClick: () => {
              navigate(n.link)
              void markRead({ ids: [n.id] })
            },
          }
        : undefined,
    })
  })
  return null
}

/** Same page and the same agent/project in the query (the office link carries both). */
function sameView(here: string, link: string) {
  const a = new URL(here, 'http://x')
  const b = new URL(link, 'http://x')
  if (a.pathname !== b.pathname) return false
  for (const [k, v] of b.searchParams) if (a.searchParams.get(k) !== v) return false
  return true
}

function desktop(n: Notification, onClick: () => void) {
  try {
    const d = new window.Notification(n.title, desktopOptions(n))
    d.onclick = () => {
      onClick()
      d.close()
    }
  } catch {
    // Some browsers only allow notifications from a service worker; the toast still shows.
  }
}
