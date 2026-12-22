// Days as `YYYY-MM-DD` text, with no time zone in them, and the grid a month is shown in.

const pad = (n: number) => String(n).padStart(2, '0')
/** Noon, so a clock change never moves the day. */
export const dayToDate = (day: string) => {
  const [y, m, d] = day.split('-').map(Number)
  return new Date(y!, m! - 1, d, 12)
}
export const dateToDay = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
export const dateToTime = (d: Date) => `${pad(d.getHours())}:${pad(d.getMinutes())}`

export const addDays = (day: string, n: number) => {
  const d = dayToDate(day)
  d.setDate(d.getDate() + n)
  return dateToDay(d)
}

/** The same day some months on, or that month's last day (31 January + 1 month = 28 February). */
export const addMonths = (day: string, n: number) => {
  const d = dayToDate(day)
  const last = new Date(d.getFullYear(), d.getMonth() + n + 1, 0, 12)
  return dateToDay(new Date(last.getFullYear(), last.getMonth(), Math.min(d.getDate(), last.getDate()), 12))
}

/** 0 for Sunday, 1 for Monday…: how weeks start where the browser's person lives. */
export function firstWeekday(locale: string): number {
  try {
    const l = new Intl.Locale(locale) as Intl.Locale & { getWeekInfo?: () => { firstDay: number }; weekInfo?: { firstDay: number } }
    return ((l.getWeekInfo?.() ?? l.weekInfo)?.firstDay ?? 1) % 7
  } catch {
    return 1
  }
}

/** The six weeks that show the month of `day`, starting on `first` (0 = Sunday). */
export function monthWeeks(day: string, first: number): string[][] {
  const one = `${day.slice(0, 8)}01`
  const start = addDays(one, -((dayToDate(one).getDay() - first + 7) % 7))
  return Array.from({ length: 6 }, (_, w) => Array.from({ length: 7 }, (_, d) => addDays(start, w * 7 + d)))
}
