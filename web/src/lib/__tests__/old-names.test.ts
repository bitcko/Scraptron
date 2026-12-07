import { describe, expect, it } from 'vitest'
import { adoptOldChoices } from '../old-names'

describe('Choices from before the rename', () => {
  it('move to their new names, without replacing newer ones', () => {
    const m = new Map([['hq.theme', 'dark'], ['hq.sidebar.collapsed', '1'], ['scraptron.sidebar.collapsed', '0']])
    adoptOldChoices({ getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v), removeItem: (k) => void m.delete(k) })
    expect([...m].sort()).toEqual([['scraptron.sidebar.collapsed', '0'], ['scraptron.theme', 'dark']])
  })
})
