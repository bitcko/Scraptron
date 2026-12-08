import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { ContactForm } from '../contact/contact-form'
import { FlowExplorer } from '../how-it-works/flow-explorer'
import { QueueChart } from '../how-it-works/queue-chart'
import { SiteFooter, SiteHeader, TestingNote } from '../site-chrome'
import { MobileMenu } from '../mobile-menu'
import config from '../../next.config'

const html = (node: React.ReactElement) => renderToStaticMarkup(node)

describe('site header, footer and testing note', () => {
  it('links the new pages, marks the current one, and has no link into the app', () => {
    const h = html(<SiteHeader current="/contact" />)
    expect(h).toContain('href="/how-it-works"')
    expect(h).not.toContain('href="/status"')
    expect(h).toMatch(/href="\/contact" aria-current="page"/)
    expect(h).not.toMatch(/Open Scraptron|localhost:4780/)
  })

  it('says the project is in early access and open source, with no status page', () => {
    expect(html(<TestingNote />)).toMatch(/Early access · open source · self-hosted/)
    expect(html(<TestingNote />)).not.toContain('/status')
    expect(html(<TestingNote />)).not.toMatch(/personal/i)
    const f = html(<SiteFooter />)
    for (const href of ['/', '/how-it-works', '/how-it-works#board', '/how-it-works#tools', '/security', '/install', '/contact']) expect(f).toContain(`href="${href}"`)
  })
})

describe('menu on narrow screens', () => {
  it('starts closed, with a button that says what it opens', () => {
    const h = html(<MobileMenu current="/security" />)
    expect(h).toMatch(/<button[^>]*aria-expanded="false"[^>]*>.*Menu<\/button>/)
    expect(h).toMatch(/<nav[^>]*aria-label="Menu" hidden=""/)
  })

  it('groups every page, marks the current one and ends with Install', () => {
    const h = html(<MobileMenu current="/security" />)
    for (const g of ['Product', 'The project']) expect(h).toContain(`<p>${g}</p>`)
    for (const href of ['/', '/how-it-works', '/security', '/install', '/docs', '/self-hosted', '/enterprise', '/contact']) expect(h).toContain(`href="${href}"`)
    expect(h).toMatch(/href="\/security" aria-current="page"/)
    expect(h).toMatch(/class="btn btn-primary menu-cta" href="\/install">Install Scraptron/)
  })
})

describe('how it works', () => {
  it('sends the old Board and Your tools addresses to their sections, and the old status page home', async () => {
    expect(await config.redirects!()).toEqual([
      { source: '/board', destination: '/how-it-works#board', permanent: true },
      { source: '/tools', destination: '/how-it-works#tools', permanent: true },
      { source: '/status', destination: '/', permanent: false },
    ])
  })

  it('shows the delivery flow first, at its first step, with play controls', () => {
    const h = html(<FlowExplorer />)
    expect(h).toContain('From a goal to merged work')
    expect(h).toContain('From a backlog to sprints')
    expect(h).toContain('Step 1 of 8')
    expect(h).toContain('>Play<')
    for (const g of ['You decide', 'Agents work', 'Scraptron and your machines']) expect(h).toContain(g)
    expect((h.match(/class="flow-node /g) ?? []).length).toBe(8)
    expect(h).toContain('Send back')
  })

  it('charts the queue with a legend, a headline and a table', () => {
    const h = html(<QueueChart />)
    expect(h).toMatch(/<b>\d+ steps<\/b> until all 8 tasks are done/)
    for (const s of ['Queued', 'Running', 'In review', 'Done']) expect(h).toContain(s)
    expect(h).toContain('Show the numbers as a table')
  })
})

describe('contact form', () => {
  it('has every field, with the reason from the address picked', () => {
    const h = html(<ContactForm to="hello@example.com" reason="install" />)
    for (const label of ['Your name', 'Email', 'Organization', 'What is it about?', 'Message']) expect(h).toContain(label)
    expect(h.match(/type="radio"/g)).toHaveLength(3)
    expect(h).not.toContain('<select')
    expect(h).toMatch(/checked="" value="install"/)
    expect(h).toContain('Write the email')
  })

  it('says so when no address is set', () => {
    const h = html(<ContactForm to="" reason="other" />)
    expect(h).toContain('Check my message')
    expect(h).toContain('isn’t set up on this site yet')
  })

  it('sends the message itself when the site can send email', () => {
    const h = html(<ContactForm to="hello@example.com" reason="demo" canSend />)
    expect(h).toContain('Send message')
    expect(h).toContain('goes straight to our team')
    expect(h).not.toContain('Write the email')
    expect(h).not.toContain('reCAPTCHA')
  })

  it('says reCAPTCHA protects it when the site has a key', () => {
    const h = html(<ContactForm to="" reason="demo" canSend recaptcha="6LcTestKeyTestKeyTestKeyTestKey" />)
    expect(h).toContain('protected by reCAPTCHA')
    expect(h).toContain('policies.google.com/privacy')
  })
})

describe('inside the app', () => {
  it('shows the first screen with tabs for the others', async () => {
    const { AppFrame } = await import('../app-frame')
    const h = html(<AppFrame />)
    expect(h).toMatch(/role="tablist"/)
    for (const label of ['Run agents', 'Approve plans', 'Review changes', 'Your machines']) expect(h).toContain(label)
    expect(h).toMatch(/aria-selected="true"[^>]*>Run agents</)
    expect(h).toContain('Message Ada')
  })

  it('has something to show on every tab', async () => {
    const { AppFrame } = await import('../app-frame')
    expect(html(<AppFrame initial="plan" />)).toContain('Approve plan')
    expect(html(<AppFrame initial="review" />)).toContain('src/auth/github.ts')
    expect(html(<AppFrame initial="machines" />)).toContain('build-box')
  })
})

describe('home page demos before their script loads', () => {
  const css = readFileSync(join(import.meta.dirname, '../landing.css'), 'utf8')
  const page = readFileSync(join(import.meta.dirname, '../page.tsx'), 'utf8')

  it('hold their space with a skeleton, so the page does not jump', () => {
    for (const [cls, id] of [['sessions', 'sessions'], ['diff', 'diff'], ['kanban', 'kanban']]) {
      // The panel starts empty on the server; the script fills it.
      expect(page).toMatch(new RegExp(`className="${cls}" id="${id}"[^>]*></(ul|div)>`))
      expect(css).toMatch(new RegExp(`\\.${cls}:empty \\{\\s*min-height: \\d+px;`))
    }
  })

  it('pulse only for people who did not ask for less motion', () => {
    expect(css).toMatch(/@media \(prefers-reduced-motion: no-preference\) \{\n {2}\.sessions:empty, \.diff:empty, \.kanban:empty \{ animation: skeleton-pulse/)
  })
})
