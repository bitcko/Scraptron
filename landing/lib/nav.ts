/** The site's pages and the links every page shows, in one place so the header and footer agree. */

export interface NavLink {
  href: string
  label: string
}

export const PAGES = {
  home: '/',
  how: '/how-it-works',
  /** Parts of How it works; `/board` and `/tools` redirect there (next.config.ts). */
  board: '/how-it-works#board',
  tools: '/how-it-works#tools',
  security: '/security',
  install: '/install',
  docs: '/docs',
  selfHosted: '/self-hosted',
  enterprise: '/enterprise',
  status: '/status',
  contact: '/contact',
} as const

/** The header's links: every page but home, which the mark links to. */
export const SITE_NAV: readonly NavLink[] = [
  { href: PAGES.how, label: 'How it works' },
  { href: PAGES.security, label: 'Security' },
  { href: PAGES.install, label: 'Install' },
  { href: PAGES.docs, label: 'Docs' },
  { href: PAGES.selfHosted, label: 'Self-hosted' },
  { href: PAGES.enterprise, label: 'Enterprise' },
  { href: PAGES.status, label: 'Status' },
  { href: PAGES.contact, label: 'Contact' },
]

/** The menu on narrow screens: what Scraptron is and does, then the project around it. */
export const MENU_GROUPS: readonly { title: string; links: readonly NavLink[] }[] = [
  { title: 'Product', links: [{ href: PAGES.home, label: 'Home' }, { href: PAGES.how, label: 'How it works' }, { href: PAGES.security, label: 'Security' }, { href: PAGES.install, label: 'Install' }, { href: PAGES.docs, label: 'Docs' }] },
  { title: 'The project', links: [{ href: PAGES.selfHosted, label: 'Self-hosted' }, { href: PAGES.enterprise, label: 'Enterprise' }, { href: PAGES.status, label: 'Status' }, { href: PAGES.contact, label: 'Contact' }] },
]

/** The footer's links, in two groups: what Scraptron does, and the project around it. */
export const FOOTER_GROUPS: readonly { title: string; links: readonly NavLink[] }[] = [
  {
    title: 'Scraptron',
    links: [
      { href: PAGES.home, label: 'Home' },
      { href: PAGES.how, label: 'How it works' },
      { href: PAGES.board, label: 'Board and planning' },
      { href: PAGES.tools, label: 'Your tools' },
      ...SITE_NAV.filter((l) => l.href !== PAGES.how && l.href !== PAGES.selfHosted && l.href !== PAGES.enterprise && l.href !== PAGES.status && l.href !== PAGES.contact),
    ],
  },
  { title: 'The project', links: [{ href: PAGES.enterprise, label: 'Enterprise' }, { href: PAGES.selfHosted, label: 'Self-hosted' }, { href: PAGES.status, label: 'Project status' }, { href: PAGES.contact, label: 'Contact' }, { href: `${PAGES.contact}?reason=demo`, label: 'Ask for a demo' }, { href: `${PAGES.contact}?reason=install`, label: 'Plan a private install' }] },
]

/** Every footer link, in order. */
export const FOOTER_NAV: readonly NavLink[] = FOOTER_GROUPS.flatMap((g) => g.links)
