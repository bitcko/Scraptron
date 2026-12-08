import type { Metadata } from 'next'
import { publicPage } from './seo'

/** The share card every page uses. */
export const SHARE = { url: '/og.jpg', width: 1200, height: 630, alt: 'The Scraptron robots at their desks in an orbital workshop' }

/** Share cards' language and region (Open Graph wants `language_TERRITORY`). */
export const OG_LOCALE = 'en_US'

/**
 * A page's own title, description, canonical address and share card. Next merges metadata one key deep, so a
 * page that sets `openGraph` must set all of it, the image included.
 */
export function pageMetadata(path: string, title: string, description: string, type: 'website' | 'article' = 'website'): Metadata {
  return {
    title: { absolute: title },
    description,
    alternates: { canonical: path },
    openGraph: { type, url: path, siteName: 'Scraptron', title, description, images: [SHARE], locale: OG_LOCALE },
    twitter: { card: 'summary_large_image', title, description, images: [SHARE.url] },
  }
}

/** The metadata of a page listed in `PUBLIC_PAGES` (`lib/seo.ts`), from that list. */
export function metadataFor(path: string): Metadata {
  const p = publicPage(path)
  return pageMetadata(p.path, p.title, p.description, p.kind === 'doc' ? 'article' : 'website')
}
