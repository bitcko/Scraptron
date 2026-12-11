'use client'

import { useId, useState } from 'react'
import type { SearchEntry } from '@/lib/docs/load'
import { searchDocs } from '@/lib/docs/search'

/**
 * The docs' search box: looks through every page's words in the browser and goes to the part that matched.
 * Enter opens the first, Escape clears.
 */
export function DocSearch({ index }: { index: readonly SearchEntry[] }) {
  const [q, setQ] = useState('')
  const id = useId()
  const hits = searchDocs(index, q)
  return (
    <div className="doc-search" role="search">
      <label htmlFor={id} className="sr">Search the docs</label>
      <input
        id={id}
        type="search"
        placeholder="Search the docs"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && hits[0]) window.location.assign(hits[0].href)
          if (e.key === 'Escape') setQ('')
        }}
        autoComplete="off"
      />
      {q.trim() && (
        <ul className="doc-search-hits" aria-live="polite">
          {hits.length === 0 && <li className="doc-search-none">Nothing found. Try another word.</li>}
          {hits.map((h) => (
            <li key={h.href}>
              <a href={h.href} onClick={() => setQ('')}>
                <span className="doc-search-title">{h.entry.title}{h.where && <span className="doc-search-where"> › {h.where}</span>}</span>
                <span className="doc-search-snippet">{h.snippet}</span>
                <span className="doc-search-section">{h.entry.section}</span>
              </a>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
