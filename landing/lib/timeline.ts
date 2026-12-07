/**
 * The landing page's scroll story, as pure numbers: which chapter the reader is in, where the camera is,
 * and how far each step of the workflow has gone. The scene and the page both read it, so they agree.
 */

export type Vec3 = readonly [number, number, number]

/** A camera position and the point it looks at. */
export interface Shot {
  pos: Vec3
  look: Vec3
}

/** The chapters, in page order. Each has a section with the same id. */
export const CHAPTERS = ['hero', 'machines', 'crew', 'manager', 'work', 'review', 'board', 'local', 'tools', 'yours', 'start'] as const
export type Chapter = (typeof CHAPTERS)[number]

/** One camera shot per chapter: the station from afar, the machines, the crew, the manager's deck, a team at work, the branches, the deck from the side (the board), the machines again (local-first), the crew from the side (your tools), then out again. */
export const SHOTS: readonly Shot[] = [
  { pos: [12, 8.5, 23], look: [0, 0.8, -1] },
  { pos: [4, 13, 40], look: [2, -1.5, 0] },
  { pos: [-3.5, 7, 14.5], look: [-3, 0.9, 0.4] },
  { pos: [2.6, 3.0, 2.8], look: [0.2, 1.8, -3.2] },
  { pos: [-8.6, 3.3, 7.4], look: [-5.2, 1.0, 0.6] },
  { pos: [0, 5.5, 17], look: [0, 3.6, -1] },
  { pos: [9, 6.5, 14], look: [2, 1.2, -1] },
  { pos: [-6, 14, 34], look: [0, -1, -1] },
  { pos: [-11, 5.5, 13], look: [-3.5, 1, -0.5] },
  { pos: [-21, 7, 19], look: [0, 0, -2] },
  { pos: [15, 24, 44], look: [-4, -2, -10] },
]

/** Which side each chapter's text is on: 1 left (the picture sits right of it), -1 right. */
export const SIDES: readonly (1 | -1)[] = [1, 1, -1, 1, -1, 1, -1, 1, -1, 1, -1]

export const clamp01 = (x: number) => Math.min(1, Math.max(0, x))
/** Slow out, slow in. */
export const ease = (t: number) => {
  const u = clamp01(t)
  return u * u * (3 - 2 * u)
}
/** 0 before `a`, 1 after `b`, a straight line between. */
export const span = (p: number, a: number, b: number) => clamp01((p - a) / (b - a))

/**
 * Where the reader is, as a chapter index with a fraction: 2 when the third section's middle is at the middle
 * of the screen, 2.5 halfway to the fourth. `centers` are the sections' middles in page coordinates, in order.
 */
export function progressAt(centers: readonly number[], y: number): number {
  if (!centers.length) return 0
  if (y <= centers[0]!) return 0
  for (let i = 0; i < centers.length - 1; i++) {
    const a = centers[i]!, b = centers[i + 1]!
    if (y <= b) return i + (b > a ? (y - a) / (b - a) : 1)
  }
  return centers.length - 1
}

/**
 * The camera at progress `p`: it rests on a chapter's shot while that section fills the screen and moves
 * between shots on the way to the next one.
 */
/** Between chapter `i` and `j` at `t` (0 … 1): the camera holds a little at each end, so it is still while the reader reads. */
function between(p: number, count: number) {
  const last = count - 1
  const q = Math.min(last, Math.max(0, p))
  const i = Math.min(last, Math.floor(q))
  return { i, j: Math.min(last, i + 1), t: ease(span(q - i, 0.15, 0.85)) }
}

/** Where the picture sits at progress `p`: 1 right of left-hand text, -1 left of right-hand text, between on the way. */
export function sideAt(p: number, sides: readonly number[] = SIDES): number {
  const { i, j, t } = between(p, sides.length)
  return sides[i]! + (sides[j]! - sides[i]!) * t
}

export function shotAt(p: number, shots: readonly Shot[] = SHOTS): Shot {
  const { i, j, t } = between(p, shots.length)
  const a = shots[i]!, b = shots[j]!
  if (t <= 0) return a
  if (t >= 1) return b
  const mix = (u: Vec3, v: Vec3): Vec3 => [u[0] + (v[0] - u[0]) * t, u[1] + (v[1] - u[1]) * t, u[2] + (v[2] - u[2]) * t]
  return { pos: mix(a.pos, b.pos), look: mix(a.look, b.look) }
}

/** How far each step of the workflow has gone at progress `p`, each 0 … 1. */
export interface Story {
  /** The worker machines and their links to the station. */
  machines: number
  /** The robots taking their desks. */
  crew: number
  /** The manager's plan on its board. */
  plan: number
  /** Task cards flying to the desks, and the robots at work. */
  work: number
  /** Branches rising to main. */
  branches: number
}

export function storyAt(p: number): Story {
  return {
    machines: span(p, 0.35, 1),
    crew: span(p, 1.3, 2),
    plan: span(p, 2.4, 3),
    work: span(p, 3.3, 4),
    branches: span(p, 4.35, 5),
  }
}

/** The chapter the reader is in: the nearest section. */
export const chapterAt = (p: number): Chapter => CHAPTERS[Math.min(CHAPTERS.length - 1, Math.max(0, Math.round(p)))]!
