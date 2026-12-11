import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { WorkersScreen } from '@/features/workers/workers-screen'
import { DashboardScreen } from '@/features/dashboard/components/dashboard-screen'
import { GUIDE_DOCS } from '@/features/shared/guides'
import { renderApp } from '@/test/render-app'
import en from '@/i18n/messages/en.json'

/** The landing site's docs pages, by slug (`get-started/install`). */
const docPages = Object.keys(import.meta.glob('../../../../../landing/content/docs/**/*.md', { query: '?raw' }))
  .map((p) => p.replace(/^.*\/content\/docs\//, '').replace(/\.md$/, ''))

describe('Quick guides', () => {
  it('shows a tip on the Workers ?, then its guide with the docs link, and closes on Escape', async () => {
    const user = userEvent.setup()
    renderApp(<WorkersScreen />)
    const help = await screen.findByRole('button', { name: 'Quick guide: Workers' })
    await user.hover(help)
    expect(await screen.findByRole('tooltip')).toHaveTextContent(/machines that run your agents/)
    await user.click(help)
    const guide = await screen.findByRole('dialog', { name: 'Quick guide: Workers' })
    expect(help).toHaveAttribute('aria-expanded', 'true')
    expect(within(guide).getAllByRole('listitem').length).toBeGreaterThanOrEqual(4)
    expect(within(guide).getByText(/Sign in with another account adds/)).toBeInTheDocument()
    expect(within(guide).getByRole('link', { name: /Read more in the docs/ })).toHaveAttribute('href', 'https://scraptron.com/docs/get-started/second-machine')
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('dialog', { name: 'Quick guide: Workers' })).not.toBeInTheDocument()
    expect(help).toHaveFocus()
  })

  it('is on other pages too, and a press outside closes it', async () => {
    const user = userEvent.setup()
    renderApp(<DashboardScreen />)
    await user.click(await screen.findByRole('button', { name: 'Quick guide: Dashboard' }))
    expect(await screen.findByRole('dialog', { name: 'Quick guide: Dashboard' })).toBeInTheDocument()
    await user.click(document.body)
    expect(screen.queryByRole('dialog', { name: 'Quick guide: Dashboard' })).not.toBeInTheDocument()
  })

  it('has words for every page, and each docs link is a page the docs have', () => {
    expect(docPages.length).toBeGreaterThan(5)
    const pages = en.Guides.pages as Record<string, { title: string; tip: string; steps: string[] }>
    expect(Object.keys(pages).sort()).toEqual(Object.keys(GUIDE_DOCS).sort())
    for (const [page, slug] of Object.entries(GUIDE_DOCS)) {
      expect(pages[page]!.tip, page).toBeTruthy()
      expect(pages[page]!.steps.length, page).toBeGreaterThanOrEqual(2)
      if (slug) expect(docPages, slug).toContain(slug)
    }
  })
})
