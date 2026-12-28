import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AppRoutes } from '@/app/app'
import { createContainer } from '@/composition/container'
import { LocalDb, type LocalSessionRepository } from '@/data/repositories/scraptron-repositories.local'
import { choose } from '@/test/choose'
import { renderApp } from '@/test/render-app'

/** A project with a chat of yours with Sara, and one a teammate has with Omar on another machine. */
async function company() {
  const db = new LocalDb()
  const container = createContainer({ mode: 'local', db })
  const p = await container.projects.create({ name: 'Storefront', repo_url: '~/code/shop' })
  const other = await container.projects.create({ name: 'Docs', repo_url: '~/code/docs' })
  const sara = await container.agents.create({ name: 'backend-dev', display_name: 'Sara' })
  const omar = await container.agents.create({ name: 'writer', display_name: 'Omar' })
  if (!p.ok || !other.ok || !sara.ok || !omar.ok) throw new Error('setup')
  const say = async (agent_id: string, project_id: string, prompt: string) => {
    const s = await container.sessions.start({ agent_id, project_id, prompt })
    if (!s.ok) throw new Error('chat')
    return s.value.id
  }
  const mine = await say(sara.value.id, p.value.id, 'Fix the cart')
  const theirs = await say(omar.value.id, p.value.id, 'Write the guide')
  await say(sara.value.id, other.value.id, 'Somewhere else')
  const all = (container.sessions as LocalSessionRepository).sessions
  Object.assign(all.find((s) => s.id === mine)!, { status: 'idle', worker_id: 'w1', worker_name: 'MacBook' })
  Object.assign(all.find((s) => s.id === theirs)!, { status: 'failed', user_id: 'u2', user_name: 'Lina', worker_id: 'w2', worker_name: 'Studio', origin: 'auto' })
  return { db, container, project: p.value.id, mine }
}
const names = () => within(screen.getByRole('tabpanel')).getAllByRole('listitem').map((x) => within(x).getByRole('link').textContent)

describe('A project’s chats', () => {
  beforeEach(() => localStorage.clear())

  it('shows everyone’s, and narrows them by agent, person, worker, status and words', async () => {
    const user = userEvent.setup()
    const c = await company()
    renderApp(<AppRoutes />, { ...c, route: `/projects/${c.project}` })
    const panel = within(await screen.findByRole('tabpanel', {}, { timeout: 4000 }))
    expect(await panel.findByRole('link', { name: /Write the guide.*Omar · Lina · Studio/ })).toBeInTheDocument()
    expect(panel.getByRole('link', { name: /Fix the cart.*Sara · You · MacBook/ })).toHaveAttribute('href', `/chat/${c.mine}`)
    expect(names()).toHaveLength(2)

    for (const [box, pick, left] of [['Agent', 'Sara', /Fix the cart/], ['Person', 'Lina', /Write the guide/], ['Worker', 'MacBook', /Fix the cart/], ['Status', 'Failed', /Write the guide/]] as const) {
      await choose(user, panel.getByRole('combobox', { name: box }), pick)
      await waitFor(() => expect(names()).toEqual([expect.stringMatching(left)]))
      await choose(user, panel.getByRole('combobox', { name: box }), { Agent: 'Any agent', Person: 'Anyone', Worker: 'Any worker', Status: 'Any status' }[box])
      await waitFor(() => expect(names()).toHaveLength(2))
    }
    await user.type(panel.getByRole('searchbox', { name: "Search this project's chats" }), 'nothing like it')
    await user.click(await panel.findByRole('button', { name: 'Clear the filters' }))
    await waitFor(() => expect(names()).toHaveLength(2))
    expect(panel.getByRole('link', { name: 'New chat' })).toHaveAttribute('href', `/?project=${c.project}`)
  })
})

describe('An assistant’s chat', () => {
  it('shows its name without its person’s id', async () => {
    const c = await company()
    const all = (c.container.sessions as LocalSessionRepository).sessions
    Object.assign(all.find((s) => s.id === c.mine)!, { agent_id: 'sm', agent_name: 'scrum-master-c6b13772c47040d080150423b9b03b19' })
    renderApp(<AppRoutes />, { ...c, route: `/projects/${c.project}` })
    const panel = within(await screen.findByRole('tabpanel', {}, { timeout: 4000 }))
    expect(await panel.findByRole('link', { name: /Fix the cart.*Scrum master · You/ })).toBeInTheDocument()
  })
})

describe('On a phone', () => {
  const was = window.matchMedia
  beforeEach(() => {
    localStorage.clear()
    window.matchMedia = vi.fn((query: string) => ({ matches: /max-width/.test(query), media: query, addEventListener() {}, removeEventListener() {} }) as unknown as MediaQueryList)
  })
  afterEach(() => { window.matchMedia = was })

  it('a chat’s name and actions sit in the top bar', async () => {
    const c = await company()
    renderApp(<AppRoutes />, { ...c, route: `/chat/${c.mine}` })
    const bar = within(screen.getByRole('button', { name: 'Open menu' }).closest('header')!)
    expect(await bar.findByRole('heading', { name: 'Fix the cart' }, { timeout: 4000 })).toBeInTheDocument()
    expect(bar.getByRole('link', { name: 'New chat' })).toBeInTheDocument()
    expect(within(screen.getByRole('main')).queryByRole('heading', { name: 'Fix the cart' })).not.toBeInTheDocument()
  })

  it('pickers open as a sheet that a tap beside it closes, without the keyboard coming up', async () => {
    const user = userEvent.setup()
    const c = await company()
    renderApp(<AppRoutes />, { ...c, route: '/' })
    const agent = await screen.findByRole('combobox', { name: 'Agent' }, { timeout: 4000 })
    await user.click(agent)
    const list = screen.getByRole('listbox', { name: 'Agent' })
    expect(list).toHaveFocus()
    await user.click(list.closest('.scraptron-sheet')!.previousElementSibling!)
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument()
    expect(agent).toHaveFocus()
    await user.click(agent)
    await user.click(screen.getByRole('option', { name: 'Omar' }))
    expect(agent).toHaveTextContent('Omar')
  })
})
