import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useLocation } from 'react-router-dom'
import { beforeEach, describe, expect, it } from 'vitest'
import { AppRoutes } from '@/app/app'
import { createContainer } from '@/composition/container'
import { LocalDb, type LocalSessionRepository } from '@/data/repositories/scraptron-repositories.local'
import { LocalPeople } from '@/data/repositories/people-repository.local'
import { renderApp } from '@/test/render-app'

function Address() {
  const { pathname, search, hash } = useLocation()
  return <output aria-label="address">{pathname + search + hash}</output>
}
const app = <><AppRoutes /><Address /></>
const address = () => screen.getByRole('status', { name: 'address' }).textContent
const menu = () => within(screen.getByRole('navigation', { name: 'Settings' }))

describe('Old addresses', () => {
  it.each([
    ['/overview', '/settings/overview'],
    ['/agents', '/settings/agents'],
    ['/agents/a1?project=p1', '/settings/agents/a1?project=p1'],
    ['/agents/a1?project=p1&chat=c1', '/chat/c1'],
    ['/teams', '/settings/teams'],
    ['/tools?tab=skills#x', '/settings/tools?tab=skills#x'],
    ['/workers', '/settings/workers'],
    ['/people', '/settings/people'],
    ['/demo-requests', '/settings/demo-requests'],
    ['/notifications', '/settings/notifications'],
    ['/account', '/settings/account'],
    ['/account/security', '/settings/security'],
    ['/settings', '/settings/account'],
    ['/settings/nothing-here', '/settings/account'],
  ])('%s leads to %s', async (from, to) => {
    renderApp(app, { route: from })
    await waitFor(() => expect(address()).toBe(to))
  })

  it('/usage leads to its page with the demo data', async () => {
    renderApp(app, { route: '/usage', demo: true })
    await waitFor(() => expect(address()).toBe('/settings/usage'))
  })
})

describe('Settings', () => {
  beforeEach(() => localStorage.clear())

  it('has a menu of its own, and goes back to where you were', async () => {
    const user = userEvent.setup()
    renderApp(app, { route: '/projects?q=shop' })
    await user.click(await screen.findByRole('link', { name: 'Settings' }))
    expect(menu().getAllByRole('link').map((x) => x.textContent!.trim())).toEqual(['Back to chats', 'Account', expect.stringMatching(/^Security/), 'Notifications', 'Appearance', 'Overview', 'Agents', 'Permissions', 'Teams', 'Tools', 'Usage', 'People', 'Workers'])
    // The chats give way to it.
    expect(screen.queryByRole('region', { name: 'Your chats' })).not.toBeInTheDocument()
    await user.click(menu().getByRole('link', { name: 'Teams' }))
    await waitFor(() => expect(address()).toBe('/settings/teams'))
    await user.click(menu().getByRole('link', { name: 'Back to chats' }))
    expect(address()).toBe('/projects?q=shop')
    expect(screen.getByRole('region', { name: 'Your chats' })).toBeInTheDocument()
  })

  it('shows People to admins only', async () => {
    const people = new LocalPeople()
    people.users[0]!.role = 'member'
    renderApp(app, { people, route: '/settings/account' })
    expect(menu().getByRole('link', { name: 'Workers' })).toBeInTheDocument()
    await waitFor(() => expect(menu().queryByRole('link', { name: 'People' })).not.toBeInTheDocument())
  })

  it('changes the theme', async () => {
    const user = userEvent.setup()
    renderApp(app, { route: '/settings/appearance' })
    await user.click(await screen.findByRole('radio', { name: 'Dark' }, { timeout: 4000 }))
    expect(document.documentElement).toHaveClass('dark')
    await user.click(screen.getByRole('radio', { name: 'Light' }))
    expect(document.documentElement).not.toHaveClass('dark')
  })

  it('an agent’s page lists its chats and starts a new one', async () => {
    const db = new LocalDb()
    const container = createContainer({ mode: 'local', db })
    const p = await container.projects.create({ name: 'Storefront', repo_url: '~/code/shop' })
    const a = await container.agents.create({ name: 'backend-dev', display_name: 'Sara' })
    if (!p.ok || !a.ok) throw new Error('setup')
    const s = await container.sessions.start({ agent_id: a.value.id, project_id: p.value.id, prompt: 'Fix the cart' })
    if (!s.ok) throw new Error('chat')
    expect((container.sessions as LocalSessionRepository).sessions).toHaveLength(1)
    renderApp(app, { db, container, route: `/settings/agents/${a.value.id}` })
    const main = within(screen.getByRole('main'))
    expect(await main.findByRole('link', { name: /Fix the cart/ }, { timeout: 4000 })).toHaveAttribute('href', `/chat/${s.value.id}`)
    expect(main.queryByRole('textbox', { name: 'Message' })).not.toBeInTheDocument()
    expect(main.getByRole('link', { name: 'Chat' })).toHaveAttribute('href', `/?agent=${a.value.id}`)
  })
})
