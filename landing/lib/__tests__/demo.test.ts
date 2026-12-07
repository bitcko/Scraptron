import { describe, expect, it } from 'vitest'
import { PLANS, planFor, workFor } from '../demo'
import { CREW } from '../crew'

describe('landing demo', () => {
  it('picks a plan by the goal’s words', () => {
    expect(planFor('Fix the flaky checkout tests')).toBe(PLANS.tests)
    expect(planFor('Ship a dark theme')).toBe(PLANS.dark)
    expect(planFor('Add sign in with GitHub')).toBe(PLANS.github)
  })

  it('makes a general plan that names any other goal', () => {
    const plan = planFor('  Export invoices as PDF files for the accounting team every month  ')
    expect(plan).toHaveLength(4)
    expect(plan[0]!.title).toBe('Spec: Export invoices as PDF files for the…')
  })

  it('gives every known task its own log and diff, by a crew member', () => {
    const names = new Set(CREW.map((m) => m.name))
    for (const t of Object.values(PLANS).flat()) {
      const w = workFor(t)
      expect(names.has(t.agent)).toBe(true)
      expect(w.file).not.toMatch(/^docs\//)
      expect(w.lines.some(([k]) => k === '+')).toBe(true)
      expect(w.log).toHaveLength(3)
    }
  })

  it('gives an unknown task a general diff', () => {
    expect(workFor({ title: 'Build the change', agent: 'Ada' }).file).toBe('docs/build-the-change.md')
  })
})
