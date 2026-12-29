import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { LocalPeople } from '@/data/repositories/people-repository.local'
import { WorkerSchema } from '@/domain/models'
import { ShareDialog } from '@/features/people/share-dialog'
import { renderApp } from '@/test/render-app'

describe('Caps on a shared machine', () => {
  it('shows what someone used this month and caps their turns and hours', async () => {
    const people = new LocalPeople()
    people.shares.w1 = [{ user_id: 'u2', name: 'Bob', email: 'bob@example.com', access: 'run', providers: ['claude'], max_permission_mode: 'manual', project_ids: null, max_sessions: 2, allow_git: false, allow_mcp: false, allow_machine: false, cap_turns: null, cap_hours: null, running: 0, turns_used: 12, hours_used: 3.25 }]
    const worker = WorkerSchema.parse({ id: 'w1', name: 'Studio Mac', mine: true })
    const user = userEvent.setup()
    renderApp(<ShareDialog worker={worker} projects={[]} onOpenChange={() => undefined} />, { people })
    expect(await screen.findByText('This month: 12 turns, 3.3 h')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Change what Bob may do' }))
    const turns = screen.getByLabelText('Most turns a month')
    await user.type(turns, '0')
    await user.click(screen.getByRole('button', { name: /Save/ }))
    expect(await screen.findByText('Use 1 to 100000, or leave it empty.')).toBeInTheDocument()
    await user.clear(turns)
    await user.type(turns, '50')
    await user.type(screen.getByLabelText('Most hours a month'), '10')
    await user.click(screen.getByRole('button', { name: /Save/ }))
    await waitFor(() => expect(people.shares.w1![0]!.cap_turns).toBe(50))
    expect(people.shares.w1![0]!.cap_hours).toBe(10)
    expect(await screen.findByText(/cap 50 turns a month · cap 10 h a month/)).toBeInTheDocument()
    expect(within(screen.getByRole('dialog')).queryByLabelText('Most turns a month')).not.toBeInTheDocument()
  })
})
