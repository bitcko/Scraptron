import { llmsFullTxt, textResponse } from '@/lib/llms'
import { siteUrl } from '@/lib/site'

export const dynamic = 'force-static'

/** `/llms-full.txt`: every docs page as Markdown in one file (`lib/llms.ts`). */
export function GET() {
  return textResponse(llmsFullTxt(siteUrl()))
}
