import { jsonLdString } from '@/lib/seo'

/** Structured data for search engines (schema.org JSON-LD), escaped so it can't end its script early. */
export function JsonLd({ data }: { data: object }) {
  return <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLdString(data) }} />
}
