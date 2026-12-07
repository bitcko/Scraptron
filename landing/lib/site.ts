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

/** Where the source and the issue tracker live. */
export const REPO_URL = 'https://github.com/bitcko/Scraptron'

/**
 * Where the contact form's email goes (`SCRAPTRON_CONTACT_EMAIL`). There is no mail service behind the page, so
 * the form opens the visitor's own email app; with no address set, it points to the issue tracker instead.
 */
export const contactEmail = () => {
  const v = process.env.SCRAPTRON_CONTACT_EMAIL?.trim() ?? ''
  return /^[^\s@<>()",;:]+@[^\s@<>()",;:]+\.[^\s@<>()",;:]+$/.test(v) ? v : ''
}
