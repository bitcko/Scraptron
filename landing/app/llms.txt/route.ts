import { llmsTxt, textResponse } from '@/lib/llms'
import { siteUrl } from '@/lib/site'

export const dynamic = 'force-static'

/** `/llms.txt`: the site and its docs, one line a page, for AI assistants and agent search (`lib/llms.ts`). */
export function GET() {
  return textResponse(llmsTxt(siteUrl()))
}
