/**
 * Addresses the landing page needs, read on the server at each request so one build serves any deployment.
 * Only http(s) addresses are used; anything else falls back to the local default.
 */
const httpUrl = (value: string | undefined, fallback: string) => {
  const v = value?.trim().replace(/\/+$/, '')
  return v && /^https?:\/\/[^\s/]+/.test(v) ? v : fallback
}

/** Where this page is published: canonical links, the sitemap and share cards point here. */
export const siteUrl = () => httpUrl(process.env.SCRAPTRON_SITE_URL, 'http://localhost:3000')

export const TITLE = 'Scraptron: a company of AI coding agents on your machines'
export const DESCRIPTION =
  'Run a company of AI agents on your own machines. Claude Code, Codex, Gemini CLI or local models plan, build and hand you branches to review. Kanban board, Product Owner, Scrum Master, one-line install.'

/** Scraptron's own Google Analytics property (scraptron.com and the hosted app). */
export const OWN_ANALYTICS_ID = 'G-3LQ39JH28V'

/**
 * The Google Analytics measurement id to load (`SCRAPTRON_GA_ID`), or Scraptron's own when this page is
 * published at scraptron.com. A copy run locally or published elsewhere sends nothing. Only `G-…` ids are
 * taken, since the id goes into an inline script.
 */
export const analyticsId = () => {
  const v = process.env.SCRAPTRON_GA_ID?.trim() ?? ''
  if (/^G-[A-Z0-9]{4,20}$/.test(v)) return v
  return /^https:\/\/(www\.)?scraptron\.com$/.test(siteUrl()) ? OWN_ANALYTICS_ID : ''
}

/** Where the source and the issue tracker live. */
export const REPO_URL = 'https://github.com/bitcko/Scraptron'

/** Where scraptron.com's own contact form goes: the demo server, where admins make demo accounts from it. */
export const OWN_CONTACT_API = 'https://demo.scraptron.com/api/contact'

/**
 * The Scraptron server's contact endpoint (`SCRAPTRON_CONTACT_API`, e.g. https://app.example.com/api/contact).
 * With it, the contact form sends through the server's email (Amazon SES); without it, the form falls back
 * to the visitor's own email app. Unset at scraptron.com, it is Scraptron's own demo server; elsewhere empty.
 */
export const contactApi = () => httpUrl(process.env.SCRAPTRON_CONTACT_API, /^https:\/\/(www\.)?scraptron\.com$/.test(siteUrl()) ? OWN_CONTACT_API : '')

/**
 * Where the contact form's email goes (`SCRAPTRON_CONTACT_EMAIL`). Without `contactApi`, or when sending
 * through it fails, the form opens the visitor's own email app with this address filled in.
 */
export const contactEmail = () => {
  const v = process.env.SCRAPTRON_CONTACT_EMAIL?.trim() ?? ''
  return /^[^\s@<>()",;:]+@[^\s@<>()",;:]+\.[^\s@<>()",;:]+$/.test(v) ? v : ''
}
