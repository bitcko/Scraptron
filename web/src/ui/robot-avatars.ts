/**
 * Robot avatars as data: twenty little robots in the style of the office's 3D agents. An agent's avatar holds
 * one as `robot:01` … `robot:20`, which fits the server's avatar text; anything else in the avatar is an emoji
 * or initials. No React here, so the 3D office can read it too (`robots.tsx` draws them).
 */

export type RobotHead = 'cube' | 'sphere' | 'pyramid' | 'hexagon' | 'tv' | 'capsule'
export type RobotEyes = 'bars' | 'dots' | 'visor' | 'cyclops' | 'happy' | 'sleepy'
export type RobotTop = 'none' | 'ball' | 'twin' | 'bolt'
export type RobotMouth = 'none' | 'grille' | 'smile'
export interface RobotDesign { head: RobotHead; eyes: RobotEyes; top: RobotTop; ears: boolean; mouth: RobotMouth; accent: string }

const MINT = '#5ce7c0', PINK = '#ff9ecb', YELLOW = '#ffd166', BLUE = '#7aa7ff', VIOLET = '#a89aff', ORANGE = '#ff9f5a', RED = '#ff6b7a'

const d = (head: RobotHead, eyes: RobotEyes, top: RobotTop, ears: boolean, mouth: RobotMouth, accent: string): RobotDesign => ({ head, eyes, top, ears, mouth, accent })

/** The twenty robots, in the order the picker shows them. */
export const ROBOTS: readonly RobotDesign[] = [
  d('cube', 'bars', 'ball', true, 'none', MINT),
  d('sphere', 'bars', 'none', true, 'none', PINK),
  d('pyramid', 'bars', 'none', false, 'none', YELLOW),
  d('hexagon', 'bars', 'twin', true, 'none', VIOLET),
  d('tv', 'visor', 'none', true, 'none', BLUE),
  d('capsule', 'dots', 'ball', false, 'none', ORANGE),
  d('cube', 'happy', 'none', true, 'smile', PINK),
  d('sphere', 'cyclops', 'ball', true, 'none', MINT),
  d('tv', 'dots', 'twin', true, 'grille', YELLOW),
  d('capsule', 'visor', 'bolt', true, 'none', RED),
  d('hexagon', 'happy', 'ball', false, 'none', BLUE),
  d('cube', 'visor', 'twin', false, 'grille', MINT),
  d('sphere', 'sleepy', 'bolt', true, 'none', VIOLET),
  d('pyramid', 'dots', 'ball', false, 'none', PINK),
  d('tv', 'happy', 'ball', true, 'smile', ORANGE),
  d('capsule', 'cyclops', 'none', true, 'none', YELLOW),
  d('cube', 'dots', 'bolt', true, 'smile', BLUE),
  d('sphere', 'visor', 'twin', false, 'none', RED),
  d('hexagon', 'dots', 'none', true, 'grille', MINT),
  d('tv', 'sleepy', 'ball', true, 'none', PINK),
]

const PREFIX = 'robot:'
/** Every robot avatar's value, `robot:01` … `robot:20`. */
export const ROBOT_AVATARS: readonly string[] = ROBOTS.map((_, i) => `${PREFIX}${String(i + 1).padStart(2, '0')}`)

/** Which robot an avatar is (0-based), or null when it is an emoji, initials or empty. */
export function robotIndex(avatar: string): number | null {
  const i = ROBOT_AVATARS.indexOf(avatar)
  return i < 0 ? null : i
}

/** The head of the robot an avatar is, or null when it isn't one. */
export function robotHeadOf(avatar: string): RobotHead | null {
  const i = robotIndex(avatar)
  return i === null ? null : ROBOTS[i]!.head
}
