import { connection } from 'next/server'
import { detailPage } from '@/lib/details'
import { pageMetadata } from '@/lib/meta'
import { DetailLayout } from '../detail-page'

const page = detailPage('/self-hosted')

export const metadata = pageMetadata(page.path, page.metaTitle, page.metaDescription)

export default async function Page() {
  await connection()
  return <DetailLayout page={page} />
}
