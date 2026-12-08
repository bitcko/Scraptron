import { connection } from 'next/server'
import { loadDoc } from '@/lib/docs/load'
import { DOC_SECTIONS, docHref } from '@/lib/docs/pages'
import { metadataFor } from '@/lib/meta'
import { PAGES } from '@/lib/nav'
import { pageGraph } from '@/lib/seo'
import { siteUrl } from '@/lib/site'
import { JsonLd } from '../json-ld'
import { DocsShell } from './docs-shell'

export const metadata = metadataFor(PAGES.docs)

/** The docs' first page: what is here, section by section. */
export default async function Page() {
  await connection()
  return (
    <DocsShell>
      <JsonLd data={pageGraph(siteUrl(), PAGES.docs)} />
      <article className="doc">
        <h1>Scraptron docs</h1>
        <p className="doc-lead">How to install Scraptron, run agents on your own machines, plan and review their work, and run it for a team. New here? Start with <a href={docHref('get-started/what-is-scraptron')}>what Scraptron is</a>.</p>
        {DOC_SECTIONS.map((s) => (
          <section key={s.title} className="docs-index-group" aria-labelledby={`${s.title}-h`.replace(/\W+/g, '-')}>
            <h2 id={`${s.title}-h`.replace(/\W+/g, '-')}>{s.title}</h2>
            <ul className="docs-cards">
              {s.pages.map((slug) => {
                const d = loadDoc(slug)!
                return (
                  <li key={slug}>
                    <a href={docHref(slug)}>
                      <span className="docs-card-title">{d.title}</span>
                      <span className="docs-card-text">{d.summary}</span>
                    </a>
                  </li>
                )
              })}
            </ul>
          </section>
        ))}
      </article>
    </DocsShell>
  )
}
