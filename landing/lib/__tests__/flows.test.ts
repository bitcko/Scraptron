import { describe, expect, it } from 'vitest'
import { ACTOR_LABEL, FLOWS, VIEW, edgePath, flowById, nextStep, prevStep } from '../flows'

describe('how it works flows', () => {
  it('has the delivery and the backlog flow', () => {
    expect(FLOWS.map((f) => f.id)).toEqual(['delivery', 'backlog'])
    expect(flowById('backlog').title).toBe('From a backlog to sprints')
    expect(flowById('nope')).toBe(FLOWS[0])
  })

  it('goes from the goal through approval, the queue, a worker and review to the merge', () => {
    expect(flowById('delivery').nodes.map((n) => n.id)).toEqual(['goal', 'plan', 'approve', 'queue', 'worker', 'session', 'review', 'merge'])
    expect(flowById('backlog').nodes.map((n) => n.id)).toEqual(['input', 'po', 'stories', 'backlog', 'sm', 'sprint', 'board', 'retro'])
  })

  for (const flow of FLOWS) {
    describe(flow.title, () => {
      const ids = flow.nodes.map((n) => n.id)

      it('names every node once, with a detail, facts and a known actor', () => {
        expect(new Set(ids).size).toBe(ids.length)
        for (const n of flow.nodes) {
          expect(n.detail.length).toBeGreaterThan(20)
          expect(n.facts.length).toBeGreaterThan(0)
          expect(ACTOR_LABEL[n.actor]).toBeTruthy()
        }
      })

      it('keeps every node inside the picture, without overlaps', () => {
        for (const n of flow.nodes) {
          expect(n.x - VIEW.nodeWidth / 2).toBeGreaterThanOrEqual(0)
          expect(n.x + VIEW.nodeWidth / 2).toBeLessThanOrEqual(VIEW.width)
          expect(n.y - VIEW.nodeHeight / 2).toBeGreaterThanOrEqual(0)
          expect(n.y + VIEW.nodeHeight / 2).toBeLessThanOrEqual(VIEW.height)
        }
        const spots = new Set(flow.nodes.map((n) => `${n.x},${n.y}`))
        expect(spots.size).toBe(flow.nodes.length)
      })

      it('joins each step to the next, and goes back only along the second row', () => {
        const forward = flow.edges.filter((e) => !e.back)
        expect(forward.map((e) => [e.from, e.to])).toEqual(ids.slice(1).map((to, i) => [ids[i], to]))
        const back = flow.edges.filter((e) => e.back)
        expect(back).toHaveLength(1)
        for (const e of back) {
          const a = flow.nodes.find((n) => n.id === e.from)!
          const b = flow.nodes.find((n) => n.id === e.to)!
          expect(ids.indexOf(e.to)).toBeLessThan(ids.indexOf(e.from))
          expect(a.y).toBe(b.y)
          expect(e.label).toBeTruthy()
        }
      })
    })
  }

  it('steps forward round the flow and back to the first', () => {
    expect(nextStep(0, 8)).toBe(1)
    expect(nextStep(7, 8)).toBe(0)
    expect(nextStep(3, 0)).toBe(0)
    expect(prevStep(0)).toBe(0)
    expect(prevStep(5)).toBe(4)
  })

  it('draws edges between the nodes’ sides, down between rows, and under the row going back', () => {
    const a = { id: 'a', label: 'A', actor: 'you', x: 110, y: 92, detail: '', facts: [] } as const
    const b = { ...a, id: 'b', x: 350 }
    expect(edgePath(a, b)).toBe('M 208 92 L 246 92')
    expect(edgePath(b, a)).toBe('M 252 92 L 214 92')
    expect(edgePath(a, { ...a, y: 262 })).toBe('M 110 124 L 110 224')
    expect(edgePath({ ...b, y: 262 }, { ...a, y: 262 }, true)).toMatch(/^M 350 294 C 350 340, 110 340, 110 300$/)
  })
})
