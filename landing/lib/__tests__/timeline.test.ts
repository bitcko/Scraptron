import { describe, expect, it } from 'vitest'
import { CHAPTERS, SHOTS, SIDES, chapterAt, progressAt, shotAt, sideAt, span, storyAt } from '../timeline'

describe('landing timeline', () => {
  it('has one camera shot per chapter', () => {
    expect(SHOTS).toHaveLength(CHAPTERS.length)
  })

  it('finds the reader between section middles', () => {
    const centers = [450, 1350, 2250]
    expect(progressAt(centers, 0)).toBe(0)
    expect(progressAt(centers, 450)).toBe(0)
    expect(progressAt(centers, 900)).toBeCloseTo(0.5)
    expect(progressAt(centers, 2250)).toBe(2)
    expect(progressAt(centers, 9999)).toBe(2)
    expect(progressAt([], 100)).toBe(0)
  })

  it('rests on a shot while its section fills the screen', () => {
    expect(shotAt(1)).toEqual(SHOTS[1])
    expect(shotAt(1.1)).toEqual(SHOTS[1])
    expect(shotAt(1.9)).toEqual(SHOTS[2])
    expect(shotAt(-3)).toEqual(SHOTS[0])
    expect(shotAt(99)).toEqual(SHOTS[SHOTS.length - 1])
  })

  it('moves between shots on the way', () => {
    const mid = shotAt(0.5)
    expect(mid.pos[2]).toBeGreaterThan(SHOTS[0]!.pos[2])
    expect(mid.pos[2]).toBeLessThan(SHOTS[1]!.pos[2])
  })

  it('runs the workflow in order: machines, crew, plan, work, branches', () => {
    expect(storyAt(0)).toEqual({ machines: 0, crew: 0, plan: 0, work: 0, branches: 0 })
    const s = storyAt(3)
    expect(s.machines).toBe(1)
    expect(s.crew).toBe(1)
    expect(s.plan).toBe(1)
    expect(s.work).toBe(0)
    expect(storyAt(7)).toEqual({ machines: 1, crew: 1, plan: 1, work: 1, branches: 1 })
  })

  it('moves the picture to the side away from the text', () => {
    expect(SIDES).toHaveLength(CHAPTERS.length)
    expect(sideAt(1)).toBe(1)
    expect(sideAt(2)).toBe(-1)
    expect(sideAt(1.5)).toBeCloseTo(0)
  })

  it('names the nearest chapter', () => {
    expect(chapterAt(0.4)).toBe('hero')
    expect(chapterAt(0.6)).toBe('machines')
    expect(chapterAt(42)).toBe('start')
    expect(span(5, 0, 10)).toBe(0.5)
  })
})
