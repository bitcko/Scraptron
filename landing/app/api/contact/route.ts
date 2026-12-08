import { SendLimits, sendContact } from '@/lib/contact-send'
import { contactApi } from '@/lib/site'

const limits = new SendLimits()

/** The visitor's address as the proxy in front of this page (Caddy) gives it: the last hop it added. */
function visitor(req: Request): string {
  const fwd = req.headers.get('x-forwarded-for')
  return fwd?.split(',').pop()?.trim() || 'unknown'
}

/** `POST /api/contact`: the contact form, sent by email through the Scraptron server. */
export async function POST(req: Request) {
  // Only this site's own page may post here.
  if (req.headers.get('sec-fetch-site') === 'cross-site') return Response.json({ error: 'Forbidden.' }, { status: 403 })
  if (!limits.take(visitor(req))) return Response.json({ error: 'Too many messages from here. Wait 15 minutes and try again.' }, { status: 429 })
  const body = await req.json().catch(() => null)
  const r = await sendContact(contactApi(), body)
  return Response.json(r.body, { status: r.status })
}
