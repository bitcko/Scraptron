import { describe, expect, it } from 'vitest'
import { START, importIssues, move, storiesFromIssues } from '../board'

describe('landing board', () => {
  it('moves cards the way the app allows', () => {
    const r = move(START, 'c2', 'running')
    expect(r.ok).toBe(true)
    expect(r.note).toBe('Bolt started “Rate-limit the login form” on its own branch.')
    // Two running is the limit.
    const full = move(r.cards, 'c3', 'running')
    expect(full.ok).toBe(false)
    expect(full.note).toMatch(/^Running is full \(2 of 2\)/)
    // Done only after review.
    expect(move(START, 'c2', 'done').note).toMatch(/Only reviewed work/)
    expect(move(START, 'c3', 'done').note).toBe('Accepted. “Dark theme for the dashboard” is merged into main.')
  })

  it('imports issues once, and the Product Owner makes them stories', () => {
    const a = importIssues(START)
    expect(a.added).toBe(3)
    expect(importIssues(a.cards).added).toBe(0)
    const issue = a.cards.find((c) => c.ref === '#42')!
    expect(move(a.cards, issue.id, 'todo').note).toMatch(/#42 is still an issue/)
    const s = storiesFromIssues(a.cards)
    expect(s.made).toBe(3)
    const story = s.cards.find((c) => c.ref === '#42')!
    expect(story).toMatchObject({ kind: 'story', title: 'As a shopper, I can see my past orders' })
    expect(story.acceptance).toHaveLength(2)
    expect(move(s.cards, story.id, 'todo').ok).toBe(true)
  })
})
