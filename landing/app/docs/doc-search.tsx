'use client'

import { useId, useState } from 'react'
import type { SearchEntry } from '@/lib/docs/load'
import { searchDocs } from '@/lib/docs/search'

/** The docs' search box: filters the pages by title, section, summary and headings, in the browser. */
export function DocSearch({ index }: { index: readonly SearchEntry[] }) {
  const [q, setQ] = useState('')
  const id = useId()
  const hits = searchDocs(index, q)
  return (
    <div className="doc-search" role="search">
      <label htmlFor={id} className="sr">Search the docs</label>
      <input id={id} type="search" placeholder="Search the docs" value={q} onChange={(e) => setQ(e.target.value)} autoComplete="off" />
      {q.trim() && (
        <ul className="doc-search-hits" aria-live="polite">
          {hits.length === 0 && <li className="doc-search-none">Nothing found. Try another word.</li>}
          {hits.map((h) => (
            <li key={h.href}>
              <a href={h.href}>
                <span className="doc-search-title">{h.title}</span>
                <span className="doc-search-section">{h.section}</span>
              </a>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
