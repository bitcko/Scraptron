import { screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { GatedApp } from '@/app/app'
import { LocalDb } from '@/data/repositories/scraptron-repositories.local'
import { renderApp } from '@/test/render-app'

describe('Usage', () => {
  it('shows turns, hours and the reported cost, per day and by project, agent and machine', async () => {
    const db = new LocalDb()
    db.projects.push({ id: 'p1', name: 'MyApp', description: '', status: 'active', repo_url: '', default_branch: 'main', workspace_kind: 'git', folder: '', reviewer_id: null, wip_limits: {}, issue_writeback: false, worktrees_in_folder: false, template: '', preferred_worker_id: null, created_at: '', updated_at: '' })
    renderApp(<GatedApp />, { db, demo: true, route: '/usage' })
    expect(await screen.findByRole('heading', { name: 'Usage' })).toBeInTheDocument()
    expect(screen.getByText('Demo data')).toBeInTheDocument()
    // The totals read as a sentence, then the cost Claude Code reports.
    const totals = await screen.findByRole('region', { name: 'Totals' })
    expect(totals).toHaveTextContent(/In the last 30 days your agents took \d+ turns over [\d.]+ hours of agent time\./)
    expect(totals).toHaveTextContent(/Reported cost: \$[\d,.]+/)
    expect(screen.getByText(/On a subscription it isn't a bill/)).toBeInTheDocument()
    // Thirty days, readable as a table.
    const table = screen.getByRole('table', { name: 'Turns per day' })
    expect(within(table).getAllByRole('row')).toHaveLength(30)
    expect(within(screen.getByRole('list', { name: 'By project' })).getByText('MyApp')).toBeInTheDocument()
    expect(within(screen.getByRole('list', { name: 'By machine' })).getByText('Shared with you')).toBeInTheDocument()
    // Shares this month against their caps.
    expect(screen.getByText('Machines shared with you')).toBeInTheDocument()
    expect(screen.getByText('42 of 100')).toBeInTheDocument()
    expect(screen.getByText('2.1 of 10 h')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /Usage/ })).toBeInTheDocument()
  })

  it('is in the real app too, with real numbers', async () => {
    renderApp(<GatedApp />, { route: '/usage' })
    expect(await screen.findByRole('heading', { name: 'Usage' })).toBeInTheDocument()
    expect(screen.queryByText('Demo data')).not.toBeInTheDocument()
    expect(await screen.findAllByText('Nothing yet.')).toHaveLength(3)
    expect(screen.getByRole('link', { name: /Usage/ })).toBeInTheDocument()
  })
})
