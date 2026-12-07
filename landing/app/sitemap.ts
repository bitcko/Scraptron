import type { MetadataRoute } from 'next'
import { DOC_SLUGS, docHref } from '@/lib/docs/pages'
import { siteUrl } from '@/lib/site'

export const dynamic = 'force-dynamic'

export default function sitemap(): MetadataRoute.Sitemap {
  const site = siteUrl()
  return [
    { url: `${site}/`, changeFrequency: 'weekly', priority: 1 },
    { url: `${site}/how-it-works`, changeFrequency: 'monthly', priority: 0.8 },
    ...['/security', '/install', '/self-hosted', '/enterprise'].map((p) => ({ url: `${site}${p}`, changeFrequency: 'monthly' as const, priority: 0.7 })),
    { url: `${site}/docs`, changeFrequency: 'weekly', priority: 0.8 },
    ...DOC_SLUGS.map((slug) => ({ url: `${site}${docHref(slug)}`, changeFrequency: 'monthly' as const, priority: 0.6 })),
    { url: `${site}/status`, changeFrequency: 'monthly', priority: 0.5 },
    { url: `${site}/contact`, changeFrequency: 'yearly', priority: 0.5 },
  ]
}
