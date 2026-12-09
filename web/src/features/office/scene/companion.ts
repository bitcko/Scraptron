import * as THREE from 'three'
import { buildRobot, poseRobot, type Robot } from './robot'
import type { RobotShape } from './robot-shape'
import { C, Kit, lerp } from './kit'

/** What the agent does: working types on a floating laptop, active looks around, inactive dozes. */
export type CompanionMood = 'working' | 'active' | 'inactive'

export interface CompanionLook {
  /** Its head shape and its own colour. */
  shape: RobotShape
  color: string
}

const PAD: Record<CompanionMood, string> = { working: C.mint, active: C.violetSoft, inactive: '#8d86a8' }
/** Frames a second: a small, always-on picture needs no more, and it saves the battery. */
const FPS = 30

/**
 * One office robot floating on a glowing pad, in a small transparent canvas: the floating agent that sits in a
 * corner of every page. It follows the pointer with its head while hovered, waves, and jumps when clicked.
 * No React, like the rest of the office scene.
 */
export class CompanionScene {
  private readonly renderer: THREE.WebGLRenderer
  private readonly scene = new THREE.Scene()
  private readonly camera = new THREE.PerspectiveCamera(30, 1, 0.1, 20)
  private readonly kit = new Kit()
  private readonly holder = new THREE.Group()
  private readonly pad: THREE.Mesh
  private readonly padMat: THREE.MeshBasicMaterial
  private readonly laptop: THREE.Group
  private robot: Robot | null = null
  private look: CompanionLook | null = null
  private mood: CompanionMood = 'inactive'
  private hover = false
  private pointer = { x: 0, y: 0 }
  /** Seconds since the last click: drives the jump and the spin. */
  private hop = 99
  /** 0 → 1 as the mood's pose settles in. */
  private k = 0
  private frame = 0
  private last = 0
  private readonly clock = new THREE.Clock()
  private readonly still: boolean
  private readonly resize: ResizeObserver

  private readonly host: HTMLElement

  constructor(host: HTMLElement, opts: { reducedMotion?: boolean } = {}) {
    this.host = host
    this.still = !!opts.reducedMotion
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'low-power' })
    this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1))
    this.renderer.setClearColor(0x000000, 0)
    this.renderer.outputColorSpace = THREE.SRGBColorSpace
    this.renderer.domElement.style.cssText = 'display:block;width:100%;height:100%'
    host.appendChild(this.renderer.domElement)

    // The robot looks along -z, so the camera stands in front of it.
    this.camera.position.set(0, 0.6, -3.05)
    this.camera.lookAt(0, 0.42, 0)
    this.scene.add(new THREE.HemisphereLight('#f4efff', '#3c2a8c', 2.1))
    const key = new THREE.DirectionalLight('#ffffff', 2.2)
    key.position.set(-1.5, 2.5, -2.5)
    this.scene.add(key)

    this.padMat = new THREE.MeshBasicMaterial({ color: PAD.inactive, transparent: true, opacity: 0.55, toneMapped: false, depthWrite: false })
    this.pad = new THREE.Mesh(new THREE.RingGeometry(0.18, 0.42, 40), this.padMat)
    this.pad.rotation.x = -Math.PI / 2
    this.pad.position.y = -0.5
    this.scene.add(this.pad)

    // The laptop it types on while working: hands rest on it, its screen faces the robot and the camera sees
    // the lid's back, low enough to leave the face and body in view.
    this.laptop = new THREE.Group()
    const k = this.kit
    const metal = k.std(C.joint, 0.5, 0.3)
    this.laptop.add(k.mesh(k.rbox(0.4, 0.02, 0.22, 0.008), metal, 0, 0, 0, false))
    const lid = new THREE.Group()
    lid.position.set(0, 0.01, -0.11)
    lid.rotation.x = -0.3
    lid.add(k.mesh(k.rbox(0.4, 0.2, 0.016, 0.008), metal, 0, 0.1, 0, false), k.mesh(k.rbox(0.36, 0.16, 0.004, 0.004), k.glow(C.mint), 0, 0.1, 0.01, false))
    // A small glowing mark on the lid's back, the side the camera sees.
    const mark = k.mesh(k.sph(0.022, 12, 8), k.glow(C.mint), 0, 0.1, -0.012, false)
    mark.scale.z = 0.3
    lid.add(mark)
    this.laptop.add(lid)
    this.laptop.position.set(0, 0.18, -0.42)
    this.laptop.visible = false
    this.holder.add(this.laptop)
    this.scene.add(this.holder)

    this.resize = new ResizeObserver(() => this.fit())
    this.resize.observe(host)
    this.fit()
    if (!this.still) this.loop()
  }

  /** Which agent it is: a new head or colour rebuilds the robot. */
  setLook(look: CompanionLook) {
    if (this.look && this.look.shape === look.shape && this.look.color === look.color) return
    this.look = look
    if (this.robot) {
      this.holder.remove(this.robot.root)
      this.robot.eyeMat.dispose()
    }
    this.robot = buildRobot(this.kit, look.shape, look.color)
    this.holder.add(this.robot.root)
    this.draw()
  }

  setMood(mood: CompanionMood) {
    if (mood === this.mood) return
    this.mood = mood
    this.padMat.color.set(PAD[mood])
    this.laptop.visible = mood === 'working'
    this.draw()
  }

  /** The pointer over it (`x`, `y` from -1 to 1 across the canvas), or null when it left. */
  setPointer(at: { x: number; y: number } | null) {
    this.hover = !!at
    if (at) this.pointer = at
    this.draw()
  }

  /** A click: a small jump and a spin. */
  poke() {
    this.hop = 0
    this.draw()
  }

  dispose() {
    cancelAnimationFrame(this.frame)
    this.resize.disconnect()
    this.robot?.eyeMat.dispose()
    this.pad.geometry.dispose()
    this.padMat.dispose()
    this.kit.dispose()
    this.renderer.dispose()
    this.renderer.domElement.remove()
  }

  private fit() {
    const w = Math.max(1, this.host.clientWidth), h = Math.max(1, this.host.clientHeight)
    this.renderer.setSize(w, h, false)
    this.camera.aspect = w / h
    this.camera.updateProjectionMatrix()
    this.draw()
  }

  /** With reduced motion there is no loop: one still picture after each change. */
  private draw() {
    if (this.still) this.render(0, 1)
  }

  private loop = () => {
    this.frame = requestAnimationFrame(this.loop)
    const now = performance.now()
    if (now - this.last < 1000 / FPS - 2) return
    const dt = Math.min(0.1, (now - (this.last || now)) / 1000)
    this.last = now
    this.render(this.clock.getElapsedTime(), dt)
  }

  private render(t: number, dt: number) {
    const r = this.robot
    if (r) {
      const want = this.mood === 'working' ? 1 : this.mood === 'active' ? 0.25 : 0
      this.k = this.still ? want : lerp(this.k, want, Math.min(1, dt * 4))
      poseRobot(r, this.k, t, 0.7)
      const moving = !this.still
      // Floating: a slow bob, quicker while working.
      const bob = moving ? Math.sin(t * (this.mood === 'working' ? 2.6 : 1.4)) * 0.035 : 0
      this.hop += dt
      const jump = moving && this.hop < 0.6 ? Math.sin((this.hop / 0.6) * Math.PI) * 0.28 : 0
      this.holder.position.y = bob + jump
      this.holder.rotation.y = moving && this.hop < 0.6 ? (this.hop / 0.6) * Math.PI * 2 : 0
      if (this.mood === 'inactive' && !this.hover) {
        // Dozing: head down, eyes nearly shut.
        r.head.rotation.x = -0.22
        for (const e of r.eyes) e.scale.y = 0.15
      }
      if (this.hover) {
        // Looks at the pointer and waves.
        r.head.rotation.y = -this.pointer.x * 0.6
        r.head.rotation.x = this.pointer.y * 0.25
        for (const e of r.eyes) e.scale.y = 1
        const wave = r.arms.find((a) => a.side === -1)!
        wave.shoulder.rotation.set(2.75, 0, -0.25 + (moving ? Math.sin(t * 9) * 0.3 : 0))
        wave.elbow.rotation.x = 0.35
      }
      const s = this.hover ? 1.06 : 1
      this.holder.scale.setScalar(lerp(this.holder.scale.x || 1, s, this.still ? 1 : Math.min(1, dt * 10)))
      this.pad.scale.setScalar(1 + (moving ? Math.sin(t * 2.2) * 0.06 : 0) - bob)
      this.padMat.opacity = this.mood === 'inactive' ? 0.35 : 0.6
    }
    this.renderer.render(this.scene, this.camera)
  }
}
