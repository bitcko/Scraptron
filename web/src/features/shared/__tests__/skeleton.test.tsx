import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { AppRoutes } from '@/app/app'
import { QueryState } from '@/features/shared/page'
import { LocalDb } from '@/data/repositories/scraptron-repositories.local'
import { renderApp } from '@/test/render-app'
import { LoadingSkeleton, type SkeletonVariant } from '@/ui/molecules'

const VARIANTS: SkeletonVariant[] = ['list', 'cards', 'detail', 'board', 'dashboard', 'chat', 'block', 'lines', 'form']

describe('loading skeletons', () => {
  it('says "Loading" once to screen readers and hides the shapes', () => {
    for (const variant of VARIANTS) {
      const { container, unmount } = render(<LoadingSkeleton variant={variant} label="Loading…" />)
      const status = screen.getByRole('status', { name: 'Loading…' })
      expect(status).toHaveAttribute('aria-busy', 'true')
      const shapes = container.querySelectorAll('.animate-pulse')
      expect(shapes.length, variant).toBeGreaterThan(0)
      for (const s of shapes) expect(s).toHaveAttribute('aria-hidden', 'true')
      // The pulse stops for people who asked for less motion.
      for (const s of shapes) expect(s.className).toContain('motion-reduce:animate-none')
      unmount()
    }
  })

  it('shows the screen’s shape while its data loads, then the content', () => {
    renderApp(<QueryState loading error={null} skeleton="board"><p>Loaded</p></QueryState>)
    expect(screen.getByRole('status', { name: 'Loading…' })).toBeInTheDocument()
    expect(screen.queryByText('Loaded')).not.toBeInTheDocument()
  })

  it('shows the content once loaded', () => {
    renderApp(<QueryState loading={false} error={null}><p>Loaded</p></QueryState>)
    expect(screen.getByText('Loaded')).toBeInTheDocument()
    expect(screen.queryByRole('status', { name: 'Loading…' })).not.toBeInTheDocument()
  })

  it('loads a screen’s code only when it is opened, showing its shape meanwhile', async () => {
    const db = new LocalDb()
    renderApp(<AppRoutes />, { db, route: '/projects' })
    // Before the screen's code arrives, its page shape stands in.
    expect(screen.getAllByRole('status', { name: 'Loading…' }).length).toBeGreaterThan(0)
    expect(screen.queryByRole('heading', { name: 'Projects', level: 1 })).not.toBeInTheDocument()
    expect(await screen.findByRole('heading', { name: 'Projects', level: 1 })).toBeInTheDocument()
  })
})
