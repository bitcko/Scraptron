import type { DetailPage } from '@/lib/details'
import { pageGraph } from '@/lib/seo'
import { siteUrl } from '@/lib/site'
import { CopyCode } from './copy-code'
import { JsonLd } from './json-ld'
import { Closing, SiteFooter, SiteHeader } from './site-chrome'

/** An anchor id from a section's title: "What agents need" → "what-agents-need". */
export const sectionId = (title: string) => title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')

/**
 * One layout for every detail page, like a workshop manual: the title and what the page covers, an index of
 * its sections along a circuit trace, and each section as short pairs of a name and what it does.
 */
export function DetailLayout({ page }: { page: DetailPage }) {
  return (
    <>
      <JsonLd data={pageGraph(siteUrl(), page.path)} />
      <a className="skip" href="#main">Skip to content</a>
      <SiteHeader current={page.path} />
      <main id="main" className="page">
        <header className="page-hero">
          <div className="wrap">
            <h1>{page.title}</h1>
            <p className="lead">{page.lead}</p>
          </div>
        </header>

        <div className="wrap manual">
          <nav className="manual-index" aria-label="On this page">
            <ol>
              {page.sections.map((s) => (
                <li key={s.title}><a href={`#${sectionId(s.title)}`}>{s.title}</a></li>
              ))}
            </ol>
          </nav>
          <div className="manual-body">
            {page.sections.map((s) => (
              <section key={s.title} id={sectionId(s.title)} className="manual-section" aria-labelledby={`${sectionId(s.title)}-title`}>
                <h2 id={`${sectionId(s.title)}-title`}>{s.title}</h2>
                {s.intro && <p className="manual-intro">{s.intro}</p>}
                <dl className={`pairs${s.items.some((i) => (i.code?.length ?? 0) > 48) ? ' pairs-wide' : ''}`}>
                  {s.items.map((it) => (
                    <div key={it.title} className="pair">
                      <dt>{it.title}</dt>
                      <dd>
                        <p>{it.text}</p>
                        {it.code && <CopyCode code={it.code} />}
                      </dd>
                    </div>
                  ))}
                </dl>
              </section>
            ))}
          </div>
        </div>
        <Closing {...(page.closing ?? { title: 'Want to see it running?', text: 'Scraptron is in early access. Ask for a demo on real work, plan a private install for your team, or help build it.' })} />
      </main>
      <SiteFooter />
    </>
  )
}
