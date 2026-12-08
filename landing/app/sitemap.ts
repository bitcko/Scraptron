import type { MetadataRoute } from 'next'
import { PUBLIC_PAGES, lastModified } from '@/lib/seo'
import { siteUrl } from '@/lib/site'

export const dynamic = 'force-dynamic'

/** Every public page (`PUBLIC_PAGES`), with when its files last changed. */
export default function sitemap(): MetadataRoute.Sitemap {
  const site = siteUrl()
  return PUBLIC_PAGES.map((p) => {
    const modified = lastModified(p.sources)
    return { url: `${site}${p.path}`, ...(modified ? { lastModified: modified } : {}), changeFrequency: p.changeFrequency, priority: p.priority }
  })
}
