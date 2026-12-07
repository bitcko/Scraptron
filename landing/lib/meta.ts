import type { Metadata } from 'next'

/** The share card every page uses. */
export const SHARE = { url: '/og.jpg', width: 1200, height: 630, alt: 'The Scraptron robots at their desks in an orbital workshop' }

/**
 * A page's own title, description, canonical address and share card. Next merges metadata one key deep, so a
 * page that sets `openGraph` must set all of it, the image included.
 */
export function pageMetadata(path: string, title: string, description: string): Metadata {
  return {
    title: { absolute: title },
    description,
    alternates: { canonical: path },
    openGraph: { type: 'website', url: path, siteName: 'Scraptron', title, description, images: [SHARE], locale: 'en' },
    twitter: { card: 'summary_large_image', title, description, images: [SHARE.url] },
  }
}
