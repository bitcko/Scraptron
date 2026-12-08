import { connection } from 'next/server'
import { detailPage } from '@/lib/details'
import { metadataFor } from '@/lib/meta'
import { DetailLayout } from '../detail-page'

const page = detailPage('/self-hosted')

export const metadata = metadataFor(page.path)

export default async function Page() {
  await connection()
  return <DetailLayout page={page} />
}
