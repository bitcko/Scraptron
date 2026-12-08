/**
 * The contact form's rules, shared by the page and its route. A valid form is sent by email through the
 * Scraptron server when the site has `SCRAPTRON_CONTACT_API` (`contact-send.ts`); otherwise it becomes a
 * `mailto:` link that opens the visitor's own email app with everything filled in.
 */

/** What people get in touch about: three choices, the organization's first (docs/APPROACH.md). */
export const REASONS = [
  { id: 'install', label: 'Private install or support' },
  { id: 'demo', label: 'A demo' },
  { id: 'other', label: 'Something else' },
] as const

export type Reason = (typeof REASONS)[number]['id']

/** Older links (`?reason=support`, `licence`, `collaborate`) still land on the nearest choice. */
const ALIASES: Record<string, Reason> = { support: 'install', licence: 'install', collaborate: 'other' }

export interface ContactForm {
  name: string
  email: string
  organization: string
  reason: Reason
  message: string
}

export type ContactErrors = Partial<Record<keyof ContactForm, string>>

export const LIMITS = { name: 100, email: 200, organization: 120, message: 4000 } as const

/** The reason from the address (`?reason=install`), or "demo" when it's missing or unknown. */
export function reasonFrom(value: string | string[] | undefined): Reason {
  const v = (Array.isArray(value) ? value[0] : value) ?? ''
  return REASONS.find((r) => r.id === v)?.id ?? ALIASES[v] ?? 'demo'
}

const EMAIL = /^[^\s@<>()",;:]+@[^\s@<>()",;:]+\.[^\s@<>()",;:]+$/

/** What is wrong with the form, field by field, in words the visitor can act on. Empty when it's fine. */
export function validateContact(f: ContactForm): ContactErrors {
  const e: ContactErrors = {}
  const name = f.name.trim()
  const email = f.email.trim()
  const message = f.message.trim()
  if (!name) e.name = 'Write your name.'
  else if (name.length > LIMITS.name) e.name = `Keep your name under ${LIMITS.name} characters.`
  if (!email) e.email = 'Write your email, so we can answer.'
  else if (email.length > LIMITS.email || !EMAIL.test(email)) e.email = 'Check your email: it should look like name@example.com.'
  if (f.organization.trim().length > LIMITS.organization) e.organization = `Keep the organization under ${LIMITS.organization} characters.`
  if (!REASONS.some((r) => r.id === f.reason)) e.reason = 'Pick a reason.'
  if (message.length < 10) e.message = 'Write a few words about what you have in mind (10 characters or more).'
  else if (message.length > LIMITS.message) e.message = `Keep the message under ${LIMITS.message} characters.`
  return e
}

const reasonLabel = (r: Reason) => REASONS.find((x) => x.id === r)?.label ?? 'Something else'

/** The email's subject, e.g. "Scraptron: Request a demo (Ada Lovelace)". */
export const contactSubject = (f: ContactForm) => `Scraptron: ${reasonLabel(f.reason)} (${f.name.trim()})`

/** The email's body: the message, then who wrote it. */
export function contactBody(f: ContactForm): string {
  const lines = [f.message.trim(), '', '--', `Name: ${f.name.trim()}`, `Email: ${f.email.trim()}`]
  if (f.organization.trim()) lines.push(`Organization: ${f.organization.trim()}`)
  lines.push(`Reason: ${reasonLabel(f.reason)}`)
  return lines.join('\n')
}

/** A `mailto:` link to `to` with the subject and body filled in, every part encoded. */
export function mailtoHref(to: string, f: ContactForm): string {
  return `mailto:${encodeURIComponent(to).replace(/%40/g, '@')}?subject=${encodeURIComponent(contactSubject(f))}&body=${encodeURIComponent(contactBody(f))}`
}
