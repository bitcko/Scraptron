import type { Notification } from '@/domain/models'

/**
 * The logo shown on desktop notifications. It is a PNG because Chrome and Edge leave an SVG icon blank on macOS
 * and Windows (made from `favicon.svg`, 256 px).
 */
export const NOTIFICATION_ICON = '/notification-icon.png'

/** What a desktop notification shows: the logo, the text, and a tag so one notification never shows twice. */
export const desktopOptions = (n: Pick<Notification, 'id' | 'body'>): NotificationOptions => ({
  body: n.body,
  tag: n.id,
  icon: NOTIFICATION_ICON,
  badge: NOTIFICATION_ICON,
})
