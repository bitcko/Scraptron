/**
 * Addresses the landing page needs, read when the site is built (it is static): build it with the values of
 * the place it will be published.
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
  'Run a company of AI coding agents on your own machines. Claude Code, Codex, Gemini CLI or local models plan, build and hand you branches to review.'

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

/** Where scraptron.com's own contact form goes: the hosted app, where admins answer it (Demo requests). */
export const OWN_CONTACT_API = 'https://app.scraptron.com/api/contact'

/**
 * The Scraptron server's contact endpoint (`SCRAPTRON_CONTACT_API`, e.g. https://app.example.com/api/contact).
 * The visitor's browser posts the form there (the server must have this site as `SCRAPTRON_SITE_URL`), and the
 * server emails it (Amazon SES); without it, the form falls back to the visitor's own email app. Unset at
 * scraptron.com, it is Scraptron's own hosted app; elsewhere empty.
 */
export const contactApi = () => httpUrl(process.env.SCRAPTRON_CONTACT_API, /^https:\/\/(www\.)?scraptron\.com$/.test(siteUrl()) ? OWN_CONTACT_API : '')

/** Scraptron's own reCAPTCHA v3 site key (public; Google Cloud project scraptron-recaptcha, domain scraptron.com). */
export const OWN_RECAPTCHA_SITE_KEY = '6LfyY0cuAAAAAN0jDOAMlpG-RanDJSqa8psUCxkw'

/**
 * The reCAPTCHA v3 site key for the contact form (`SCRAPTRON_RECAPTCHA_SITE_KEY`), or Scraptron's own when this
 * page is published at scraptron.com. It is public: it goes into the page, which asks Google for a token on
 * sending. The Scraptron server checks the token with the secret key (`SCRAPTRON_RECAPTCHA_SECRET`). Empty: no
 * reCAPTCHA. Only key-shaped values are taken (it goes in a URL).
 */
export const recaptchaSiteKey = () => {
  const v = process.env.SCRAPTRON_RECAPTCHA_SITE_KEY?.trim() ?? ''
  if (/^[A-Za-z0-9_-]{20,100}$/.test(v)) return v
  return /^https:\/\/(www\.)?scraptron\.com$/.test(siteUrl()) ? OWN_RECAPTCHA_SITE_KEY : ''
}

/**
 * Where the contact form's email goes (`SCRAPTRON_CONTACT_EMAIL`). Without `contactApi`, or when sending
 * through it fails, the form opens the visitor's own email app with this address filled in.
 */
export const contactEmail = () => {
  const v = process.env.SCRAPTRON_CONTACT_EMAIL?.trim() ?? ''
  return /^[^\s@<>()",;:]+@[^\s@<>()",;:]+\.[^\s@<>()",;:]+$/.test(v) ? v : ''
}
