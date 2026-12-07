import type { Metadata } from 'next'
import { PAGES, type NavLink } from '@/lib/nav'
import { SiteFooter, SiteHeader } from './site-chrome'

/**
 * Shown for any address the site doesn't have (and for `notFound()`, e.g. an unknown docs page). Next sends it
 * with a 404 status and a `noindex` tag, so search engines drop dead links instead of listing them.
 */
export const metadata: Metadata = {
  title: { absolute: 'Page not found · Scraptron' },
  description: 'This address isn’t a page on the Scraptron site. Every page is linked from here.',
}

/** Where most people who land on a dead link were going, each with a line on what they'll find. */
export const LOST_LINKS: readonly (NavLink & { text: string })[] = [
  { href: PAGES.home, label: 'Home', text: 'What Scraptron is, and the agents at work in the 3D office.' },
  { href: PAGES.how, label: 'How it works', text: 'From a goal to merged work: plans, the board and review.' },
  { href: PAGES.install, label: 'Install', text: 'One line on macOS, Linux or Windows.' },
  { href: PAGES.docs, label: 'Docs', text: 'Guides for running agents, workers and the CEO Manager.' },
  { href: PAGES.security, label: 'Security', text: 'What agents can reach, and what stays on your machines.' },
  { href: PAGES.contact, label: 'Contact', text: 'Report a broken link, ask for a demo or offer to help.' },
]

export default function NotFound() {
  return (
    <>
      <a className="skip" href="#main">Skip to content</a>
      <SiteHeader />
      <main id="main" className="page lost">
        <header className="page-hero">
          <div className="wrap">
            <p className="eyebrow">404 · not found</p>
            <h1>This page isn’t here</h1>
            <p className="lead">The address may be old or mistyped, or the page has moved. Every page the site has is one click away below.</p>
            <pre className="lost-term" aria-label="A git error, for fun">
              <code>
                <span className="lost-prompt">$</span> git checkout this-page{'\n'}
                <span className="lost-err">error:</span> pathspec ‘this-page’ did not match any file(s) known to git
              </code>
            </pre>
            <div className="actions">
              <a className="btn btn-primary" href={PAGES.home}>Back to home</a>
              <a className="btn btn-ghost" href={PAGES.docs}>Read the docs</a>
            </div>
          </div>
        </header>

        <nav className="wrap lost-links" aria-labelledby="lost-links-title">
          <h2 id="lost-links-title">Where to go instead</h2>
          <ul>
            {LOST_LINKS.map((l) => (
              <li key={l.href}>
                <a href={l.href}>
                  <span className="lost-name">{l.label}</span>
                  <span className="lost-text">{l.text}</span>
                </a>
              </li>
            ))}
          </ul>
        </nav>
      </main>
      <SiteFooter />
    </>
  )
}
