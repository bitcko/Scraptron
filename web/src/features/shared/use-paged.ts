import { useState } from 'react'
import { matchesSearch } from '@/domain/services'

/** How many rows or cards a long list shows at first, and adds with each "Show more". */
export const PAGE_SIZE = 24

/**
 * The first pages of a list that is already loaded: rendering a few hundred cards at once is slow, so the list
 * grows a page at a time. It starts over at the first page when `reset` changes (a new search or filter).
 */
export function usePaged<T>(items: readonly T[], reset: unknown = null, size = PAGE_SIZE) {
  const [limit, setLimit] = useState(size)
  const [seen, setSeen] = useState(reset)
  let shown = limit
  if (!Object.is(seen, reset)) {
    setSeen(reset)
    setLimit(size)
    shown = size
  }
  return {
    items: items.slice(0, shown),
    shown: Math.min(shown, items.length),
    total: items.length,
    more: items.length > shown,
    showMore: () => setLimit((n) => n + size),
  } as const
}

/**
 * A loaded list with a search box and "Show more": what the search finds (`found`), the page of it on screen
 * (`page`), and the box's text. `text` gives the words of each item that the search looks in.
 */
export function useSearchList<T>(items: readonly T[], text: (item: T) => readonly (string | null | undefined)[], size = PAGE_SIZE) {
  const [query, setQuery] = useState('')
  // Filtering a few hundred items is cheap; done on each render, it follows the items without a memo.
  const found = query.trim() ? items.filter((x) => matchesSearch(query, ...text(x))) : items
  const page = usePaged(found, query.trim(), size)
  return { query, setQuery, searching: query.trim() !== '', found, page } as const
}
