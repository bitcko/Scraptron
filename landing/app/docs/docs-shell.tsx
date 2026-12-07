import type { ReactNode } from 'react'
import { searchIndex } from '@/lib/docs/load'
import { DOC_SECTIONS, docHref } from '@/lib/docs/pages'
import { PAGES } from '@/lib/nav'
import { SiteFooter, SiteHeader } from '../site-chrome'
import { DocSearch } from './doc-search'

/** Every page's title, for the sidebar. */
function titles(): Map<string, string> {
  return new Map(searchIndex().map((e) => [e.href, e.title]))
}

/**
 * The docs' frame: the site's header, a sidebar with search and every page by section, the page itself, and
 * (when given) an index of its sections on the right.
 */
export function DocsShell({ current, toc, children }: { current?: string; toc?: readonly { id: string; text: string }[]; children: ReactNode }) {
  const names = titles()
  return (
    <>
      <a className="skip" href="#main">Skip to content</a>
      <SiteHeader current={PAGES.docs} />
      <div className="page docs wrap">
        <aside className="docs-side">
          <DocSearch index={searchIndex()} />
          <nav aria-label="Docs">
            <a className="docs-home" href={PAGES.docs} aria-current={current === undefined ? 'page' : undefined}>All docs</a>
            {DOC_SECTIONS.map((s) => (
              <section key={s.title} className="docs-group">
                <h2>{s.title}</h2>
                <ul>
                  {s.pages.map((slug) => (
                    <li key={slug}>
                      <a href={docHref(slug)} aria-current={slug === current ? 'page' : undefined}>{names.get(docHref(slug))}</a>
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </nav>
        </aside>
        <main id="main" className="docs-main">{children}</main>
        {toc && toc.length > 0 && (
          <nav className="docs-toc manual-index" aria-label="On this page">
            <p>On this page</p>
            <ol>{toc.map((t) => <li key={t.id}><a href={`#${t.id}`}>{t.text}</a></li>)}</ol>
          </nav>
        )}
      </div>
      <SiteFooter />
    </>
  )
}
