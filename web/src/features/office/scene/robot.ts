import * as THREE from 'three'
import { C, lerp, type Kit } from './kit'
import type { LoungeKind } from './lounge'
import type { RobotShape } from './robot-shape'

/** Where a robot is: at its desk, or resting in the lounge. */
export type Activity = 'desk' | LoungeKind

export interface Robot {
  root: THREE.Group
  spine: THREE.Group
  head: THREE.Group
  eyes: THREE.Mesh[]
  eyeMat: THREE.MeshBasicMaterial
  arms: { shoulder: THREE.Group; elbow: THREE.Group; side: number }[]
  /** Hip and knee of each leg: bent on a chair, straight when standing. */
  legs: { hip: THREE.Group; knee: THREE.Group }[]
  /** Held in the right hand in the lounge. */
  cup: THREE.Group
  paddle: THREE.Group
  /** The manager thinks, hand to chin, instead of typing. */
  thinks: boolean
  activity: Activity
}

/** Height of the robot's root above the floor when it stands (legs straight, feet on the floor). */
export const STAND_Y = 0.775
/** Seconds the ping pong ball takes there and back. */
export const PONG = 1.6

const DIM = new THREE.Color('#6f7f99')
const BRIGHT = new THREE.Color(C.mint)

/** A seated robot looking along -z: a big head of its own shape, a small body, mint eyes. */
export function buildRobot(k: Kit, shape: RobotShape, color: string): Robot {
  const shell = k.std(C.white, 0.42, 0.02), joint = k.std(C.joint, 0.5, 0.2), face = k.std(C.face, 0.22, 0.1), own = k.std(color, 0.55)
  const root = new THREE.Group()
  const spine = new THREE.Group()
  spine.position.y = 0.06
  root.add(spine)
  spine.add(k.mesh(k.cap(0.13, 0.06), joint, 0, 0.05, 0))
  const body = k.mesh(k.cap(0.155, 0.14), shell, 0, 0.23, 0)
  body.scale.z = 0.86
  spine.add(body, k.mesh(k.cyl(0.062, 0.075, 0.1, 14), joint, 0, 0.45, 0))
  // A ring at the neck in the agent's own colour.
  const ring = k.mesh(k.G('neckring', () => new THREE.TorusGeometry(0.085, 0.018, 8, 24)), own, 0, 0.415, 0, false)
  ring.rotation.x = Math.PI / 2
  spine.add(ring)

  const head = new THREE.Group()
  head.position.y = 0.48
  spine.add(head)
  let eyeY = 0.2, eyeZ = -0.215
  if (shape === 'cube') {
    head.add(k.mesh(k.rbox(0.44, 0.38, 0.4, 0.07), shell, 0, 0.2, 0), k.mesh(k.rbox(0.31, 0.25, 0.05, 0.06), face, 0, 0.19, -0.185))
  } else if (shape === 'sphere') {
    const ball = k.mesh(k.sph(0.235, 32, 24), shell, 0, 0.21, 0)
    // The face lies on the ball: a flattened, slightly smaller one pushed forward.
    const mask = k.mesh(k.sph(0.16, 28, 20), face, 0, 0.2, -0.135)
    mask.scale.set(1, 0.86, 0.72)
    head.add(ball, mask)
    eyeZ = -0.255
  } else if (shape === 'pyramid') {
    const h = k.mesh(k.prism(3, 0.225, 0.2, 0.075, Math.PI / 2), shell, 0, 0.16, 0)
    const f = k.mesh(k.prism(3, 0.135, 0.02, 0.04, Math.PI / 2), face, 0, 0.145, -0.165)
    head.add(h, f)
    eyeY = 0.12
    eyeZ = -0.222
  } else {
    const h = k.mesh(k.prism(6, 0.235, 0.2, 0.055), shell, 0, 0.22, 0)
    const f = k.mesh(k.prism(6, 0.155, 0.02, 0.035), face, 0, 0.22, -0.145)
    head.add(h, f)
    eyeY = 0.22
    eyeZ = -0.197
  }
  const eyeMat = new THREE.MeshBasicMaterial({ color: DIM, toneMapped: false })
  const eyes = [-1, 1].map((s) => {
    const e = k.mesh(k.rbox(0.032, 0.088, 0.012, 0.006), eyeMat, s * 0.052, eyeY, eyeZ, false)
    head.add(e)
    return e
  })
  for (const s of [-1, 1]) {
    const x = shape === 'pyramid' ? 0.19 : shape === 'hexagon' ? 0.265 : 0.232
    const ear = k.mesh(k.cyl(0.062, 0.062, 0.035, 20), own, s * x, eyeY, 0.01)
    ear.rotation.z = Math.PI / 2
    if (shape !== 'pyramid') head.add(ear)
  }

  const arms = [-1, 1].map((side) => {
    const shoulder = new THREE.Group()
    shoulder.position.set(side * 0.18, 0.33, -0.02)
    spine.add(shoulder)
    shoulder.add(k.mesh(k.sph(0.06), joint), k.mesh(k.cap(0.045, 0.12), shell, 0, -0.12, 0))
    const elbow = new THREE.Group()
    elbow.position.y = -0.24
    shoulder.add(elbow)
    elbow.add(k.mesh(k.sph(0.044), joint), k.mesh(k.cap(0.046, 0.1), shell, 0, -0.11, 0), k.mesh(k.cyl(0.045, 0.045, 0.02, 16), joint, 0, -0.195, 0, false))
    const hand = k.mesh(k.sph(0.05), shell, 0, -0.24, 0)
    hand.scale.set(0.9, 1, 0.7)
    elbow.add(hand)
    return { shoulder, elbow, side }
  })
  // The right hand's things for the lounge: a mug (kept upright in pose) and a paddle.
  const right = arms[1]!.elbow
  const cup = new THREE.Group()
  cup.position.y = -0.24
  cup.add(k.mesh(k.cyl(0.05, 0.044, 0.1, 18), k.std('#f4efe6', 0.4), 0, 0.02, -0.075, false), k.mesh(k.cyl(0.042, 0.042, 0.004, 18), k.std('#5b3a26', 0.3), 0, 0.068, -0.075, false))
  const handle = k.mesh(k.G('mughandle', () => new THREE.TorusGeometry(0.025, 0.008, 6, 12)), k.std('#f4efe6', 0.4), 0.05, 0.02, -0.075, false)
  handle.rotation.y = Math.PI / 2
  cup.add(handle)
  const paddle = new THREE.Group()
  paddle.position.y = -0.24
  const blade = k.mesh(k.cyl(0.11, 0.11, 0.018, 24), k.std('#d6455d', 0.5), 0, -0.17, -0.02, false)
  blade.rotation.x = Math.PI / 2
  paddle.add(blade, k.mesh(k.rbox(0.035, 0.1, 0.025, 0.01), k.std('#b8875e', 0.6), 0, -0.04, -0.02, false))
  right.add(cup, paddle)
  cup.visible = paddle.visible = false
  const legs = [-1, 1].map((side) => {
    const hip = new THREE.Group()
    hip.position.set(side * 0.09, 0.02, 0)
    const thigh = k.mesh(k.cap(0.06, 0.2), joint, 0, 0, -0.16)
    thigh.rotation.x = Math.PI / 2
    const knee = new THREE.Group()
    knee.position.z = -0.31
    knee.add(k.mesh(k.cap(0.055, 0.2), shell, 0, -0.18, 0), k.mesh(k.rbox(0.11, 0.08, 0.2, 0.035), joint, 0, -0.36, -0.04))
    hip.add(thigh, knee)
    root.add(hip)
    return { hip, knee }
  })
  // Big heads, small bodies.
  head.scale.setScalar(1.22)
  root.scale.setScalar(1.12)
  return { root, spine, head, eyes, eyeMat, arms, legs, cup, paddle, thinks: shape === 'hexagon', activity: 'desk' }
}

const smooth = (a: number, b: number, x: number) => {
  const u = Math.min(1, Math.max(0, (x - a) / (b - a)))
  return u * u * (3 - 2 * u)
}

/** `k`: 0 idle … 1 at work. In the lounge `ph` is the robot's own phase (coffee) or its side of the table (pong: 0 or 0.5). */
export function poseRobot(p: Robot, k: number, t: number, ph: number) {
  const stand = p.activity === 'pong'
  for (const l of p.legs) {
    l.hip.rotation.x = stand ? -Math.PI / 2 : 0
    l.knee.rotation.x = stand ? Math.PI / 2 : 0
  }
  p.cup.visible = p.activity === 'coffee'
  p.paddle.visible = stand
  if (p.activity === 'coffee') return poseCoffee(p, t, ph)
  if (stand) return posePong(p, t, ph)
  p.spine.scale.y = 1 + Math.sin(t * 1.6 + ph) * 0.008
  p.spine.rotation.x = lerp(0.04 + Math.sin(t * 0.25 + ph) * 0.02, -0.08, k)
  const look = Math.sin(t * 0.35 + ph) * Math.max(0, Math.sin(t * 0.13 + ph * 2)) * 0.8
  p.head.rotation.y = lerp(look, Math.sin(t * 0.9 + ph) * 0.06, k)
  p.head.rotation.x = lerp(-0.02, -0.1 + Math.sin(t * 2.1 + ph) * 0.02, k)
  p.head.rotation.z = p.thinks ? 0.09 : Math.sin(t * 0.21 + ph) * 0.04 * (1 - k)
  // A blink every few seconds.
  const b = (t * 0.27 + ph) % 1
  const open = b > 0.975 ? 0.12 : 1
  for (const e of p.eyes) e.scale.y = open
  p.eyeMat.color.copy(DIM).lerp(BRIGHT, k)
  for (const a of p.arms) {
    if (p.thinks && a.side === 1) {
      a.shoulder.rotation.set(0.75, 0, -0.3)
      a.elbow.rotation.x = 2.05 + Math.sin(t * 0.8) * 0.03
      continue
    }
    const type = Math.sin(t * 14 + ph + a.side * 1.4)
    // At work the forearms lie flat, hands on the keyboard; idle they rest lower, near the desk's edge.
    a.shoulder.rotation.x = lerp(0.75, 1.08 + type * 0.03, k)
    a.shoulder.rotation.z = a.side * -0.1
    a.elbow.rotation.x = lerp(0.85, 0.5 + Math.max(0, type) * 0.1, k)
  }
  p.root.rotation.y = (1 - k) * Math.sin(t * 0.2 + ph) * 0.14
}

/** Seated with a mug: sips now and then, looks around. */
function poseCoffee(p: Robot, t: number, ph: number) {
  p.spine.scale.y = 1 + Math.sin(t * 1.4 + ph) * 0.008
  p.spine.rotation.x = 0.1
  const s = (t * 0.16 + ph) % 1
  const sip = smooth(0.72, 0.8, s) * (1 - smooth(0.92, 0.99, s))
  p.head.rotation.y = Math.sin(t * 0.3 + ph) * 0.5 * (1 - sip)
  p.head.rotation.x = lerp(0.02, -0.18, sip)
  p.head.rotation.z = Math.sin(t * 0.21 + ph) * 0.04
  blink(p, t, ph)
  p.eyeMat.color.copy(DIM).lerp(BRIGHT, 0.25)
  for (const a of p.arms) {
    a.shoulder.rotation.z = a.side * -0.1
    if (a.side === 1) {
      a.shoulder.rotation.x = lerp(0.5, 0.62, sip)
      a.elbow.rotation.x = lerp(1.05, 2.2, sip)
    } else {
      a.shoulder.rotation.x = 0.55
      a.elbow.rotation.x = 0.75
    }
  }
  // The mug stays upright, whatever the arm does.
  const r = p.arms[1]!
  p.cup.rotation.x = -(r.shoulder.rotation.x + r.elbow.rotation.x + p.spine.rotation.x)
  p.root.rotation.y = 0
}

/** Standing at the table: the right arm hits when the ball comes (`ph`: 0 or 0.5 of the rally), feet shuffle. */
function posePong(p: Robot, t: number, ph: number) {
  const c = (t / PONG + ph) % 1
  const hit = Math.cos(c * Math.PI * 2)
  p.spine.scale.y = 1
  p.spine.rotation.x = 0.08 + Math.max(0, hit) * 0.06
  p.root.position.x = Math.sin(t * 2.2 + ph * 7) * 0.06
  p.root.rotation.y = 0
  p.head.rotation.y = Math.sin(c * Math.PI * 2) * 0.25
  p.head.rotation.x = 0.05
  p.head.rotation.z = 0
  blink(p, t, ph)
  p.eyeMat.color.copy(DIM).lerp(BRIGHT, 0.4)
  for (const a of p.arms) {
    if (a.side === 1) {
      a.shoulder.rotation.x = 0.85 + hit * 0.35
      a.shoulder.rotation.z = -0.25 - Math.sin(c * Math.PI * 2) * 0.35
      a.elbow.rotation.x = 0.7 - hit * 0.2
    } else {
      a.shoulder.rotation.x = 0.35
      a.shoulder.rotation.z = 0.25
      a.elbow.rotation.x = 0.8
    }
  }
}

function blink(p: Robot, t: number, ph: number) {
  const open = (t * 0.27 + ph) % 1 > 0.975 ? 0.12 : 1
  for (const e of p.eyes) e.scale.y = open
}
