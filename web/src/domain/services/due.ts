// A task's due date is one moment (`due_at`). Picked without a time it is noon UTC, which is the same day almost
// everywhere; that moment stands for "that day, any time".

const DAY_ONLY = 'T12:00:00.000Z'
const pad = (n: number) => String(n).padStart(2, '0')

/** `due_at` as the date-time picker holds it: `YYYY-MM-DD`, or `YYYY-MM-DDTHH:mm` (here) when it has a time. */
export function dueValue(iso: string | null | undefined): string {
  const d = new Date(iso ?? '')
  if (Number.isNaN(d.getTime())) return ''
  const utc = d.toISOString()
  if (utc.endsWith(DAY_ONLY)) return utc.slice(0, 10)
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}

/** Back to `due_at`. A picked time that is exactly noon UTC gets a second more, so it stays a time. */
export function dueIso(value: string): string | null {
  if (!value) return null
  if (!value.includes('T')) return `${value}T12:00:00Z`
  const iso = new Date(value).toISOString()
  return iso.endsWith(DAY_ONLY) ? iso.replace('12:00:00.000Z', '12:00:01.000Z') : iso
}

/** For cards and lists: "24 Dec", with the time when it has one. `year` adds the year. */
export function dueText(iso: string, year = false): string {
  const [day, time] = dueValue(iso).split('T')
  if (!day) return ''
  const [y, m, d] = day.split('-').map(Number)
  const date = new Date(y!, m! - 1, d, 12).toLocaleDateString(undefined, { month: 'short', day: 'numeric', ...(year && { year: 'numeric' }) })
  return time ? `${date}, ${time}` : date
}
