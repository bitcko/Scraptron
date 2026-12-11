import type { SearchEntry } from './load'

/** A page that matched: where to go (the part where most of the words are) and a few words around the first. */
export interface SearchHit {
  entry: SearchEntry
  href: string
  /** The heading of the part `href` goes to, when it isn't the page's top. */
  where: string
  snippet: string
}

/** A query's words: letters and digits, so "API-key" or "2FA?" find what they mean. */
export const queryWords = (q: string) => q.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean)

/** Up to `n` characters of `text` around where `word` is, with … where it was cut. */
function around(text: string, word: string, n = 140): string {
  const at = text.toLowerCase().indexOf(word)
  if (at < 0) return text.length > n ? `${text.slice(0, n).trimEnd()}…` : text
  const start = Math.max(0, at - Math.floor(n / 3))
  const cut = text.slice(start, start + n)
  return `${start > 0 ? '…' : ''}${cut.trim()}${start + n < text.length ? '…' : ''}`
}

/**
 * The pages that have every word of a query, best first: a word in the title counts most, then in a heading,
 * then in the summary or section's name, then anywhere in the page. Each goes to the part of the page that
 * holds most of the words. At most eight.
 */
export function searchDocs(index: readonly SearchEntry[], query: string): SearchHit[] {
  const words = queryWords(query)
  if (!words.length) return []
  const scored = index.flatMap((e) => {
    const title = e.title.toLowerCase()
    const headings = e.headings.join(' ').toLowerCase()
    const rest = `${e.summary} ${e.section}`.toLowerCase()
    const parts = e.parts.map((p) => `${p.heading} ${p.text}`.toLowerCase())
    let score = 0
    for (const w of words) {
      const s = (title.includes(w) ? 8 : 0) + (headings.includes(w) ? 4 : 0) + (rest.includes(w) ? 2 : 0) + (parts.some((p) => p.includes(w)) ? 1 : 0)
      if (!s) return []
      score += s
    }
    // The part with most of the words; the page's top when the title already says it all.
    let best = -1
    let most = 0
    parts.forEach((p, i) => {
      const n = words.filter((w) => p.includes(w)).length
      if (n > most) { most = n; best = i }
    })
    const part = best >= 0 && !words.every((w) => title.includes(w)) ? e.parts[best]! : undefined
    const first = words.find((w) => part && `${part.heading} ${part.text}`.toLowerCase().includes(w)) ?? words[0]!
    const hit: SearchHit = {
      entry: e,
      href: part?.id ? `${e.href}#${part.id}` : e.href,
      where: part?.heading ?? '',
      snippet: part ? around(part.text || part.heading, first) : around(e.summary, first),
    }
    return [{ hit, score }]
  })
  return scored.sort((a, b) => b.score - a.score).slice(0, 8).map((x) => x.hit)
}
