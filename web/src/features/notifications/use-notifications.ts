import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useState } from 'react'
import { useRepositories } from '@/composition/repositories'
import { unwrap } from '@/domain/result'

export const NOTIFICATIONS_KEY = ['notifications']

/** Your notifications (kept fresh by the live stream) and marking them read. */
export function useNotifications() {
  const { notifications } = useRepositories()
  const qc = useQueryClient()
  const q = useQuery({ queryKey: NOTIFICATIONS_KEY, queryFn: async () => unwrap(await notifications.list()), staleTime: 30_000 })
  const markRead = useCallback(
    async (input: { ids?: string[]; all?: boolean; session_id?: string }) => {
      const r = await notifications.markRead(input)
      if (r.ok) await qc.invalidateQueries({ queryKey: NOTIFICATIONS_KEY })
    },
    [notifications, qc],
  )
  return { items: q.data?.items ?? [], unread: q.data?.unread ?? 0, loading: q.isPending, markRead }
}

const PAGE = 30

/** Every notification for the Notifications page, a page at a time (all, or only unread ones). Refreshed with the others. */
export function useNotificationPages(unread: boolean) {
  const { notifications } = useRepositories()
  const q = useInfiniteQuery({
    queryKey: [...NOTIFICATIONS_KEY, 'pages', unread],
    queryFn: async ({ pageParam }) => unwrap(await notifications.list({ before: pageParam, unread, limit: PAGE })),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => (last.more ? last.items.at(-1)?.id : undefined),
  })
  return {
    items: q.data?.pages.flatMap((p) => p.items) ?? [],
    loading: q.isPending,
    more: q.hasNextPage,
    loadingMore: q.isFetchingNextPage,
    loadMore: () => void q.fetchNextPage(),
  }
}

/** Marks everything about this chat read while it is open (new replies included). */
export function useReadWhileOpen(sessionId: string | null | undefined) {
  const { items, markRead } = useNotifications()
  const pending = !!sessionId && items.some((n) => !n.read_at && n.session_id === sessionId)
  useEffect(() => {
    if (pending && sessionId && document.visibilityState === 'visible') void markRead({ session_id: sessionId })
  }, [pending, sessionId, markRead])
}

type Permission = NotificationPermission | 'unsupported'
const supported = () => typeof window !== 'undefined' && 'Notification' in window

/** Desktop alerts (the browser's own notifications), shown while Scraptron is in a background tab. */
export function useDesktopAlerts() {
  const [permission, setPermission] = useState<Permission>(() => (supported() ? window.Notification.permission : 'unsupported'))
  const enable = useCallback(async () => {
    if (!supported()) return
    setPermission(await window.Notification.requestPermission())
  }, [])
  return { permission, enable }
}

/** Short "5 min ago" style time. */
export function timeAgo(iso: string, locale: string, now = Date.now()) {
  const s = Math.round((new Date(iso).getTime() - now) / 1000)
  const f = new Intl.RelativeTimeFormat(locale, { numeric: 'auto', style: 'short' })
  const a = Math.abs(s)
  if (a < 45) return f.format(0, 'second')
  if (a < 3600) return f.format(Math.round(s / 60), 'minute')
  if (a < 86400) return f.format(Math.round(s / 3600), 'hour')
  return f.format(Math.round(s / 86400), 'day')
}
