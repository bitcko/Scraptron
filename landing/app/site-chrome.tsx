import { FOOTER_GROUPS, PAGES, SITE_NAV, type NavLink } from '@/lib/nav'
import { GitHubNavLink } from './github-link'
import { MobileMenu } from './mobile-menu'

/** The Scraptron mark: the hexagon with the S, and the mint cursor. */
export function Mark({ size = 30 }: { size?: number }) {
  return (
    <svg viewBox="0 0 64 64" width={size} height={size} aria-hidden="true">
      <path fill="#a89aff" fillRule="evenodd" d="M19 8h21q3 0 4.5 2.6l11 19q1.4 2.4 0 4.8l-11 19Q43 56 40 56H19q-3 0-4.5-2.6l-11-19q-1.4-2.4 0-4.8l11-19Q16 8 19 8Z M25 19h15v6H27l-2 2 2 2h10l6 6v4l-6 6H20v-6h14l2-2-2-2H24l-6-6v-4Z" />
      <path d="M51 41h8" fill="none" stroke="#5ce7c0" strokeWidth="5" strokeLinecap="round" />
    </svg>
  )
}

/**
 * The fixed header on every page. `brandHref` is where the mark goes (the top of the home page, or home),
 * `current` marks the page the reader is on. The GitHub link with its contributor count stays at every width.
 */
export function SiteHeader({ brandHref = PAGES.home, current }: { brandHref?: string; current?: string }) {
  return (
    <header className="nav">
      <div className="wrap nav-row">
        <a className="brand" href={brandHref} aria-label={brandHref === PAGES.home ? 'Scraptron, home' : 'Scraptron, back to the top'}>
          <Mark />
          <span>Scraptron</span>
        </a>
        <nav className="nav-links" aria-label="Main">
          {SITE_NAV.map(({ href, label }) => (
            <a key={href} href={href} aria-current={href === current ? 'page' : undefined}>{label}</a>
          ))}
        </nav>
        <GitHubNavLink />
        <MobileMenu current={current} />
      </div>
    </header>
  )
}

/** The footer on every page: the mark and what Scraptron is, the links in two groups, and the testing note. */
export function SiteFooter() {
  return (
    <footer className="footer">
      <div className="wrap footer-grid">
        <div className="footer-about">
          <a className="brand" href={PAGES.home} aria-label="Scraptron, home">
            <Mark size={26} />
            <span>Scraptron</span>
          </a>
          <p>A company of AI coding agents that runs on your own machines. You set the goal and review every change.</p>
        </div>
        {FOOTER_GROUPS.map((g) => (
          <nav key={g.title} className="footer-group" aria-label={g.title}>
            <h2>{g.title}</h2>
            <ul>
              {g.links.map(({ href, label }) => <li key={href}><a href={href}>{label}</a></li>)}
            </ul>
          </nav>
        ))}
      </div>
      <div className="wrap footer-base">
        <p>Early access. Open source under AGPL-3.0 and Apache-2.0.</p>
        <p>Self-hosted. Your agents run on your machines.</p>
      </div>
    </footer>
  )
}

/** The two ways most pages end: a demo, or help building it. */
export const DEFAULT_ACTIONS: readonly NavLink[] = [
  { href: `${PAGES.contact}?reason=demo`, label: 'Ask for a demo' },
  { href: `${PAGES.contact}?reason=other`, label: 'Offer to help' },
]

/** The end of a page: one question and two ways to answer it (the first is the main one). */
export function Closing({ title, text, actions = DEFAULT_ACTIONS }: { title: string; text: string; actions?: readonly NavLink[] }) {
  return (
    <section className="closing" aria-labelledby="closing-title">
      <div className="wrap closing-row">
        <div>
          <h2 id="closing-title">{title}</h2>
          <p>{text}</p>
        </div>
        <div className="actions">
          {actions.map((a, i) => <a key={a.href} className={`btn ${i === 0 ? 'btn-primary' : 'btn-ghost'}`} href={a.href}>{a.label}</a>)}
        </div>
      </div>
    </section>
  )
}

/** The short note under the header: early access, open source, self-hosted. */
export function TestingNote() {
  return (
    <p className="testing-note">
      <span className="dot on" aria-hidden="true"></span>
      <span>Early access · open source · self-hosted</span>
    </p>
  )
}
