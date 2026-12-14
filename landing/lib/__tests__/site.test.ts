import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { FOOTER_NAV, MENU_GROUPS, PAGES, SITE_NAV } from '../nav'
import { REASONS, reasonFrom } from '../contact'
import { detailPage } from '../details'
import { OWN_ANALYTICS_ID, OWN_CONTACT_API, OWN_RECAPTCHA_SITE_KEY, analyticsId, contactApi, contactEmail, recaptchaSiteKey } from '../site'
import { CONNECT_APPS, connectApp, connectCommand } from '../tools'

describe('site pages and links', () => {
  it('links every new page from the header and the footer', () => {
    for (const page of [PAGES.how, PAGES.contact]) {
      expect(SITE_NAV.some((l) => l.href === page)).toBe(true)
      expect(FOOTER_NAV.some((l) => l.href === page)).toBe(true)
    }
  })

  it('has a page for every link', () => {
    for (const l of [...SITE_NAV, ...FOOTER_NAV, ...MENU_GROUPS.flatMap((g) => g.links)]) {
      const path = l.href.split(/[?#]/)[0]!
      const file = path === '/' ? 'page.tsx' : `${path.slice(1)}/page.tsx`
      expect(existsSync(join(import.meta.dirname, '../../app', file)), l.href).toBe(true)
    }
  })

  it('takes the reCAPTCHA site key only when it looks like one', () => {
    const was = process.env.SCRAPTRON_RECAPTCHA_SITE_KEY
    const site = process.env.SCRAPTRON_SITE_URL
    try {
      process.env.SCRAPTRON_RECAPTCHA_SITE_KEY = ' 6LcTestKeyTestKeyTestKeyTestKey '
      expect(recaptchaSiteKey()).toBe('6LcTestKeyTestKeyTestKeyTestKey')
      process.env.SCRAPTRON_RECAPTCHA_SITE_KEY = 'x&onload=alert(1)aaaaaaaaaaaaaa'
      expect(recaptchaSiteKey()).toBe('')
      delete process.env.SCRAPTRON_RECAPTCHA_SITE_KEY
      expect(recaptchaSiteKey()).toBe('')
      process.env.SCRAPTRON_SITE_URL = 'https://scraptron.com'
      expect(recaptchaSiteKey()).toBe(OWN_RECAPTCHA_SITE_KEY)
      process.env.SCRAPTRON_SITE_URL = 'https://example.com'
      expect(recaptchaSiteKey()).toBe('')
    } finally {
      if (was === undefined) delete process.env.SCRAPTRON_RECAPTCHA_SITE_KEY
      else process.env.SCRAPTRON_RECAPTCHA_SITE_KEY = was
      if (site === undefined) delete process.env.SCRAPTRON_SITE_URL
      else process.env.SCRAPTRON_SITE_URL = site
    }
  })

  it('takes the contact address only when it looks like one', () => {
    const was = process.env.SCRAPTRON_CONTACT_EMAIL
    try {
      process.env.SCRAPTRON_CONTACT_EMAIL = ' hello@example.com '
      expect(contactEmail()).toBe('hello@example.com')
      for (const bad of ['', 'hello', 'a@b', 'x@y.z?cc=evil@example.com', 'a b@example.com']) {
        process.env.SCRAPTRON_CONTACT_EMAIL = bad
        expect(contactEmail()).toBe('')
      }
      delete process.env.SCRAPTRON_CONTACT_EMAIL
      expect(contactEmail()).toBe('')
    } finally {
      if (was === undefined) delete process.env.SCRAPTRON_CONTACT_EMAIL
      else process.env.SCRAPTRON_CONTACT_EMAIL = was
    }
  })
})

describe('the self-hosted plan', () => {
  it('is linked from the header and the footer, with a way to ask for a private install', () => {
    expect(SITE_NAV.some((l) => l.href === PAGES.selfHosted)).toBe(true)
    expect(FOOTER_NAV.some((l) => l.href === PAGES.selfHosted)).toBe(true)
    expect(FOOTER_NAV.some((l) => l.href === `${PAGES.contact}?reason=install`)).toBe(true)
    expect(REASONS.map((r) => r.id)).toContain('install')
    expect(reasonFrom('install')).toBe('install')
  })

  it('names the licences, says the rest is a plan, and ends with its own question', () => {
    const page = detailPage(PAGES.selfHosted)
    expect(page.sections.map((s) => s.title)).toEqual(['Why self-hosted', 'The plan', 'For organizations'])
    expect(page.sections[1]!.intro).toMatch(/not a promise/)
    expect(page.sections[1]!.items[0]!.text).toMatch(/Apache-2\.0.*AGPL-3\.0/)
    expect(page.closing?.title).toMatch(/\?$/)
  })
})

describe('the enterprise page', () => {
  it('is linked from the header and the footer', () => {
    expect(SITE_NAV.some((l) => l.href === PAGES.enterprise)).toBe(true)
    expect(FOOTER_NAV.some((l) => l.href === PAGES.enterprise)).toBe(true)
  })

  it('keeps what isn’t built under "On the roadmap", apart from what exists today', () => {
    const page = detailPage(PAGES.enterprise)
    const today = page.sections.find((s) => s.title === 'What you get today')!
    const roadmap = page.sections.find((s) => s.title === 'On the roadmap')!
    for (const planned of ['Single sign-on', 'Audit log export', 'Policies on the worker']) {
      expect(roadmap.items.map((i) => i.title)).toContain(planned)
      expect(JSON.stringify(today)).not.toMatch(new RegExp(planned, 'i'))
    }
    expect(JSON.stringify(today)).not.toMatch(/SSO|OIDC|SAML|audit/i)
  })

  it('ends by asking to plan a private install', () => {
    expect(detailPage(PAGES.enterprise).closing?.actions?.[0]).toEqual({ href: `${PAGES.contact}?reason=install`, label: 'Plan a private install' })
  })
})

describe('connect an app', () => {
  it('offers every app scraptron connect knows, with what it changes', () => {
    // The same names, in the same order, as `App::id` in the server's `src/connect.rs`.
    const rust = readFileSync(join(import.meta.dirname, '../../../src/connect.rs'), 'utf8')
    const names = [...rust.matchAll(/App::\w+ => "([a-z-]+)",/g)].map((m) => m[1])
    expect(CONNECT_APPS.map((a) => a.id)).toEqual(names.slice(0, CONNECT_APPS.length))
    expect(CONNECT_APPS.map((a) => a.id)).toEqual(['claude', 'codex', 'gemini', 'claude-desktop', 'cursor', 'vscode'])
    for (const a of CONNECT_APPS) expect(a.how).toMatch(/\.$/)
    expect(connectCommand('cursor')).toBe('scraptron connect cursor')
    expect(connectApp('nope')).toBe(CONNECT_APPS[0])
  })
})

describe('google analytics', () => {
  it('loads only at scraptron.com or with a G- id set', () => {
    const was = { site: process.env.SCRAPTRON_SITE_URL, ga: process.env.SCRAPTRON_GA_ID }
    const set = (k: 'SCRAPTRON_SITE_URL' | 'SCRAPTRON_GA_ID', v: string | undefined) => {
      if (v === undefined) delete process.env[k]
      else process.env[k] = v
    }
    try {
      set('SCRAPTRON_GA_ID', undefined)
      set('SCRAPTRON_SITE_URL', undefined)
      expect(analyticsId()).toBe('')
      set('SCRAPTRON_SITE_URL', 'https://example.com')
      expect(analyticsId()).toBe('')
      set('SCRAPTRON_SITE_URL', 'https://scraptron.com.evil.example')
      expect(analyticsId()).toBe('')
      set('SCRAPTRON_SITE_URL', 'https://scraptron.com/')
      expect(analyticsId()).toBe(OWN_ANALYTICS_ID)
      set('SCRAPTRON_SITE_URL', 'https://example.com')
      set('SCRAPTRON_GA_ID', ' G-ABC123 ')
      expect(analyticsId()).toBe('G-ABC123')
      set('SCRAPTRON_GA_ID', "G-1');alert(1)//")
      expect(analyticsId()).toBe('')
    } finally {
      set('SCRAPTRON_SITE_URL', was.site)
      set('SCRAPTRON_GA_ID', was.ga)
    }
  })
})

describe('contact form endpoint', () => {
  it('is app.scraptron.com at scraptron.com, the setting when given, and off elsewhere', () => {
    const was = { site: process.env.SCRAPTRON_SITE_URL, api: process.env.SCRAPTRON_CONTACT_API }
    const set = (k: 'SCRAPTRON_SITE_URL' | 'SCRAPTRON_CONTACT_API', v: string | undefined) => {
      if (v === undefined) delete process.env[k]
      else process.env[k] = v
    }
    try {
      set('SCRAPTRON_CONTACT_API', undefined)
      set('SCRAPTRON_SITE_URL', undefined)
      expect(contactApi()).toBe('')
      set('SCRAPTRON_SITE_URL', 'https://scraptron.com')
      expect(contactApi()).toBe(OWN_CONTACT_API)
      set('SCRAPTRON_CONTACT_API', 'https://app.example.com/api/contact')
      expect(contactApi()).toBe('https://app.example.com/api/contact')
      set('SCRAPTRON_SITE_URL', 'https://example.com')
      set('SCRAPTRON_CONTACT_API', undefined)
      expect(contactApi()).toBe('')
    } finally {
      set('SCRAPTRON_SITE_URL', was.site)
      set('SCRAPTRON_CONTACT_API', was.api)
    }
  })
})
