import { fireEvent, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createContainer } from '@/composition/container'
import { LocalDb } from '@/data/repositories/scraptron-repositories.local'
import { TasksScreen } from '@/features/tasks/components/tasks-screen'
import { renderApp } from '@/test/render-app'

// A phone: the board's media query matches.
const desktop = window.matchMedia
beforeEach(() => {
  window.matchMedia = (query: string) =>
    ({ matches: query.includes('max-width: 639px'), media: query, onchange: null, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, dispatchEvent: () => false }) as MediaQueryList
})
afterEach(() => {
  window.matchMedia = desktop
})

async function seeded() {
  const db = new LocalDb()
  const c = createContainer({ mode: 'local', db })
  const p = await c.projects.create({ name: 'MyApp', repo_url: '~/code/myapp' })
  if (!p.ok) throw new Error('setup')
  const login = await c.tasks.create({ project_id: p.value.id, title: 'Login' })
  await c.tasks.create({ project_id: p.value.id, title: 'Deploy' })
  if (login.ok) await c.tasks.update(login.value.id, { status: 'review' })
  return db
}

describe('The board on a phone', () => {
  it('shows one column at a time, picked with tabs or a swipe', async () => {
    const user = userEvent.setup()
    renderApp(<TasksScreen />, { db: await seeded() })
    const tabs = await screen.findByRole('tablist', { name: 'Columns' })
    // The first column with cards is shown, alone.
    expect(within(tabs).getByRole('tab', { selected: true })).toHaveTextContent('To do')
    expect(screen.getAllByRole('region', { name: /^(To do|Review|Done)$/ })).toHaveLength(1)
    expect(screen.getByText('Deploy')).toBeInTheDocument()

    await user.click(within(tabs).getByRole('tab', { name: /^Review/ }))
    expect(screen.getByRole('region', { name: 'Review' })).toBeInTheDocument()
    expect(screen.getByText('Login')).toBeInTheDocument()
    expect(screen.queryByText('Deploy')).not.toBeInTheDocument()

    // A swipe to the left shows the next column, to the right the one before.
    const panel = screen.getByRole('tabpanel')
    fireEvent.touchStart(panel, { touches: [{ clientX: 300, clientY: 300 }] })
    fireEvent.touchEnd(panel, { changedTouches: [{ clientX: 100, clientY: 310 }] })
    expect(within(tabs).getByRole('tab', { selected: true })).toHaveTextContent('Done')
    fireEvent.touchStart(panel, { touches: [{ clientX: 100, clientY: 300 }] })
    fireEvent.touchEnd(panel, { changedTouches: [{ clientX: 300, clientY: 300 }] })
    expect(within(tabs).getByRole('tab', { selected: true })).toHaveTextContent('Review')
    // Scrolling up and down is not a swipe.
    fireEvent.touchStart(panel, { touches: [{ clientX: 200, clientY: 500 }] })
    fireEvent.touchEnd(panel, { changedTouches: [{ clientX: 120, clientY: 200 }] })
    expect(within(tabs).getByRole('tab', { selected: true })).toHaveTextContent('Review')
  })

  it('shows the list as a list, not a table', async () => {
    const user = userEvent.setup()
    renderApp(<TasksScreen />, { db: await seeded() })
    await user.click(await screen.findByRole('button', { name: /List/ }))
    const list = await screen.findByRole('list', { name: 'List' })
    expect(within(list).getByRole('button', { name: /^Login/ })).toBeInTheDocument()
    expect(screen.queryByRole('table')).not.toBeInTheDocument()
  })
})
