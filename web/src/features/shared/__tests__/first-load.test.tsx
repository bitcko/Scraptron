import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { GatedApp } from '@/app/app'
import { AppError } from '@/domain/errors/app-error'
import { LocalPeople } from '@/data/repositories/people-repository.local'
import { FirstLoad } from '@/features/shared/first-load'
import { QueryState } from '@/features/shared/page'
import { renderApp } from '@/test/render-app'
import css from '@/index.css?raw'
import { MARK } from '@/ui/logo'
import { SpaceLoader } from '@/ui/molecules'

const loader = () => screen.queryByRole('status', { name: 'Loading Scraptron…' })

afterEach(() => vi.useRealTimers())

describe('the app’s loading screen', () => {
  it('is Scraptron’s mark with moons around it, read out once as "Loading Scraptron…"', () => {
    const { container } = render(<SpaceLoader label="Loading Scraptron…" />)
    const status = screen.getByRole('status', { name: 'Loading Scraptron…' })
    expect(status).toHaveAttribute('aria-busy', 'true')
    expect(container.querySelector(`path[d="${MARK}"]`)).toBeInTheDocument()
    const moons = container.querySelectorAll('.space-moon')
    expect(moons).toHaveLength(3)
    for (const m of moons) expect(m.closest('[aria-hidden="true"]')).toBeInTheDocument()
  })

  it('stands still for people who asked for less motion', () => {
    const moving = /@media \(prefers-reduced-motion: no-preference\) \{\n( {2}\.space-[^\n]+\n)+\}/.exec(css)?.[0] ?? ''
    expect(moving.match(/infinite/g)).toHaveLength(3)
    // Outside that block nothing of it loops: the app's own reduced-motion rule would make a loop flicker.
    const rest = css.replace(moving, '').split('\n').filter((l) => l.startsWith('.space-'))
    expect(rest.length).toBeGreaterThan(0)
    expect(rest.join('\n')).not.toContain('infinite')
  })

  it('stays from the sign-in check until the first page is ready, then goes for good', async () => {
    renderApp(<GatedApp />, { route: '/projects' })
    expect(loader()).toBeInTheDocument()
    expect(await screen.findByRole('heading', { name: 'Projects', level: 1 })).toBeInTheDocument()
    await waitFor(() => expect(loader()).not.toBeInTheDocument())
    expect(screen.queryByRole('status', { name: 'Loading…' })).not.toBeInTheDocument()
  })

  it('gives way to the sign-in page when nobody is signed in', async () => {
    const people = new LocalPeople()
    people.me = null
    renderApp(<GatedApp />, { people })
    expect(await screen.findByRole('button', { name: 'Sign in' })).toBeInTheDocument()
    expect(loader()).not.toBeInTheDocument()
  })

  it('gives way to the error when the sign-in check fails, with a way to try again', async () => {
    const people = new LocalPeople()
    people.meRow = () => {
      throw new AppError('network')
    }
    renderApp(<GatedApp />, { people })
    expect(await screen.findByRole('button', { name: 'Try again' })).toBeInTheDocument()
    expect(loader()).not.toBeInTheDocument()
  })

  it('covers only the first load: later the page shows its own skeleton', async () => {
    function Page() {
      const [loading, setLoading] = useState(true)
      return (
        <>
          <button type="button" onClick={() => setLoading(!loading)}>Switch</button>
          <QueryState loading={loading} error={null}><p>Loaded</p></QueryState>
        </>
      )
    }
    const user = userEvent.setup()
    renderApp(<FirstLoad waiting={false}><Page /></FirstLoad>)
    expect(loader()).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Switch' }))
    expect(screen.getByText('Loaded')).toBeInTheDocument()
    expect(loader()).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Switch' }))
    expect(screen.getByRole('status', { name: 'Loading…' })).toBeInTheDocument()
    expect(loader()).not.toBeInTheDocument()
  })

  it('never shows over a page that is ready at once', () => {
    renderApp(<FirstLoad waiting={false}><p>Ready</p></FirstLoad>)
    expect(loader()).not.toBeInTheDocument()
  })

  it('opens a slow first page after four seconds, with its own skeleton', () => {
    vi.useFakeTimers()
    renderApp(<FirstLoad waiting={false}><QueryState loading error={null}>{null}</QueryState></FirstLoad>)
    act(() => vi.advanceTimersByTime(3900))
    expect(loader()).toBeInTheDocument()
    act(() => vi.advanceTimersByTime(200))
    expect(loader()).not.toBeInTheDocument()
    expect(screen.getByRole('status', { name: 'Loading…' })).toBeInTheDocument()
  })
})
