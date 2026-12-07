import { connection } from 'next/server'
import { pageMetadata } from '@/lib/meta'
import { PAGES } from '@/lib/nav'
import { NOT_YET, WORKS } from '@/lib/status'
import { Closing, SiteFooter, SiteHeader } from '../site-chrome'

export const metadata = pageMetadata(
  PAGES.status,
  'Project status: Scraptron is in early access',
  'Scraptron is in early access: open source, self-hosted, with private installs for organizations. What works today, what hasn’t been tried yet, and how to ask for a demo.',
)

/** Advice for anyone who runs it anyway. */
const ADVICE = [
  { title: 'Keep your own backups', text: 'Everything lives on your machines. Turn on daily backups in the app, or write it all to one file.', code: 'scraptron backup --out scraptron.backup' },
  { title: 'Give agents only what you’d give a new teammate', text: 'They use the logins on the machine they run on. Start them in Ask first or Accept edits.' },
  { title: 'Expect changes', text: 'Updates can change how things look and work, and nothing is promised to stay put yet.' },
] as const

/** The project's status: early access, what works and what doesn't yet, and how to get involved. */
export default async function StatusPage() {
  await connection()
  return (
    <>
      <a className="skip" href="#main">Skip to content</a>
      <SiteHeader current={PAGES.status} />
      <main id="main" className="page">
        <header className="page-hero">
          <div className="wrap">
            <h1>Early access.</h1>
            <p className="lead">Scraptron runs real agents on real machines today, and is used on real work. It is early: things change between versions, and some setups haven&apos;t been tried yet. Both lists are below, so you know what to expect.</p>
            <p className="lead">The code is open source, under AGPL-3.0 and Apache-2.0, and the repository goes public with the first release. Organizations can ask for a private install, support and custom work. <a href={PAGES.enterprise}>See enterprise</a>.</p>
          </div>
        </header>

        <div className="wrap status-lists">
          <section aria-labelledby="works-title">
            <h2 id="works-title">Built and checked</h2>
            <ul className="plain-list">
              {WORKS.map((w) => <li key={w}>{w}</li>)}
            </ul>
          </section>
          <section aria-labelledby="not-yet-title">
            <h2 id="not-yet-title">Not tried yet, or not there yet</h2>
            <ul className="plain-list plain-list-open">
              {NOT_YET.map((w) => <li key={w}>{w}</li>)}
            </ul>
          </section>
        </div>

        <section className="wrap manual-section status-advice" aria-labelledby="advice-title">
          <h2 id="advice-title">If you try it</h2>
          <dl className="pairs">
            {ADVICE.map((a) => (
              <div key={a.title} className="pair">
                <dt>{a.title}</dt>
                <dd>
                  <p>{a.text}</p>
                  {'code' in a && <pre className="inline-code">{a.code}</pre>}
                </dd>
              </div>
            ))}
          </dl>
        </section>

        <Closing title="Want to collaborate or see a demo?" text="Help is welcome, and so are people who'd like to see it run on real work." />
      </main>
      <SiteFooter />
    </>
  )
}
