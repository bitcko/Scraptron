import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { PendingChange } from '@/features/manager/components/plan-cards'
import { PermissionsScreen } from '@/features/permissions/permissions-screen'
import { renderApp } from '@/test/render-app'

describe('Permissions', () => {
  it('has a switch per permission, a mode for team agents, and Company for the CEO Manager alone', async () => {
    const user = userEvent.setup()
    const first = renderApp(<div />)
    await first.container.manager.info()
    await first.container.agents.create({ name: 'dev', display_name: 'Sara', role: 'Developer' })
    first.unmount()
    renderApp(<PermissionsScreen />, { container: first.container })
    const sara = await screen.findByRole('row', { name: /Sara/ })
    const ceo = screen.getAllByRole('row').find((r) => within(r).queryByRole('rowheader', { name: /CEO Manager/ }))!
    expect(within(ceo).getByRole('switch', { name: 'Commands, CEO Manager' })).toBeChecked()
    expect(within(ceo).getByRole('switch', { name: 'Company, CEO Manager' })).toBeChecked()
    expect(within(sara).queryByRole('switch', { name: /Company/ })).not.toBeInTheDocument()
    expect(within(sara).queryByRole('switch', { name: /Commands/ })).not.toBeInTheDocument()

    await user.click(within(sara).getByRole('switch', { name: 'Git and GitHub, Sara' }))
    expect(await screen.findByText('Saved for Sara')).toBeInTheDocument()
    await user.click(within(ceo).getByRole('switch', { name: 'Commands, CEO Manager' }))
    await screen.findByText('Saved for CEO Manager')
    const now = await first.container.agents.permissions()
    if (!now.ok) throw now.error
    expect(now.value.find((a) => a.name === 'dev')?.git_access).toBe(true)
    expect(now.value.find((a) => a.kind === 'manager')?.worker_access).toEqual(['browser', 'phones'])

    await user.type(screen.getByRole('searchbox', { name: 'Search agents' }), 'nobody')
    expect(await screen.findByText(/nobody/)).toBeInTheDocument()
    expect(screen.queryByRole('row', { name: /Sara/ })).not.toBeInTheDocument()
  })

  it('says on the card what approving a permission change does', () => {
    renderApp(<PendingChange busy={false} onDecide={() => {}} change={{
      id: 'c', pm_session_id: null, kind: 'change_permissions', summary: 'Permissions of Sara: turn on Git and GitHub', payload: {}, status: 'pending', result: '', created_at: new Date().toISOString(), decided_at: null,
    }} />)
    expect(screen.getByText('Permissions of Sara: turn on Git and GitHub')).toBeInTheDocument()
    expect(screen.getByText(/Counts at once/)).toBeInTheDocument()
  })
})
