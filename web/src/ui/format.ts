/** Relative time for lists ("5 min ago"); older dates as a short date. */
export function timeAgo(iso: string | null | undefined, now = Date.now()): string {
  if (!iso) return ''
  const s = Math.floor((now - new Date(iso).getTime()) / 1000)
  const rtf = new Intl.RelativeTimeFormat('en', { numeric: 'auto' })
  if (s < 45) return rtf.format(0, 'second')
  if (s < 3600) return rtf.format(-Math.round(s / 60), 'minute')
  if (s < 86400) return rtf.format(-Math.round(s / 3600), 'hour')
  if (s < 7 * 86400) return rtf.format(-Math.round(s / 86400), 'day')
  return new Date(iso).toLocaleDateString()
}

/** Time since, in the fewest letters, for dense rows ("now", "12m", "3h", "2d"). */
export function shortAgo(iso: string | null | undefined, now = Date.now()): string {
  if (!iso) return ''
  const m = Math.floor((now - new Date(iso).getTime()) / 60_000)
  if (m < 1) return 'now'
  if (m < 60) return `${m}m`
  if (m < 24 * 60) return `${Math.floor(m / 60)}h`
  return `${Math.floor(m / (24 * 60))}d`
}

/** A file's size for people: "1.2 MB", "240 KB", "512 bytes". */
export function fileSize(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`
  return bytes === 1 ? '1 byte' : `${bytes} bytes`
}
