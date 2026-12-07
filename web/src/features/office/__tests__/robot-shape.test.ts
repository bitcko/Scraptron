import { describe, expect, it } from 'vitest'
import { ROBOT_AVATARS, robotHeadOf } from '@/ui/robot-avatars'
import { agentShape, robotShape, SHAPES } from '../scene/robot-shape'

describe('Robots', () => {
  it('keep their head shape, and all three shapes are used', () => {
    const names = ['backend-dev', 'frontend-dev', 'mobile-dev', 'devops', 'reviewer', 'planner', 'copywriter', 'ux-designer', 'ios-dev', 'codex-dev']
    expect(names.map(robotShape)).toEqual(names.map(robotShape))
    expect(new Set(names.map(robotShape))).toEqual(new Set(SHAPES))
  })
  it("leave the hexagon to the manager", () => expect(SHAPES).not.toContain('hexagon'))
  it('follow a chosen robot avatar, with the nearest head the office has', () => {
    // robot:01 is a cube, :02 a sphere, :03 a pyramid, :04 a hexagon, :05 a TV, :06 a capsule.
    expect(ROBOT_AVATARS.slice(0, 6).map((a) => agentShape('backend-dev', robotHeadOf(a)))).toEqual(['cube', 'sphere', 'pyramid', 'cube', 'cube', 'sphere'])
    // Every robot avatar gets one of the agents' shapes, never the manager's hexagon.
    for (const a of ROBOT_AVATARS) expect(SHAPES).toContain(agentShape('x', robotHeadOf(a)))
    // An emoji or no avatar: the shape still comes from the name.
    for (const a of ['', '🦊', 'AB']) expect(agentShape('backend-dev', robotHeadOf(a))).toBe(robotShape('backend-dev'))
  })
})
