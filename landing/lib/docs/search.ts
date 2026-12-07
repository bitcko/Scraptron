import type { SearchEntry } from './load'

/**
 * The pages that match every word of a query, best first: a word in the title counts most, then in a heading,
 * then in the summary or the section's name. At most eight.
 */
export function searchDocs(index: readonly SearchEntry[], query: string): SearchEntry[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  if (!words.length) return []
  const scored = index.flatMap((e) => {
    const title = e.title.toLowerCase()
    const headings = e.headings.join(' ').toLowerCase()
    const rest = `${e.summary} ${e.section}`.toLowerCase()
    let score = 0
    for (const w of words) {
      const s = (title.includes(w) ? 4 : 0) + (headings.includes(w) ? 2 : 0) + (rest.includes(w) ? 1 : 0)
      if (!s) return []
      score += s
    }
    return [{ e, score }]
  })
  return scored.sort((a, b) => b.score - a.score).slice(0, 8).map((x) => x.e)
}
