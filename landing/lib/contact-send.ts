/**
 * Sending the contact form to the Scraptron server, from the visitor's browser (the site is static). The form
 * is checked here first; the server checks it again, limits how often one visitor may send, and emails the team.
 */
import { validateContact, type ContactForm } from './contact'

export interface SendResult {
  status: number
  body: { message?: string; error?: string }
}

/** The form from a request body, with every field a string, or null. */
export function formFrom(body: unknown): ContactForm | null {
  if (!body || typeof body !== 'object') return null
  const b = body as Record<string, unknown>
  const str = (k: string) => (typeof b[k] === 'string' ? (b[k] as string) : '')
  return { name: str('name'), email: str('email'), organization: str('organization'), reason: str('reason') as ContactForm['reason'], message: str('message') }
}

/** The reCAPTCHA token the page sent, when it is a string of a sane length; the server checks it with Google. */
export function captchaFrom(body: unknown): string {
  const t = body && typeof body === 'object' ? (body as Record<string, unknown>).captcha : undefined
  return typeof t === 'string' && t.length <= 4000 ? t.trim() : ''
}

/** Checks the form and posts it to the server's contact endpoint. Never throws; says what went wrong. */
export async function sendContact(api: string, body: unknown, doFetch: typeof fetch = fetch): Promise<SendResult> {
  if (!api) return { status: 404, body: { error: 'Sending from this page is off.' } }
  const form = formFrom(body)
  if (!form) return { status: 400, body: { error: 'Send the form as JSON.' } }
  const errors = validateContact(form)
  const first = Object.values(errors)[0]
  if (first) return { status: 400, body: { error: first } }
  const captcha = captchaFrom(body)
  const clean = { name: form.name.trim(), email: form.email.trim(), organization: form.organization.trim(), reason: form.reason, message: form.message.trim(), ...(captcha ? { captcha } : {}) }
  try {
    const r = await doFetch(api, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(clean),
      signal: AbortSignal.timeout(15_000),
    })
    const data = (await r.json().catch(() => ({}))) as { message?: string; error?: string }
    if (r.ok) return { status: 200, body: { message: data.message ?? 'Thanks, your message is on its way.' } }
    if (r.status === 429) return { status: 429, body: { error: data.error ?? 'Too many messages from here. Wait 15 minutes and try again.' } }
    if (r.status === 400) return { status: 400, body: { error: data.error ?? 'Check the form and try again.' } }
    return { status: 502, body: { error: 'We couldn’t send your message just now.' } }
  } catch {
    return { status: 502, body: { error: 'We couldn’t send your message just now.' } }
  }
}
