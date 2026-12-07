/**
 * The docs' pages, in reading order, grouped as the sidebar shows them. Each page is a Markdown file at
 * `landing/content/docs/<slug>.md`; its title and summary come from the file (`load.ts`).
 */

export interface DocSection {
  title: string
  pages: readonly string[]
}

export const DOC_SECTIONS: readonly DocSection[] = [
  { title: 'Get started', pages: ['get-started/what-is-scraptron', 'get-started/install', 'get-started/first-project', 'get-started/second-machine'] },
  { title: 'Planning and review', pages: ['guides/ceo-manager', 'guides/sprints', 'guides/board', 'guides/review'] },
  { title: 'Running it for a team', pages: ['running/hosting'] },
  { title: 'Security', pages: ['security/overview'] },
]

/** Every page's slug, in reading order. */
export const DOC_SLUGS: readonly string[] = DOC_SECTIONS.flatMap((s) => s.pages)

/** The address of a page. */
export const docHref = (slug: string) => `/docs/${slug}`

/** The section a page is in. */
export const sectionOf = (slug: string) => DOC_SECTIONS.find((s) => s.pages.includes(slug))

/** The pages before and after one, for the links at its bottom. */
export function neighbours(slug: string): { prev?: string; next?: string } {
  const i = DOC_SLUGS.indexOf(slug)
  if (i < 0) return {}
  return { prev: DOC_SLUGS[i - 1], next: DOC_SLUGS[i + 1] }
}
