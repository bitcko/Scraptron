// Search: one way to match a typed query, used by every search box (lists, the board, pickers, the office).

/** Lower case, no accents, single spaces: so "José " matches "jose". */
export function normalizeSearch(s: string): string {
  return s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim()
}

/**
 * Whether every word of the query appears in one of the fields, in any order ("fix login" finds "Login page fix").
 * An empty query matches everything; missing fields are skipped.
 */
export function matchesSearch(query: string, ...fields: readonly (string | null | undefined)[]): boolean {
  const words = normalizeSearch(query).split(' ').filter(Boolean)
  if (!words.length) return true
  const text = normalizeSearch(fields.filter(Boolean).join(' '))
  return words.every((w) => text.includes(w))
}
