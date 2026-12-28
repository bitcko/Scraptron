import { screen, waitFor } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { GatedApp } from '@/app/app'
import { seedDemo } from '@/data/repositories/local-demo'
import { LocalDb, LocalSessionRepository } from '@/data/repositories/scraptron-repositories.local'
import { renderApp } from '@/test/render-app'

/** What a screen reader would call the control, near enough for this check. */
function accessibleName(el: Element): string {
  const by = el.getAttribute('aria-labelledby')
  const labelled = by ? by.split(/\s+/).map((id) => document.getElementById(id)?.textContent ?? '').join(' ') : ''
  const imgs = [...el.querySelectorAll('img[alt], svg title')].map((i) => i.getAttribute('alt') ?? i.textContent ?? '').join(' ')
  return (el.getAttribute('aria-label') || labelled || el.textContent || el.getAttribute('title') || imgs || '').trim()
}

/** Buttons and links nobody can name, and lists holding something other than list items. */
function problems(root: HTMLElement) {
  const unnamed = [...root.querySelectorAll('button, a[href], [role="button"], [role="link"]')]
    .filter((el) => !accessibleName(el))
    .map((el) => el.outerHTML.slice(0, 160))
  const badLists = [...root.querySelectorAll('ul, ol')]
    .flatMap((list) => [...list.children].filter((c) => !['LI', 'SCRIPT', 'TEMPLATE'].includes(c.tagName)))
    .map((c) => `${c.parentElement?.className || c.parentElement?.tagName}: ${c.outerHTML.slice(0, 120)}`)
  return { unnamed, badLists }
}

function seeded() {
  const db = new LocalDb()
  seedDemo(db, new LocalSessionRepository(db))
  return db
}

// Every page of the signed-in app, full of sample projects, agents, tasks and chats.
const PAGES = ['/', '/projects', '/tasks', '/ceo', ...['overview', 'teams', 'agents', 'workers', 'tools', 'usage', 'people', 'demo-requests', 'notifications', 'account', 'security', 'appearance'].map((p) => `/settings/${p}`)]

async function check(route: string, db: LocalDb) {
  renderApp(<GatedApp />, { db, route, demo: true })
  await screen.findByRole('main', {}, { timeout: 5000 })
  // Let the page's queries settle, so the check sees the page with its data, not its skeleton.
  await waitFor(() => expect(document.querySelector('[aria-busy="true"]')).toBeNull(), { timeout: 5000 })
  await new Promise((r) => setTimeout(r, 50))
  return problems(document.body)
}

describe('Every control has a name and every list holds list items', () => {
  it.each(PAGES)('%s', async (route) => {
    expect(await check(route, seeded())).toEqual({ unnamed: [], badLists: [] })
  })

  it('a project page', async () => {
    const db = seeded()
    expect(await check(`/projects/${db.projects[0]!.id}`, db)).toEqual({ unnamed: [], badLists: [] })
  })

  it('an agent page', async () => {
    const db = seeded()
    expect(await check(`/agents/${db.agents[0]!.id}`, db)).toEqual({ unnamed: [], badLists: [] })
  })

  it('catches what it is for', () => {
    const div = document.createElement('div')
    div.innerHTML = '<ul><a href="/x">x</a></ul><button><svg></svg></button><button aria-label="Close"><svg></svg></button>'
    const found = problems(div)
    expect(found.unnamed).toEqual(['<button><svg></svg></button>'])
    expect(found.badLists).toHaveLength(1)
  })
})
