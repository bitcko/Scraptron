import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { LocalPeople } from '@/data/repositories/people-repository.local'
import { HealthCard } from '@/features/people/health-card'
import { renderApp } from '@/test/render-app'

describe('Server health', () => {
  it('shows the database, machines and latest errors, and clears them', async () => {
    const people = new LocalPeople()
    people.errors = [{ id: 1, at: new Date().toISOString(), method: 'GET', path: '/api/activity', status: 500, message: 'relation "activity" does not exist' }]
    const user = userEvent.setup()
    renderApp(<HealthCard />, { people })
    expect(await screen.findByText('1 of 1 machines online')).toBeInTheDocument()
    expect(screen.getByText('1 error today')).toBeInTheDocument()
    const list = screen.getByRole('list', { name: 'Latest server errors' })
    expect(within(list).getByText('GET /api/activity')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Clear errors' }))
    expect(await screen.findByText(/No server errors/)).toBeInTheDocument()
    await waitFor(() => expect(people.errors).toEqual([]))
  })
})
