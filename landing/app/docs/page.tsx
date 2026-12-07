import { connection } from 'next/server'
import { loadDoc } from '@/lib/docs/load'
import { DOC_SECTIONS, docHref } from '@/lib/docs/pages'
import { pageMetadata } from '@/lib/meta'
import { DocsShell } from './docs-shell'

export const metadata = pageMetadata('/docs', 'Docs · Scraptron', 'Install Scraptron, run your first agents, plan with the CEO Manager and sprints, review and merge their work, and run it for a team.')

/** The docs' first page: what is here, section by section. */
export default async function Page() {
  await connection()
  return (
    <DocsShell>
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
