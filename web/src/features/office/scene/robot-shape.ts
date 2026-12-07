/** A number from text, the same every time. */
export function hash(s: string) {
  let h = 2166136261
  for (const ch of s) h = Math.imul(h ^ ch.charCodeAt(0), 16777619)
  // Spread it: names that differ in little must not come out alike.
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b)
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35)
  return (h ^ (h >>> 16)) >>> 0
}

export const SHAPES = ['cube', 'sphere', 'pyramid'] as const
/** The hexagon is the manager's. */
export type RobotShape = (typeof SHAPES)[number] | 'hexagon'

/** An agent's head shape: from its name, so it stays the same. */
export const robotShape = (seed: string): RobotShape => SHAPES[hash(seed) % SHAPES.length]!

/**
 * The 3D head for an agent whose avatar is a robot (`head`, from `robotHeadOf`), else from its name. The office
 * has no TV or capsule head, so those become the nearest it has; the hexagon stays the manager's.
 */
export function agentShape(seed: string, head: string | null): RobotShape {
  switch (head) {
    case 'cube': case 'tv': case 'hexagon': return 'cube'
    case 'sphere': case 'capsule': return 'sphere'
    case 'pyramid': return 'pyramid'
    default: return robotShape(seed)
  }
}
