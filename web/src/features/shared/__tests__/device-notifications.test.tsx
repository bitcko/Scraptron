import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import type { LocalWorkerRepository } from '@/data/repositories/scraptron-repositories.local'
import { NotificationsScreen } from '@/features/notifications/components/notifications-screen'
import { WorkersScreen } from '@/features/workers/workers-screen'
import { renderApp } from '@/test/render-app'

describe('Notifications on your own machines', () => {
  it('chooses which kinds your machines show', async () => {
    const user = userEvent.setup()
    const r = renderApp(<NotificationsScreen />)
    const box = await screen.findByRole('group', { name: 'On your machines' })
    expect(within(box).getByRole('checkbox', { name: 'An agent needs your choice' })).toBeChecked()
    expect(within(box).getByRole('checkbox', { name: 'An agent replied' })).not.toBeChecked()
    await user.click(within(box).getByRole('checkbox', { name: 'An agent replied' }))
    await waitFor(() => expect(within(box).getByRole('checkbox', { name: 'An agent replied' })).toBeChecked())
    await user.click(within(box).getByRole('checkbox', { name: 'A monthly cap is reached' }))
    await waitFor(() => expect(within(box).getByRole('checkbox', { name: 'A monthly cap is reached' })).not.toBeChecked())
    expect(r.notifications.kinds).toEqual(['question', 'task_done', 'task_failed', 'plan', 'task_overdue', 'reply'])
  })

  it('turns them off for one machine', async () => {
    const user = userEvent.setup()
    const r = renderApp(<WorkersScreen />)
    await user.click(await screen.findByRole('button', { name: 'Edit This Mac' }))
    const form = await screen.findByRole('dialog', { name: 'Edit This Mac' })
    await user.click(within(form).getByRole('switch', { name: 'Show notifications on this machine' }))
    await user.click(within(form).getByRole('button', { name: 'Save' }))
    await screen.findByText('This Mac')
    expect((r.container.workers as LocalWorkerRepository).workers[0]!.notify).toBe(false)
  })
})
