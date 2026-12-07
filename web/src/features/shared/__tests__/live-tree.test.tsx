import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it } from 'vitest'
import type { LocalSessionRepository } from '@/data/repositories/scraptron-repositories.local'
import type { Session } from '@/domain/models'
import { LiveTree } from '@/features/shell/live-tree'
import { buildTree } from '@/features/shell/use-live-tree'
import { renderApp } from '@/test/render-app'
import { shortAgo } from '@/ui/format'

const NOW = Date.parse('2026-12-07T12:00:00Z')
const ago = (min: number) => new Date(NOW - min * 60_000).toISOString()
let n = 0
function chat(p: Partial<Session>): Session {
  n++
  return {
    id: `s${n}`, agent_id: 'a1', agent_name: 'ada', project_id: 'p1', project_name: 'Billing', task_id: null, task_title: null, worker_id: 'w1', worker_name: 'MacBook',
    user_id: null, user_name: null, provider: 'claude', title: `Chat ${n}`, status: 'running', branch: `scraptron/ada/${n}`, worktree: '', base_commit: '', cost_usd: 0,
    error: '', merged_at: null, pr_url: '', asleep: false, created_at: ago(5), updated_at: ago(5), ...p,
  }
}

describe('Live tree', () => {
  beforeEach(() => localStorage.clear())

  it('groups chats machine → project and keeps only what is working or waiting', () => {
    const tree = buildTree(
      [
        chat({ title: 'working' }),
        chat({ title: 'waiting', status: 'idle', updated_at: ago(30) }),
        chat({ title: 'asleep', status: 'idle', asleep: true }),
        chat({ title: 'old idle', status: 'idle', updated_at: ago(60 * 30) }),
        chat({ title: 'stopped', status: 'stopped' }),
        chat({ title: 'merged', merged_at: ago(1) }),
        chat({ title: 'manager', project_id: null }),
        chat({ title: 'failed', status: 'failed', project_id: 'p2', project_name: 'Admin' }),
        chat({ title: 'other machine', worker_id: 'w2', worker_name: 'Linux box' }),
        chat({ title: 'no machine', worker_id: null, worker_name: null }),
      ],
      NOW,
    )
    expect(tree.map((m) => [m.name, m.working])).toEqual([['Linux box', 1], ['MacBook', 1], [null, 1]])
    const mac = tree[1]!
    expect(mac.projects.map((p) => p.name)).toEqual(['Admin', 'Billing'])
    expect(mac.projects[1]!.chats.map((c) => c.title)).toEqual(['working', 'waiting'])
    expect(mac.projects[0]!.chats.map((c) => c.title)).toEqual(['failed'])
  })

  it('says how long ago in the fewest letters', () => {
    expect([shortAgo(ago(0), NOW), shortAgo(ago(12), NOW), shortAgo(ago(180), NOW), shortAgo(ago(60 * 50), NOW), shortAgo(null, NOW)]).toEqual(['now', '12m', '3h', '2d', ''])
  })

  it('shows each chat with its branch, opens it on its agent page, and folds a machine', async () => {
    const user = userEvent.setup()
    const r = renderApp(<LiveTree />)
    await screen.findByText('No agent is working, and none is waiting for you.')
    const repo = r.container.sessions as LocalSessionRepository
    repo.sessions.push({ ...chat({ id: 'c1', title: 'Fix the login loop', branch: 'scraptron/ada/7', updated_at: new Date().toISOString() }), live: '', queued: [], messages: [] })
    await r.queryClient.invalidateQueries({ queryKey: ['sessions'] })
    const link = await screen.findByRole('link', { name: /Fix the login loop/ })
    expect(link).toHaveAttribute('href', '/agents/a1?project=p1&chat=c1')
    expect(within(link).getByText('scraptron/ada/7')).toBeInTheDocument()
    expect(within(link).getByText('Working')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: /MacBook/ }))
    expect(screen.queryByRole('link', { name: /Fix the login loop/ })).not.toBeInTheDocument()
    expect(JSON.parse(localStorage.getItem('scraptron.tree.closed')!)).toEqual(['m:w1'])
  })

  it('says so when nothing is running', async () => {
    renderApp(<LiveTree />)
    expect(await screen.findByText('No agent is working, and none is waiting for you.')).toBeInTheDocument()
  })
})
