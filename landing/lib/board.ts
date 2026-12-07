/**
 * The landing page's little Kanban board, as pure data: cards in columns, the moves the app allows,
 * GitHub issues coming in once, and the Product Owner turning an issue into a story. `main.ts` draws it.
 */

export type Col = 'backlog' | 'todo' | 'running' | 'review' | 'done'

export const COLUMNS: readonly { id: Col; name: string; limit?: number }[] = [
  { id: 'backlog', name: 'Backlog' },
  { id: 'todo', name: 'To do' },
  { id: 'running', name: 'Running', limit: 2 },
  { id: 'review', name: 'Review' },
  { id: 'done', name: 'Done' },
]

export interface Card {
  id: string
  title: string
  col: Col
  kind: 'issue' | 'story' | 'task'
  /** The GitHub issue it came from, like #41. */
  ref?: string
  agent?: string
  /** What "done" means, for stories. */
  acceptance?: readonly string[]
}

export const START: readonly Card[] = [
  { id: 'c1', title: 'Sign in with GitHub', col: 'running', kind: 'task', agent: 'Ada' },
  { id: 'c2', title: 'Rate-limit the login form', col: 'todo', kind: 'task', agent: 'Bolt' },
  { id: 'c3', title: 'Dark theme for the dashboard', col: 'review', kind: 'task', agent: 'Kip' },
]

/** Open issues on the shop's GitHub repository. */
export const ISSUES: readonly { ref: string; title: string }[] = [
  { ref: '#41', title: 'Checkout fails on Safari' },
  { ref: '#42', title: 'Show past orders' },
  { ref: '#43', title: 'Email a receipt after paying' },
]

/** What the Product Owner makes of each issue: a user story with acceptance criteria. */
const STORIES: Record<string, { title: string; acceptance: string[] }> = {
  '#41': { title: 'As a Safari user, I can pay at checkout', acceptance: ['Paying works in Safari 17 and 18', 'A test covers the Safari path'] },
  '#42': { title: 'As a shopper, I can see my past orders', acceptance: ['Orders list newest first', 'Each order opens its items and total'] },
  '#43': { title: 'As a shopper, I get a receipt by email', acceptance: ['Sent within a minute of paying', 'Shows items, total and order number'] },
}

const name = (c: Col) => COLUMNS.find((x) => x.id === c)!.name

/** Moves a card, or says why it can't go there, the way the app's board does. */
export function move(cards: readonly Card[], id: string, to: Col): { cards: Card[]; note: string; ok: boolean } {
  const card = cards.find((c) => c.id === id)
  if (!card || card.col === to) return { cards: [...cards], note: '', ok: false }
  const limit = COLUMNS.find((c) => c.id === to)?.limit
  const there = cards.filter((c) => c.col === to).length
  if (limit !== undefined && there >= limit) return { cards: [...cards], note: `${name(to)} is full (${there} of ${limit}). Finish one first: the limit keeps the crew focused.`, ok: false }
  if (to === 'done' && card.col !== 'review') return { cards: [...cards], note: 'Only reviewed work goes to Done. Move it to Review first.', ok: false }
  if (card.kind === 'issue' && to !== 'backlog') return { cards: [...cards], note: `${card.ref} is still an issue. Ask the Product Owner to make it a story first.`, ok: false }
  const next = cards.map((c) => (c.id === id ? { ...c, col: to, agent: c.agent ?? (to === 'running' ? 'Rue' : undefined) } : c))
  const moved = next.find((c) => c.id === id)!
  const note =
    to === 'running' ? `${moved.agent} started “${moved.title}” on its own branch.`
      : to === 'review' ? `“${moved.title}” waits for your review.`
        : to === 'done' ? `Accepted. “${moved.title}” is merged into main.`
          : `Moved to ${name(to)}.`
  return { cards: next, note, ok: true }
}

/** Brings the repository's open issues into the backlog, each once. */
export function importIssues(cards: readonly Card[]): { cards: Card[]; added: number } {
  const have = new Set(cards.map((c) => c.ref).filter(Boolean))
  const fresh = ISSUES.filter((i) => !have.has(i.ref)).map((i): Card => ({ id: `i${i.ref.slice(1)}`, title: i.title, col: 'backlog', kind: 'issue', ref: i.ref }))
  return { cards: [...cards, ...fresh], added: fresh.length }
}

/** The Product Owner turns every issue in the backlog into a story with acceptance criteria. */
export function storiesFromIssues(cards: readonly Card[]): { cards: Card[]; made: number } {
  let made = 0
  const next = cards.map((c) => {
    if (c.kind !== 'issue' || !c.ref || !STORIES[c.ref]) return c
    made++
    return { ...c, kind: 'story' as const, title: STORIES[c.ref]!.title, acceptance: STORIES[c.ref]!.acceptance }
  })
  return { cards: next, made }
}
