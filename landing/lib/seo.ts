import { statSync } from 'node:fs'
import { join } from 'node:path'
import { DOC_META, DOC_SLUGS, docHref } from './docs/pages'
import { detailPage } from './details'
import { PAGES } from './nav'
import { DESCRIPTION, REPO_URL, TITLE } from './site'

/**
 * Every public page of the site in one list, with what search engines and share cards show for it: the
 * sitemap, each page's metadata and the tests all read it, so a new page can't be left out of one of them.
 */
export interface PublicPage {
  path: string
  /** The page's short name, as the navigation and breadcrumbs say it. */
  name: string
  /** The `<title>`: unique, about 60 characters at most. */
  title: string
  /** The meta description: unique, 140 to 160 characters. */
  description: string
  /** The files the page is made from (from the landing folder), for the sitemap's last-modified date. */
  sources: readonly string[]
  /** How often it tends to change, and how it ranks against the site's other pages, for the sitemap. */
  changeFrequency: 'weekly' | 'monthly' | 'yearly'
  priority: number
  /** Docs pages are articles in share cards; the rest are the site. */
  kind: 'site' | 'doc'
}

const detail = (path: string, name: string): PublicPage => {
  const p = detailPage(path)
  return { path, name, title: p.metaTitle, description: p.metaDescription, sources: [`app${path}/page.tsx`, 'lib/details.ts'], changeFrequency: 'monthly', priority: 0.7, kind: 'site' }
}

const docFile = (slug: string) => `content/docs/${slug}.md`

export const HOME: PublicPage = {
  path: PAGES.home,
  name: 'Home',
  title: TITLE,
  description: DESCRIPTION,
  sources: ['app/page.tsx', 'app/landing-client.tsx', 'lib/crew.ts', 'lib/tools.ts'],
  changeFrequency: 'weekly',
  priority: 1,
  kind: 'site',
}

export const PUBLIC_PAGES: readonly PublicPage[] = [
  HOME,
  {
    path: PAGES.how,
    name: 'How it works',
    title: 'How Scraptron works: the flow, the board and your tools',
    description: 'Step through how a goal becomes merged work, plan it on a Kanban board with stories and sprints, and bring your own MCP servers, skills and agent apps.',
    sources: ['app/how-it-works/page.tsx', 'app/how-it-works/flow-explorer.tsx', 'lib/flows.ts', 'lib/details.ts'],
    changeFrequency: 'monthly',
    priority: 0.8,
    kind: 'site',
  },
  detail(PAGES.security, 'Security'),
  detail(PAGES.install, 'Install'),
  detail(PAGES.selfHosted, 'Self-hosted'),
  detail(PAGES.enterprise, 'Enterprise'),
  {
    path: PAGES.docs,
    name: 'Docs',
    title: 'Scraptron docs: install, plan, review and run agents',
    description: 'Install Scraptron, run your first agents, plan with the CEO Manager and sprints, review and merge their work, and run one server for a whole team.',
    sources: ['app/docs/page.tsx', 'lib/docs/pages.ts', ...DOC_SLUGS.map(docFile)],
    changeFrequency: 'weekly',
    priority: 0.8,
    kind: 'site',
  },
  ...DOC_SLUGS.map((slug): PublicPage => ({
    path: docHref(slug),
    name: DOC_META[slug]!.name,
    title: DOC_META[slug]!.title,
    description: DOC_META[slug]!.description,
    sources: [docFile(slug)],
    changeFrequency: 'monthly',
    priority: 0.6,
    kind: 'doc',
  })),
  {
    path: PAGES.contact,
    name: 'Contact',
    title: 'Contact Scraptron: private installs, demos and support',
    description: 'Plan a private install of Scraptron, ask for a demo on real work, get support, custom work or a commercial licence, or help build the open source project.',
    sources: ['app/contact/page.tsx', 'app/contact/contact-form.tsx'],
    changeFrequency: 'yearly',
    priority: 0.5,
    kind: 'site',
  },
]

/** A public page by its address. Throws for one that isn't listed, so a page can't go without its metadata. */
export function publicPage(path: string): PublicPage {
  const p = PUBLIC_PAGES.find((x) => x.path === path)
  if (!p) throw new Error(`${path} is not in PUBLIC_PAGES`)
  return p
}

/**
 * When a page last changed: the newest of its files' modified times. The landing server rebuilds by resetting
 * its checkout to `main`, which touches only the files a commit changed, so this follows real edits. Undefined
 * when the files aren't there (a container that ships only the build).
 */
export function lastModified(sources: readonly string[], root = process.cwd()): Date | undefined {
  let newest = 0
  for (const s of sources) {
    try {
      // Only a date is read, so the build needn't trace these files into its output.
      newest = Math.max(newest, statSync(join(/* turbopackIgnore: true */ root, s)).mtimeMs)
    } catch {
      // A file that isn't there doesn't count.
    }
  }
  return newest > 0 ? new Date(newest) : undefined
}

/** Structured data for search engines, as a string safe inside a `<script>`: `<` can't end it early. */
export const jsonLdString = (data: object) => JSON.stringify(data).replace(/</g, '\\u003c')

const abs = (site: string, path: string) => `${site}${path === '/' ? '/' : path}`

/** Who makes Scraptron, with its logo and where else it lives. */
export const organization = (site: string) => ({
  '@type': 'Organization',
  '@id': `${site}/#organization`,
  name: 'Scraptron',
  url: `${site}/`,
  logo: { '@type': 'ImageObject', url: `${site}/apple-touch-icon.png`, width: 180, height: 180 },
  sameAs: [REPO_URL],
})

/** The site itself, published by the organization. */
export const website = (site: string) => ({
  '@type': 'WebSite',
  '@id': `${site}/#website`,
  name: 'Scraptron',
  url: `${site}/`,
  inLanguage: 'en',
  publisher: { '@id': `${site}/#organization` },
})

/** What Scraptron is, as software: free to install, on macOS, Linux and Windows. */
export const softwareApplication = (site: string) => ({
  '@type': 'SoftwareApplication',
  '@id': `${site}/#software`,
  name: 'Scraptron',
  url: `${site}/`,
  description: DESCRIPTION,
  applicationCategory: 'DeveloperApplication',
  operatingSystem: 'macOS, Linux, Windows',
  image: `${site}/og.jpg`,
  downloadUrl: `${site}${PAGES.install}`,
  license: `${REPO_URL}/blob/main/LICENSING.md`,
  isAccessibleForFree: true,
  offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' },
  publisher: { '@id': `${site}/#organization` },
})

/** The trail from the home page to a page, for search results: Home › Docs › The board. */
export function breadcrumbs(site: string, path: string) {
  const trail = [HOME]
  if (path.startsWith(`${PAGES.docs}/`)) trail.push(publicPage(PAGES.docs))
  if (path !== PAGES.home) trail.push(publicPage(path))
  return {
    '@type': 'BreadcrumbList',
    itemListElement: trail.map((p, i) => ({ '@type': 'ListItem', position: i + 1, name: p.name, item: abs(site, p.path) })),
  }
}

/** The home page's graph: the organization, the site and the software. */
export const homeGraph = (site: string) => ({ '@context': 'https://schema.org', '@graph': [organization(site), website(site), softwareApplication(site)] })

/**
 * Any other page's graph: the organization and the site (so the references resolve on this page too), its
 * breadcrumbs, and the article for a docs page.
 */
export function pageGraph(site: string, path: string) {
  const page = publicPage(path)
  const url = abs(site, path)
  const graph: object[] = [organization(site), website(site), { ...breadcrumbs(site, path), '@id': `${url}#breadcrumbs` }]
  if (page.kind === 'doc') {
    const modified = lastModified(page.sources)
    graph.push({
      '@type': 'TechArticle',
      '@id': `${url}#article`,
      headline: page.name,
      description: page.description,
      url,
      inLanguage: 'en',
      isPartOf: { '@id': `${site}/#website` },
      publisher: { '@id': `${site}/#organization` },
      ...(modified ? { dateModified: modified.toISOString() } : {}),
    })
  }
  return { '@context': 'https://schema.org', '@graph': graph }
}
