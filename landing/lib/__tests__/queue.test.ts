import { describe, expect, it } from 'vitest'
import { simulateQueue, stepsToDone } from '../queue'

describe('queue model', () => {
  it('starts as many tasks as there is room for and queues the rest', () => {
    const [first] = simulateQueue({ machines: 2, perMachine: 2, tasks: 8 })
    expect(first).toEqual({ step: 0, queued: 4, running: 4, review: 0, done: 0 })
  })

  it('accounts for every task at every step, never runs more than the room, and ends with all done', () => {
    for (const machines of [1, 2, 4]) {
      for (const tasks of [1, 5, 16]) {
        const ticks = simulateQueue({ machines, perMachine: 2, tasks })
        for (const t of ticks) {
          expect(t.queued + t.running + t.review + t.done).toBe(tasks)
          expect(t.running).toBeLessThanOrEqual(machines * 2)
        }
        expect(ticks[ticks.length - 1]!.done).toBe(tasks)
        expect(ticks.map((t) => t.step)).toEqual(ticks.map((_, i) => i))
      }
    }
  })

  it('never gets slower with more room', () => {
    let last = Infinity
    for (const machines of [1, 2, 3, 4]) {
      const steps = stepsToDone(simulateQueue({ machines, perMachine: 1, tasks: 12 }))
      expect(steps).toBeLessThanOrEqual(last)
      last = steps
    }
  })

  it('finishes one task after its run and a step in review', () => {
    // The first task runs three steps, then waits one in review.
    expect(stepsToDone(simulateQueue({ machines: 1, perMachine: 1, tasks: 1 }))).toBe(4)
  })

  it('keeps numbers inside the sliders’ limits', () => {
    const ticks = simulateQueue({ machines: 0, perMachine: 99, tasks: Number.NaN })
    expect(ticks[0]!.queued + ticks[0]!.running).toBe(1)
    expect(ticks[0]!.running).toBe(1)
  })
})
