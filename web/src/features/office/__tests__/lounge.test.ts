import { describe, expect, it } from 'vitest'
import { seatLounge, type LoungeKind } from '../scene/lounge'

const PLACES: LoungeKind[] = ['pong', 'pong', 'coffee', 'coffee', 'coffee']
const seat = (idle: string[], prev = new Map<string, number>()) => seatLounge(prev, idle, PLACES)

describe('seatLounge', () => {
  it('sends one resting agent for a coffee, not to play ping pong alone', () => {
    expect([...seat(['ada'])]).toEqual([['ada', 2]])
  })

  it('sends two to the ping pong table, the third for a coffee', () => {
    expect(Object.fromEntries(seat(['ada', 'ken', 'lin']))).toEqual({ ada: 0, ken: 1, lin: 2 })
  })

  it('keeps everyone where they are when someone comes or goes', () => {
    const before = seat(['ada', 'ken', 'lin'])
    expect(Object.fromEntries(seat(['ken', 'lin', 'max'], before))).toEqual({ ken: 1, lin: 2, max: 0 })
  })

  it('leaves the rest at their desks when the lounge is full', () => {
    const s = seat(['a', 'b', 'c', 'd', 'e', 'f', 'g'])
    expect(s.size).toBe(5)
    expect(s.has('f') || s.has('g')).toBe(false)
  })

  it('lets an agent who went back to work free their place', () => {
    const before = seat(['ada', 'ken'])
    expect(Object.fromEntries(seat(['ken'], before))).toEqual({ ken: 1 })
  })
})
