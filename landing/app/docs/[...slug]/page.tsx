import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { connection } from 'next/server'
import { loadDoc } from '@/lib/docs/load'
import { docHref, neighbours, sectionOf } from '@/lib/docs/pages'
import { metadataFor } from '@/lib/meta'
import { pageGraph } from '@/lib/seo'
import { siteUrl } from '@/lib/site'
import { JsonLd } from '../../json-ld'
import { DocBlocks } from '../doc-blocks'
import { DocsShell } from '../docs-shell'

type Props = { params: Promise<{ slug: string[] }> }

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const slug = (await params).slug.join('/')
  if (!loadDoc(slug)) return {}
  return metadataFor(docHref(slug))
}

export default async function Page({ params }: Props) {
  await connection()
  const slug = (await params).slug.join('/')
  const doc = loadDoc(slug)
  if (!doc) notFound()
  const { prev, next } = neighbours(slug)
  const prevDoc = prev ? loadDoc(prev) : undefined
  const nextDoc = next ? loadDoc(next) : undefined
  const toc = doc.blocks.flatMap((b) => (b.k === 'h' && b.level === 2 ? [{ id: b.id, text: b.text }] : []))
  return (
    <DocsShell current={slug} toc={toc}>
      <JsonLd data={pageGraph(siteUrl(), docHref(slug))} />
      <article className="doc">
        <p className="doc-section">{sectionOf(slug)?.title}</p>
        <h1>{doc.title}</h1>
        <DocBlocks blocks={doc.blocks} />
      </article>
      <nav className="doc-pager" aria-label="Previous and next page">
        {prev && prevDoc ? <a className="doc-prev" href={docHref(prev)}><span>Previous</span>{prevDoc.title}</a> : <span />}
        {next && nextDoc ? <a className="doc-next" href={docHref(next)}><span>Next</span>{nextDoc.title}</a> : <span />}
      </nav>
    </DocsShell>
  )
}
