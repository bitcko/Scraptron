import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { LocalNotificationRepository } from '@/data/repositories/people-repository.local'
import type { Notification } from '@/domain/models'
import { NotificationBell } from '@/features/notifications/components/notification-bell'
import { NotificationsScreen } from '@/features/notifications/components/notifications-screen'
import { renderApp } from '@/test/render-app'
import { Route, Routes, useLocation } from 'react-router-dom'

const make = (over: Partial<Notification>): Notification => ({
  id: crypto.randomUUID(),
  kind: 'reply',
  title: 'Ada replied',
  body: '',
  link: '',
  session_id: null,
  project_id: null,
  agent_id: null,
  read_at: null,
  created_at: new Date().toISOString(),
  ...over,
})

function Where() {
  const l = useLocation()
  return <p>at {l.pathname + l.search}</p>
}

const page = (notifications: LocalNotificationRepository) =>
  renderApp(
    <>
      <NotificationsScreen />
      <Routes><Route path="*" element={<Where />} /></Routes>
    </>,
    { notifications, route: '/settings/notifications' },
  )

describe('Notifications', () => {
  it('the bell shows the unread count and leads to the Notifications page, with no dropdown', async () => {
    const user = userEvent.setup()
    const notifications = new LocalNotificationRepository()
    notifications.items = [make({}), make({ kind: 'question', title: 'Linus needs your choice' }), make({ read_at: new Date().toISOString() })]
    renderApp(
      <>
        <NotificationBell />
        <Routes><Route path="*" element={<Where />} /></Routes>
      </>,
      { notifications },
    )
    await user.click(await screen.findByRole('link', { name: 'Notifications, 2 unread' }))
    expect(await screen.findByText('at /settings/notifications')).toBeInTheDocument()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('lists what agents did and opens one, which reads it', async () => {
    const user = userEvent.setup()
    const notifications = new LocalNotificationRepository()
    notifications.items = [
      make({ kind: 'task_done', title: 'Ada finished “Add login”', body: 'Ready for your review.', link: '/projects/p1' }),
      make({ kind: 'question', title: 'Linus needs your choice', body: 'Which database?' }),
      make({ kind: 'agent_message', title: 'Ada asked Linus', read_at: new Date().toISOString() }),
    ]
    page(notifications)
    const list = await screen.findByRole('list', { name: 'Notifications' })
    expect(within(list).getByText('Which database?')).toBeInTheDocument()
    expect(within(list).getByText('Ada asked Linus')).toBeInTheDocument()
    expect(within(list).getAllByLabelText('Unread')).toHaveLength(2)
    expect(screen.getByRole('button', { name: 'Unread (2)' })).toBeInTheDocument()

    await user.click(within(list).getByText('Ada finished “Add login”'))
    expect(await screen.findByText('at /projects/p1')).toBeInTheDocument()
    expect(notifications.items[0]!.read_at).not.toBeNull()
    expect(await screen.findByRole('button', { name: 'Unread (1)' })).toBeInTheDocument()
  })

  it('marks one read without opening it, then all of them', async () => {
    const user = userEvent.setup()
    const notifications = new LocalNotificationRepository()
    notifications.items = [make({ title: 'Ada replied' }), make({ kind: 'error', title: 'Ada stopped with an error' })]
    page(notifications)
    await user.click(await screen.findByRole('button', { name: 'Mark “Ada replied” read' }))
    expect(await screen.findByRole('button', { name: 'Unread (1)' })).toBeInTheDocument()
    expect(screen.getByText('at /settings/notifications')).toBeInTheDocument()
    expect(notifications.items[0]!.read_at).not.toBeNull()

    await user.click(screen.getByRole('button', { name: 'Mark all read' }))
    expect(await screen.findByRole('button', { name: 'Unread (0)' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Mark all read' })).not.toBeInTheDocument()
    expect(notifications.items.every((n) => n.read_at)).toBe(true)
  })

  it('shows only the unread ones, and says so when none are left', async () => {
    const user = userEvent.setup()
    const notifications = new LocalNotificationRepository()
    notifications.items = [make({ title: 'Still new' }), make({ title: 'Seen before', read_at: new Date().toISOString() })]
    page(notifications)
    await user.click(await screen.findByRole('button', { name: 'Unread (1)' }))
    const list = await screen.findByRole('list', { name: 'Notifications' })
    await within(list).findByText('Still new')
    expect(within(list).queryByText('Seen before')).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Mark “Still new” read' }))
    expect(await screen.findByText("You're all caught up")).toBeInTheDocument()
  })

  it('shows older ones a page at a time', async () => {
    const user = userEvent.setup()
    const notifications = new LocalNotificationRepository()
    notifications.items = Array.from({ length: 65 }, (_, i) => make({ title: `Note ${i + 1}`, read_at: new Date().toISOString() }))
    page(notifications)
    const list = await screen.findByRole('list', { name: 'Notifications' })
    expect(within(list).getAllByRole('listitem')).toHaveLength(30)
    await user.click(screen.getByRole('button', { name: 'Show older' }))
    expect(await within(list).findByText('Note 60')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Show older' }))
    expect(await within(list).findByText('Note 65')).toBeInTheDocument()
    expect(within(list).getAllByRole('listitem')).toHaveLength(65)
    expect(screen.queryByRole('button', { name: 'Show older' })).not.toBeInTheDocument()
  })

  it('says what will show up when there is nothing yet', async () => {
    page(new LocalNotificationRepository())
    expect(await screen.findByText('No notifications yet')).toBeInTheDocument()
  })
})
