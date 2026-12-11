import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { createContainer } from '@/composition/container'
import type { LocalLiveEvents } from '@/data/http/event-stream'
import { LocalDb } from '@/data/repositories/scraptron-repositories.local'
import type { Task, TaskInput } from '@/domain/models'
import { TasksScreen } from '@/features/tasks/components/tasks-screen'
import { boardCollision, dropTarget, placedAt } from '@/features/tasks/use-board'
import { renderApp } from '@/test/render-app'
import { choose } from '@/test/choose'

async function board(limits: Record<string, number> = {}) {
  const db = new LocalDb()
  const c = createContainer({ mode: 'local', db })
  const p = await c.projects.create({ name: 'MyApp', repo_url: '~/code/myapp', wip_limits: limits })
  const a = await c.agents.create({ name: 'backend-dev', display_name: 'Sara' })
  if (!p.ok || !a.ok) throw new Error('setup')
  const cards: [string, TaskInput][] = [['Login', { assignee_id: a.value.id, labels: ['api'] }], ['Signup', { assignee_id: a.value.id }], ['Docs', {}]]
  for (const [title, extra] of cards) await c.tasks.create({ project_id: p.value.id, title, ...extra })
  return { db, project: p.value, sara: a.value }
}

/** Moves one card the way the board offers besides dragging: select it, then the bar's "Move to…". */
async function moveOne(user: ReturnType<typeof userEvent.setup>, title: string, to: string) {
  await user.click(screen.getByRole('checkbox', { name: `Select ${title}` }))
  await choose(user, within(screen.getByRole('toolbar', { name: 'Selected cards' })).getByRole('combobox', { name: 'Move to…' }), to)
}

const card = (column: string, title: string) => within(screen.getByRole('region', { name: column })).getByRole('button', { name: new RegExp(`^${title}`) })

describe('Dropping a card', () => {
  const t = (id: string, status: Task['status'], position: number) => ({ id, status, position, created_at: '' }) as Task
  const tasks = [t('a', 'approved', 0), t('b', 'approved', 1), t('c', 'approved', 2), t('r', 'review', 0)]
  it('takes the place of the card it is dropped on, in its column or another', () => {
    expect(dropTarget(tasks, 'c', 'a')).toMatchObject({ status: 'approved', place: { before: undefined, after: 'a' } })
    expect(dropTarget(tasks, 'a', 'c')).toMatchObject({ status: 'approved', place: { before: 'c', after: undefined } })
    expect(dropTarget(tasks, 'a', 'b')).toMatchObject({ status: 'approved', place: { before: 'b', after: 'c' } })
    expect(dropTarget(tasks, 'b', 'r')).toMatchObject({ status: 'review', place: { before: undefined, after: 'r' } })
    expect(dropTarget(tasks, 'b', 'col:review')).toMatchObject({ status: 'review', place: { before: 'r', after: undefined } })
    expect(dropTarget(tasks, 'a', 'a')).toBeNull()
    expect(dropTarget(tasks, 'a', 'col:nowhere')).toMatchObject({ status: 'nowhere' })
  })
  it('lands in the column under the pointer, even an empty column as tall as the longest one', () => {
    // Columns stretch to the tallest one (a long backlog), so an empty column's bottom corners are far away.
    const rect = (left: number, top: number, width: number, height: number) => ({ left, top, width, height, right: left + width, bottom: top + height })
    const rects = new Map<string, ReturnType<typeof rect>>([
      ['col:approved', rect(680, 498, 192, 4162)],
      ['a', rect(689, 551, 174, 192)],
      ['col:queued', rect(884, 498, 192, 4162)],
      ['col:review', rect(1088, 498, 192, 4162)],
      ['r', rect(1097, 551, 174, 192)],
    ])
    const hit = (x: number, y: number) =>
      boardCollision({
        active: { id: 'a' },
        collisionRect: rect(x - 87, y - 30, 174, 192),
        droppableRects: rects,
        droppableContainers: [...rects.keys()].map((id) => ({ id })),
        pointerCoordinates: { x, y },
      } as unknown as Parameters<typeof boardCollision>[0])[0]?.id
    expect(hit(980, 600)).toBe('col:queued')
    expect(hit(1180, 600)).toBe('r')
    expect(hit(1180, 2000)).toBe('col:review')
    // No pointer (the keyboard): the nearest corners, as before.
    expect(boardCollision({ active: { id: 'a' }, collisionRect: rect(1097, 551, 174, 192), droppableRects: rects, droppableContainers: [...rects.keys()].map((id) => ({ id })), pointerCoordinates: null } as unknown as Parameters<typeof boardCollision>[0])[0]?.id).toBe('r')
  })
  it('shows a dropped card between its new neighbours right away', () => {
    expect(placedAt(tasks, { before: 'a', after: 'b' })).toBe(0.5)
    expect(placedAt(tasks, { before: 'c' })).toBe(3)
    expect(placedAt(tasks, { after: 'a' })).toBe(-1)
    expect(placedAt(tasks, {})).toBe(0)
  })
})

describe('The Kanban board', () => {
  it('adds cards from a column, filters them, and keeps finished columns folded', async () => {
    const { db } = await board()
    const user = userEvent.setup()
    renderApp(<TasksScreen />, { db })
    expect(await screen.findByRole('region', { name: 'Backlog' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Unfold Done' })).toBeInTheDocument()

    // Quick add: Enter adds it on top and keeps the box open for the next one.
    await user.click(screen.getByRole('button', { name: 'Add a card to To do' }))
    const box = within(screen.getByRole('region', { name: 'To do' })).getByRole('textbox', { name: 'Add a card to To do' })
    await user.type(box, 'Write the README{Enter}')
    await waitFor(() => expect(db.tasks.some((x) => x.title === 'Write the README')).toBe(true))
    expect(box).toHaveValue('')
    const titles = () => within(screen.getByRole('region', { name: 'To do' })).getAllByRole('article').map((a) => a.textContent ?? '')
    await waitFor(() => expect(titles()[0]).toContain('Write the README'))

    // Filters live in the address and narrow every column.
    await user.type(screen.getByRole('searchbox', { name: 'Search cards' }), 'sign')
    await waitFor(() => expect(titles()).toHaveLength(1))
    expect(screen.getByText(/^1 of \d+ cards matches$/)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: /Clear filters/ }))
    await choose(user, screen.getByRole('combobox', { name: 'Label' }), 'api')
    await waitFor(() => expect(titles()).toHaveLength(1))
    expect(titles()[0]).toContain('Login')
    await user.click(screen.getByRole('button', { name: /Clear filters/ }))

    // Rows by agent.
    await choose(user, screen.getByRole('combobox', { name: 'Rows' }), 'By agent')
    expect(await screen.findByRole('region', { name: 'Sara' })).toBeInTheDocument()
    expect(screen.getByRole('region', { name: 'Unassigned' })).toBeInTheDocument()
  })

  it('moves several cards at once, and asks what to change when work goes back', async () => {
    const { db } = await board()
    const user = userEvent.setup()
    renderApp(<TasksScreen />, { db })
    await user.click(await screen.findByRole('checkbox', { name: 'Select Login' }))
    await user.click(screen.getByRole('checkbox', { name: 'Select Signup' }))
    const bar = screen.getByRole('toolbar', { name: 'Selected cards' })
    expect(within(bar).getByText('2 cards selected')).toBeInTheDocument()
    await choose(user, within(bar).getByRole('combobox', { name: 'Move to…' }), 'Review')
    await waitFor(() => expect(db.tasks.filter((x) => x.status === 'review')).toHaveLength(2))
    expect(screen.queryByRole('toolbar', { name: 'Selected cards' })).not.toBeInTheDocument()

    // Cards carry no status select: they move by dragging or from the bar.
    await waitFor(() => expect(card('Review', 'Login')).toBeInTheDocument())
    expect(within(card('Review', 'Login').closest('article') as HTMLElement).queryByRole('combobox')).not.toBeInTheDocument()

    // Review → Running sends it back with a comment.
    await moveOne(user, 'Login', 'Running')
    const ask = await screen.findByRole('dialog', { name: 'Send back "Login"' })
    await user.click(within(ask).getByRole('button', { name: 'Send back' }))
    expect(within(ask).getByText('Say what to change.')).toBeInTheDocument()
    await user.type(within(ask).getByLabelText('What should change?'), 'Handle a locked account.')
    await user.click(within(ask).getByRole('button', { name: 'Send back' }))
    expect(await screen.findByText('Sent back to its chat with your comment.')).toBeInTheDocument()
    expect(db.tasks.find((x) => x.title === 'Login')!.status).toBe('running')
  })

  it('shows a column limit and refuses a card past it', async () => {
    const { db } = await board({ running: 1 })
    const user = userEvent.setup()
    renderApp(<TasksScreen />, { db })
    const running = await screen.findByRole('region', { name: 'Running' })
    expect(within(running).getByText('0 of 1')).toBeInTheDocument()
    expect(card('To do', 'Login')).toBeInTheDocument()
    await moveOne(user, 'Login', 'Running')
    await waitFor(() => expect(within(screen.getByRole('region', { name: 'Running' })).getByText('1 of 1')).toBeInTheDocument())
    await moveOne(user, 'Signup', 'Running')
    expect(await screen.findByText('Running is full (1 of 1). Finish or move a card out first.')).toBeInTheDocument()
    expect(db.tasks.find((x) => x.title === 'Signup')!.status).toBe('approved')
  })

  it('shows the same cards as a list', async () => {
    const { db } = await board()
    const user = userEvent.setup()
    renderApp(<TasksScreen />, { db })
    await user.click(await screen.findByRole('button', { name: /List/ }))
    const table = screen.getByRole('table')
    await user.click(within(table).getByRole('button', { name: 'Title' }))
    const rows = within(table).getAllByRole('row').slice(1).map((r) => r.textContent ?? '')
    expect(rows.map((r) => r.split('Task')[0])).toEqual(['Docs', 'Login', 'Signup'])
  })
})

describe('A board kept fresh by live events', () => {
  it('follows a plan decided elsewhere: its stories move to the backlog', async () => {
    const { db } = await board()
    const r = renderApp(<TasksScreen />, { db })
    await waitFor(() => expect(card('To do', 'Docs')).toBeInTheDocument())
    // Decided in another tab or by another person: only the plan's live event says so.
    db.tasks.find((x) => x.title === 'Docs')!.status = 'backlog'
    ;(r.container.live as unknown as LocalLiveEvents).emit({ type: 'plan', plan_id: 'p1' } as never)
    await waitFor(() => expect(card('Backlog', 'Docs')).toBeInTheDocument())
  })
})
