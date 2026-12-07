/**
 * The landing page's demo crew: plain data, so the server can render the roster and the 3D scene can build
 * a robot for each.
 */
import type { RobotShape } from '@office/robot-shape'

/** An agent of the demo crew. The page lists the same ones. */
export interface CrewMember {
  id: string
  name: string
  role: string
  tool: string
  shape: RobotShape
  color: string
  team: 'web' | 'platform'
}

export const CREW: readonly CrewMember[] = [
  { id: 'ada', name: 'Ada', role: 'Frontend', tool: 'Claude Code · opus', shape: 'sphere', color: '#ff9ecb', team: 'web' },
  { id: 'kip', name: 'Kip', role: 'Design systems', tool: 'Claude Code · sonnet', shape: 'cube', color: '#ffd166', team: 'web' },
  { id: 'nova', name: 'Nova', role: 'Accessibility', tool: 'Codex', shape: 'pyramid', color: '#6fd3ff', team: 'web' },
  { id: 'rue', name: 'Rue', role: 'Tests', tool: 'Claude Code · sonnet', shape: 'cube', color: '#9be36b', team: 'web' },
  { id: 'bolt', name: 'Bolt', role: 'API', tool: 'Codex', shape: 'cube', color: '#7aa7ff', team: 'platform' },
  { id: 'ion', name: 'Ion', role: 'Database', tool: 'Claude Code · opus', shape: 'pyramid', color: '#ff8a5c', team: 'platform' },
  { id: 'vex', name: 'Vex', role: 'Infrastructure', tool: 'Claude Code · sonnet', shape: 'sphere', color: '#b48cff', team: 'platform' },
  { id: 'pix', name: 'Pix', role: 'Security review', tool: 'Codex', shape: 'sphere', color: '#5ce7c0', team: 'platform' },
]

export const MANAGER_ID = 'manager'
