import { detailPage } from '@/lib/details'
import { metadataFor } from '@/lib/meta'
import { DetailLayout } from '../detail-page'

const page = detailPage('/enterprise')

export const metadata = metadataFor(page.path)

export default function Page() {
  return <DetailLayout page={page} />
}
