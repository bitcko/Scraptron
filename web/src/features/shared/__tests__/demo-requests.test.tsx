import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { GatedApp } from '@/app/app'
import { LocalPeople } from '@/data/repositories/people-repository.local'
import type { DemoRequest } from '@/domain/models'
import { renderApp } from '@/test/render-app'

const request = (id: string, name: string, email: string, reason = 'demo', label = 'A demo'): DemoRequest => ({
  id, name, email, organization: 'Engines Ltd', reason, reason_label: label, message: `Hello from ${name}, we would like to try it.`,
  status: 'new', handled_at: null, handled_by: null, account_ends: null, account_open: false, created_at: new Date().toISOString(),
})

function demoServer() {
  const people = new LocalPeople()
  people.demoDays = 5
  people.demoRequestUrl = 'https://scraptron.com/contact?reason=demo'
  people.demoRequests = [request('r1', 'Ada', 'ada@example.com'), request('r2', 'Bob', 'bob@example.com', 'install', 'Private install or support')]
  return people
}

describe('Demo requests', () => {
  it('lets an admin make a demo account from a request, or decline one', async () => {
    const user = userEvent.setup()
    const people = demoServer()
    renderApp(<GatedApp />, { people, route: '/demo-requests' })
    expect(await screen.findByRole('heading', { name: 'Demo requests' })).toBeInTheDocument()
    expect(await screen.findByText('2 requests waiting for you')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Demo requests' })).toBeInTheDocument()

    const ada = screen.getByRole('listitem', { name: 'Request from Ada' })
    expect(within(ada).getByText('Hello from Ada, we would like to try it.')).toBeInTheDocument()
    await user.click(within(ada).getByRole('button', { name: 'Create demo account' }))
    const dialog = await screen.findByRole('dialog', { name: 'Create a demo account for Ada?' })
    expect(within(dialog).getByText(/closes after 5 days/)).toBeInTheDocument()
    await user.click(within(dialog).getByRole('button', { name: 'Create demo account' }))
    expect(await screen.findByText('Demo account made. The sign-in details are on their way to ada@example.com.')).toBeInTheDocument()
    expect(await within(screen.getByRole('listitem', { name: 'Request from Ada' })).findByText(/Account until/)).toBeInTheDocument()
    const made = people.users.find((u) => u.email === 'ada@example.com')!
    expect(made.role).toBe('member')
    expect(made.expires_at).toBeTruthy()

    const bob = screen.getByRole('listitem', { name: 'Request from Bob' })
    await user.click(within(bob).getByRole('button', { name: 'Decline' }))
    await user.click(within(await screen.findByRole('dialog', { name: "Decline Bob's request?" })).getByRole('button', { name: 'Decline' }))
    expect(await screen.findByText('Request declined.')).toBeInTheDocument()
    expect(await screen.findByText('Nothing waiting for you')).toBeInTheDocument()
    expect(people.users.some((u) => u.email === 'bob@example.com')).toBe(false)
  })

  it('says when there are no requests yet', async () => {
    const people = demoServer()
    people.demoRequests = []
    renderApp(<GatedApp />, { people, route: '/demo-requests' })
    expect(await screen.findByText('No requests yet')).toBeInTheDocument()
  })

  it('is for admins only, and not in the menu of a normal server', async () => {
    const people = demoServer()
    people.users[0]!.role = 'member'
    renderApp(<GatedApp />, { people, route: '/demo-requests' })
    expect(await screen.findByText('Only admins see contact requests.')).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Demo requests' })).not.toBeInTheDocument()

    const plain = new LocalPeople()
    renderApp(<GatedApp />, { people: plain })
    expect(await screen.findAllByRole('link', { name: 'People' })).not.toHaveLength(0)
    expect(screen.queryByRole('link', { name: 'Demo requests' })).not.toBeInTheDocument()
  })

  it('sends visitors to the contact page when sign-up is closed', async () => {
    const people = demoServer()
    people.me = null
    renderApp(<GatedApp />, { people })
    const link = await screen.findByRole('link', { name: 'Ask for a 5-day demo' })
    expect(link).toHaveAttribute('href', 'https://scraptron.com/contact?reason=demo')
    expect(screen.queryByRole('link', { name: /Try it free/ })).not.toBeInTheDocument()
  })
})
