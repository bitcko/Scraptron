// The 3D office (three.js, no React): an orbital workshop after design/scraptron/illustrations, open like
// the landing page's. A rug per team, a desk and a robot per agent, a lounge for breaks, and a raised
// hexagon in front where the manager stands before the board.
// The screen component feeds it data and status; it reports clicks on robots.
import * as THREE from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js'
import { CSS2DObject, CSS2DRenderer } from 'three/addons/renderers/CSS2DRenderer.js'
import { MARK } from '@/ui/logo'
import { robotHeadOf, robotIndex } from '@/ui/robot-avatars'
import { C, canvasTex, Kit, pick, rng } from './kit'
import { seatLounge, type LoungeKind } from './lounge'
import { buildRobot, PONG, poseRobot, STAND_Y, type Robot } from './robot'
import { agentShape } from './robot-shape'
import { buildHull, buildSpace } from './station'
import { buildSystem, type SystemBody } from './system'
import { buildTraffic } from './traffic'
export { HOME } from './system'

export interface SceneAgent {
  id: string
  label: string
  role: string
  /** Emoji avatar, or empty. */
  avatar: string
  color: string
  /** Seed for the look (head shape, things on the desk). */
  seed: string
}
export interface SceneRoom {
  id: string
  name: string
  color: string
  agents: SceneAgent[]
}
export interface DeskStatus {
  working: boolean
  title?: string
  detail?: string
  /** Open tasks assigned to this agent, and the next one (shown on the desk and the name tag). */
  tasks?: number
  next?: string
}

const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2)
const PITCH_X = 2.5, ROW_Z = 2.75, LOBBY_D = 6.4
/** The manager's hexagon: its radius and height. */
const HEX_R = 2.45, HEX_H = 0.38
/** The id the manager's robot reports when it is clicked. */
export const MANAGER = '@manager'
/** The room id of the lounge, where agents rest while they don't work. */
export const LOUNGE = '@lounge'
/** Words the scene shows (it has no translations of its own). */
export interface SceneLabels { manager: string; lounge: string; loungeSub: string; home: string; board: string; boardIdle: string }

/**
 * `place`: where the robot is (-1 its desk, else a lounge place), `want`: where it goes next, `beam`: 1 there,
 * 0 gone (it beams out, then in at the other place). `placed`: it has been put somewhere once.
 */
interface Desk { place: number; want: number; beam: number; placed: boolean; id: string; group: THREE.Group; robot: Robot; screen: THREE.MeshStandardMaterial; halo: THREE.SpriteMaterial; strip: THREE.MeshBasicMaterial; ring: THREE.Mesh; ringMat: THREE.MeshBasicMaterial; tag: HTMLDivElement; bubble: HTMLDivElement; chip: HTMLElement; notes: THREE.Object3D[]; k: number; target: number; phase: number }
/** `lift`: the name tag a little higher, so tags of neighbours on the sofa don't cover each other. */
interface LoungePlace { holder: THREE.Group; kind: LoungeKind; y: number; side: number; lift: number }
/** The manager's board, drawn again whenever the work changes. */
interface Board { ctx: CanvasRenderingContext2D; tex: THREE.CanvasTexture; key: string }

export class OfficeScene {
  private readonly renderer: THREE.WebGLRenderer
  private readonly labels: CSS2DRenderer
  private readonly scene = new THREE.Scene()
  private readonly camera = new THREE.PerspectiveCamera(38, 1, 0.1, 6000)
  private readonly controls: OrbitControls
  private readonly office = new THREE.Group()
  private readonly hemi = new THREE.HemisphereLight(0xcfc2ff, 0x1a1640, 0.9)
  private readonly sun = new THREE.DirectionalLight(0xe9dcff, 2)
  /** Violet light from the planet's side, so shapes stand out against space. */
  private readonly rim = new THREE.DirectionalLight(0x8a6bff, 1.2)
  private readonly kit = new Kit()
  private readonly space = buildSpace()
  /** The sun and the planets (one per project); rebuilt when the projects change. */
  private system: ReturnType<typeof buildSystem> | null = null
  /** Starships, the mothership and the rocks: the sci-fi scenery, which can be turned off. */
  private readonly traffic: ReturnType<typeof buildTraffic>
  private systemKey = ''
  private readonly themed: { mat: THREE.MeshStandardMaterial; light: number; dark: number }[] = []
  private readonly lights: THREE.PointLight[] = []
  private desks = new Map<string, Desk>()
  private places: LoungePlace[] = []
  private ball: THREE.Mesh | null = null
  /** Lounge places of resting agents, kept across rebuilds so nobody moves for nothing. */
  private seating = new Map<string, number>()
  private rooms = new Map<string, THREE.Box3>()
  /** Agents' names by id, for the board. */
  private names = new Map<string, string>()
  private planBoard: Board | null = null
  private hitboxes: THREE.Mesh[] = []
  private building = new THREE.Box3()
  /** `reach`: how far the camera may zoom out once it arrives (far for the solar system, near for the office). */
  private flight: { t0: number; fromT: THREE.Vector3; fromP: THREE.Vector3; toT: THREE.Vector3; toP: THREE.Vector3; reach: number } | null = null
  private selected: string | null = null
  private dark = false
  private insetRight = 0
  private readonly clock = new THREE.Clock()
  private readonly tex: Record<string, THREE.Texture>
  private readonly ro: ResizeObserver
  private readonly mo: MutationObserver
  /** Space held: dragging moves the view (a hand) instead of turning it. */
  private hand = false
  /** Arrow keys and WASD held down: the view glides while they are. */
  private readonly keys = new Set<string>()
  private readonly offKeys: () => void

  private readonly host: HTMLElement
  private readonly onPick: (agentId: string) => void
  private readonly words: SceneLabels
  private readonly still = matchMedia('(prefers-reduced-motion: reduce)')
  private readonly deckMat: THREE.MeshStandardMaterial

  constructor(host: HTMLElement, onPick: (agentId: string) => void, words: SceneLabels) {
    this.host = host
    this.onPick = onPick
    this.words = words
    this.dark = document.documentElement.classList.contains('dark')
    this.deckMat = this.themedMat(0xb9aecb, 0x93869f, 0.75)
    this.renderer = new THREE.WebGLRenderer({ antialias: true })
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2))
    this.renderer.shadowMap.enabled = true
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping
    host.appendChild(this.renderer.domElement)
    this.renderer.domElement.style.touchAction = 'none'
    const labelHost = document.createElement('div')
    // CSS2DRenderer gives every label a z-index for depth; its own stacking context keeps those inside the
    // scene, under the panels drawn over the office (chat, board).
    labelHost.style.cssText = 'position:absolute;inset:0;pointer-events:none;overflow:hidden;z-index:0;isolation:isolate'
    host.appendChild(labelHost)
    this.labels = new CSS2DRenderer({ element: labelHost })

    this.controls = new OrbitControls(this.camera, this.renderer.domElement)
    this.controls.enableDamping = true
    this.controls.maxPolarAngle = Math.PI * 0.47
    this.controls.minDistance = 2.5
    this.controls.maxDistance = 120
    this.controls.addEventListener('start', () => (this.flight = null))
    // Moving glides over the floor, not up into the sky.
    this.controls.screenSpacePanning = false

    this.sun.position.set(-12, 26, 20)
    this.sun.castShadow = true
    this.sun.shadow.mapSize.set(2048, 2048)
    this.sun.shadow.bias = -0.0004
    this.sun.shadow.normalBias = 0.02
    // Image-based light from a neutral studio room: soft fill, real reflections on desks, screens and metal.
    const pmrem = new THREE.PMREMGenerator(this.renderer)
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture
    pmrem.dispose()
    this.rim.position.set(-30, 12, -40)
    this.scene.background = new THREE.Color(C.space)
    this.traffic = buildTraffic(this.kit)
    this.scene.add(this.space.group, this.hemi, this.sun, this.sun.target, this.rim, this.office, this.traffic.group)

    this.tex = {
      panels: canvasTex(512, 512, (g) => {
        // Plates of slightly different age, with seams and a few scratches.
        const r = rng('panels')
        for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) {
          const v = 224 + Math.floor(r() * 31)
          g.fillStyle = `rgb(${v},${v},${v})`
          g.fillRect(x * 128, y * 128, 128, 128)
        }
        g.strokeStyle = 'rgba(40,30,80,.28)'
        g.lineWidth = 3
        for (let i = 0; i <= 4; i++) { g.strokeRect(i * 128, -4, 0, 520); g.strokeRect(-4, i * 128, 520, 0) }
        g.strokeStyle = 'rgba(40,30,80,.10)'
        g.lineWidth = 2
        for (let i = 0; i < 26; i++) { const x = r() * 512, y = r() * 512; g.beginPath(); g.moveTo(x, y); g.lineTo(x + (r() - 0.5) * 90, y + (r() - 0.5) * 24); g.stroke() }
      }, true),
      code: this.codeTex(),
      glow: canvasTex(128, 128, (g) => {
        const gr = g.createRadialGradient(64, 64, 0, 64, 64, 64)
        gr.addColorStop(0, 'rgba(255,255,255,1)')
        gr.addColorStop(0.35, 'rgba(255,255,255,.45)')
        gr.addColorStop(1, 'rgba(255,255,255,0)')
        g.fillStyle = gr
        g.fillRect(0, 0, 128, 128)
      }),
    }

    // pointer: hover cursor, click to pick a person
    let down: [number, number] | null = null
    const el = this.renderer.domElement
    el.addEventListener('pointerdown', (e) => {
      down = [e.clientX, e.clientY]
      if (this.hand) el.style.cursor = 'grabbing'
    })
    el.addEventListener('pointerup', (e) => {
      if (this.hand) el.style.cursor = 'grab'
      else if (down && Math.hypot(e.clientX - down[0], e.clientY - down[1]) < 5) {
        const id = this.pickAt(e)
        if (id) this.onPick(id)
      }
      down = null
    })
    el.addEventListener('pointermove', (e) => {
      if (!this.hand) el.style.cursor = this.pickAt(e) ? 'pointer' : ''
    })
    // Space and drag moves the view like a hand; arrow keys and WASD glide. Not while typing somewhere.
    const typing = (e: KeyboardEvent) => e.target instanceof HTMLElement && (e.target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName))
    const MOVE = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'KeyW', 'KeyA', 'KeyS', 'KeyD']
    const setHand = (on: boolean) => {
      this.hand = on
      this.controls.mouseButtons.LEFT = on ? THREE.MOUSE.PAN : THREE.MOUSE.ROTATE
      el.style.cursor = on ? 'grab' : ''
    }
    const onDown = (e: KeyboardEvent) => {
      if (typing(e) || e.metaKey || e.ctrlKey || e.altKey || !host.isConnected || host.offsetParent === null) return
      if (e.code === 'Space') {
        e.preventDefault()
        if (!this.hand) setHand(true)
      } else if (MOVE.includes(e.code)) {
        e.preventDefault()
        this.keys.add(e.code)
        this.flight = null
      }
    }
    const onUp = (e: KeyboardEvent) => {
      if (e.code === 'Space' && this.hand) setHand(false)
      this.keys.delete(e.code)
    }
    const onBlur = () => {
      if (this.hand) setHand(false)
      this.keys.clear()
    }
    window.addEventListener('keydown', onDown)
    window.addEventListener('keyup', onUp)
    window.addEventListener('blur', onBlur)
    this.offKeys = () => {
      window.removeEventListener('keydown', onDown)
      window.removeEventListener('keyup', onUp)
      window.removeEventListener('blur', onBlur)
    }

    this.deckMat.map = this.tex.panels!.clone()
    this.deckMat.map.repeat.set(0.16, 0.16)
    this.ro = new ResizeObserver(() => this.resize())
    this.ro.observe(host)
    this.mo = new MutationObserver(() => this.applyTheme())
    this.mo.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] })
    this.applyTheme()
    this.resize()
    this.renderer.setAnimationLoop(() => this.frame())
  }

  dispose() {
    this.renderer.setAnimationLoop(null)
    this.offKeys()
    this.ro.disconnect()
    this.mo.disconnect()
    this.clearOffice()
    this.disposeTree(this.space.group)
    this.disposeTree(this.traffic.group)
    if (this.system) this.disposeTree(this.system.group)
    this.kit.dispose()
    for (const t of Object.values(this.tex)) t.dispose()
    for (const { mat } of this.themed) {
      mat.map?.dispose()
      mat.dispose()
    }
    this.scene.environment?.dispose()
    this.renderer.dispose()
    this.host.replaceChildren()
  }

  // ---------- public API ----------

  setRooms(rooms: SceneRoom[]) {
    const old = this.desks
    this.clearOffice()
    type Module = { group: THREE.Group; w: number; d: number; desks: Desk[]; id: string; name: string; sub: string; color: string }
    this.names = new Map(rooms.flatMap((r) => r.agents.map((a) => [a.id, a.label] as const)))
    const built: Module[] = rooms.map((r) => ({ ...this.buildRoom(r), id: r.id, name: r.name, sub: `${r.agents.length} ${r.agents.length === 1 ? 'desk' : 'desks'}`, color: r.color }))
    // A lounge at the end of the row, where agents rest while they don't work.
    if (rooms.length) built.push({ ...this.buildLounge(), desks: [], id: LOUNGE, name: this.words.lounge, sub: this.words.loungeSub, color: C.mint })
    // Open space between the teams, as on the landing page.
    const GAP = 1.1
    const total = Math.max(8, built.reduce((s, b) => s + b.w, 0) + GAP * (built.length - 1))
    let x = -total / 2
    for (const b of built) {
      b.group.position.set(x + b.w / 2, 0, -b.d / 2)
      this.office.add(b.group)
      const sign = this.totem(b.name, b.sub, b.color)
      sign.position.set(x + 1, 0, 0.4)
      this.office.add(sign)
      this.rooms.set(b.id, new THREE.Box3(new THREE.Vector3(x, 0, -b.d), new THREE.Vector3(x + b.w, 2.2, 1.2)))
      for (const d of b.desks) {
        const prev = old.get(d.id)
        if (prev) {
          d.k = prev.k
          d.target = prev.target
        }
        this.desks.set(d.id, d)
      }
      x += b.w + GAP
    }
    const lobby = this.buildLobby(total, old.get(MANAGER))
    lobby.position.set(0, 0, LOBBY_D / 2)
    this.office.add(lobby)
    const maxD = Math.max(7, ...built.map((b) => b.d))
    this.traffic.fit(total / 2 + 2.4)
    this.office.add(buildHull(this.kit, total, maxD, LOBBY_D, this.deckMat))
    // The hull reaches about 2 m past the rooms on every side (the solar panels further, and may be cut).
    this.building.set(new THREE.Vector3(-total / 2 - 2.4, -1.2, -maxD - 1.8), new THREE.Vector3(total / 2 + 2.4, 3.6, LOBBY_D + 1.8))
    this.office.updateMatrixWorld(true)
    const ext = Math.max(total, maxD + LOBBY_D) / 2 + 9
    Object.assign(this.sun.shadow.camera, { left: -ext, right: ext, top: ext, bottom: -ext, near: 1, far: 120 })
    this.sun.target.position.set(0, 0, (LOBBY_D - maxD) / 2)
    this.sun.position.set(-12, 26, 20).add(this.sun.target.position)
    this.sun.shadow.camera.updateProjectionMatrix()
    this.applyTheme()
    // The first time there is someone to see (the manager is always there).
    if (old.size <= 1) this.focusLobby(true)
  }

  setStatus(status: Map<string, DeskStatus>) {
    for (const d of this.desks.values()) {
      const s = status.get(d.id)
      d.target = s?.working ? 1 : 0
      d.tag.classList.toggle('working', !!s?.working)
      const n = s?.tasks ?? 0
      d.chip.hidden = n === 0
      d.chip.textContent = String(n)
      d.chip.title = s?.next ? `${n} open: next ${s.next}` : `${n} open`
      d.notes.forEach((note, i) => (note.visible = i < Math.min(n, d.notes.length)))
      d.bubble.hidden = !s?.working
      if (s?.working) {
        ;(d.bubble.firstChild as HTMLElement).textContent = s.title || 'Working'
        ;(d.bubble.lastChild as HTMLElement).textContent = s.detail ?? ''
      }
    }
    this.drawBoard(status)
    // Who isn't working rests in the lounge while there is room; the manager stays on the deck.
    const idle = [...this.desks.values()].filter((d) => d.id !== MANAGER && d.target === 0).map((d) => d.id)
    this.seating = seatLounge(this.seating, idle, this.places.map((p) => p.kind))
    for (const d of this.desks.values()) {
      if (d.id === MANAGER) continue
      d.want = this.seating.get(d.id) ?? -1
      // The first time, straight there: nobody beams around when the office opens.
      if (!d.placed || this.still.matches) {
        this.moveRobot(d, d.want)
        d.placed = true
      }
    }
  }

  /**
   * The planets: one per project, and the home planet for everyone. `focus` is the project whose office this
   * is (null: everyone's); a new focus moves the system until its planet is behind the station.
   */
  setSystem(bodies: SystemBody[], focus: string | null) {
    const key = JSON.stringify(bodies)
    if (key !== this.systemKey || !this.system) {
      if (this.system) {
        this.scene.remove(this.system.group)
        this.disposeTree(this.system.group)
      }
      this.system = buildSystem(bodies, this.words.home)
      this.systemKey = key
      this.scene.add(this.system.group)
      this.system.travel(focus, true)
      return
    }
    if (this.system.travel(focus, this.still.matches)) this.focusLobby()
  }

  /** Starships and rocks around the station, or a calm sky. */
  setSciFi(on: boolean) {
    this.traffic.group.visible = on
  }

  /** Zooms out to the whole solar system: every planet with its name, to pick one. */
  focusSystem() {
    if (!this.system) return
    const { center, radius } = this.system.extent()
    const dir = new THREE.Vector3(0.25, 0.75, 0.62).normalize()
    this.controls.maxDistance = 8000
    this.flyTo({ target: center, pos: center.clone().addScaledVector(dir, radius * 2.1) }, false, 8000)
  }

  select(agentId: string | null) {
    this.selected = agentId
    for (const d of this.desks.values()) d.tag.classList.toggle('selected', d.id === agentId)
  }

  /** Space on the right covered by a panel, so the view centres in the rest. */
  setInsetRight(px: number) {
    this.insetRight = px
    this.applyOffset()
  }

  focusLobby(instant = false) {
    this.flyTo(this.fit(this.building, new THREE.Vector3(0.12, 0.56, 0.82).normalize()), instant)
  }

  focusRoom(id: string) {
    const box = this.rooms.get(id)
    if (box) this.flyTo(this.fit(box, new THREE.Vector3(-0.22, 0.66, 0.72).normalize()))
  }

  focusAgent(id: string) {
    const d = this.desks.get(id)
    if (!d) return
    // Wherever the robot is now (its desk or the lounge), from in front of it and a little to the side.
    const holder = d.robot.root.parent ?? d.group
    const p = holder.localToWorld(d.place < 0 ? new THREE.Vector3(0, 0.51, 0.66) : new THREE.Vector3(0, this.places[d.place]!.y, 0))
    const q = holder.getWorldQuaternion(new THREE.Quaternion())
    const face = new THREE.Vector3(0, 0, -1).applyQuaternion(q).setY(0).normalize()
    const side = new THREE.Vector3(1, 0, 0).applyQuaternion(q).setY(0).normalize()
    // A standing robot is taller: look at its chest, from a little further away.
    const standing = this.places[d.place]?.kind === 'pong'
    const target = p.clone().add(new THREE.Vector3(0, standing ? 0.5 : 0.55, 0)).addScaledVector(face, 0.25)
    const far = standing ? 1.3 : 1
    this.flyTo({ target, pos: target.clone().addScaledVector(face, 2.6 * far).addScaledVector(side, 1.6 * far).add(new THREE.Vector3(0, 1.6 * far, 0)) })
  }

  // ---------- internals ----------

  private resize() {
    const w = this.host.clientWidth || 1, h = this.host.clientHeight || 1
    this.renderer.setSize(w, h)
    this.labels.setSize(w, h)
    this.camera.aspect = w / h
    this.applyOffset()
  }

  private applyOffset() {
    const w = this.host.clientWidth || 1, h = this.host.clientHeight || 1
    this.camera.setViewOffset(w, h, this.insetRight / 2, 0, w, h)
    this.camera.updateProjectionMatrix()
  }

  private applyTheme() {
    this.dark = document.documentElement.classList.contains('dark')
    const d = this.dark
    // It is always night out there; the light theme turns the workshop's own lights up.
    this.scene.environmentIntensity = d ? 0.2 : 0.42
    this.hemi.intensity = d ? 0.75 : 1.25
    this.sun.intensity = d ? 1.1 : 1.55
    this.rim.intensity = d ? 1.6 : 1.1
    for (const l of this.lights) l.intensity = d ? l.userData.night : l.userData.day
    for (const t of this.themed) t.mat.color.set(d ? t.dark : t.light)
    this.renderer.toneMappingExposure = d ? 1.12 : 1.2
  }

  /** The closest camera along `dir` that keeps every corner of `box` in view (in the part no panel covers). */
  private fit(box: THREE.Box3, dir: THREE.Vector3, margin = 0.94) {
    const center = box.getCenter(new THREE.Vector3())
    const w = this.host.clientWidth || 1, h = this.host.clientHeight || 1
    const tanV = Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2)) * margin
    const tanH = tanV * Math.max(0.5, (w - this.insetRight) / h)
    const right = new THREE.Vector3(0, 1, 0).cross(dir).normalize()
    const up = new THREE.Vector3().crossVectors(dir, right)
    // A corner at offset p is in view when |p·right| ≤ tanH·(dist − p·dir), and the same for up.
    let dist = 6
    const p = new THREE.Vector3()
    for (const x of [box.min.x, box.max.x]) for (const y of [box.min.y, box.max.y]) for (const z of [box.min.z, box.max.z]) {
      p.set(x, y, z).sub(center)
      const along = p.dot(dir)
      dist = Math.max(dist, along + Math.abs(p.dot(right)) / tanH, along + Math.abs(p.dot(up)) / tanV)
    }
    return { target: center, pos: center.clone().addScaledVector(dir, dist) }
  }

  private flyTo(v: { target: THREE.Vector3; pos: THREE.Vector3 }, instant = false, reach = 120) {
    if (instant || this.still.matches) {
      this.flight = null
      this.controls.maxDistance = reach
      this.controls.target.copy(v.target)
      this.camera.position.copy(v.pos)
      this.controls.update()
      return
    }
    // Leaving the solar system view, the camera may stay far until it has come back.
    this.controls.maxDistance = Math.max(reach, this.controls.maxDistance)
    this.flight = { t0: performance.now(), fromT: this.controls.target.clone(), fromP: this.camera.position.clone(), toT: v.target, toP: v.pos, reach }
  }

  private pickAt(e: PointerEvent): string | null {
    const r = this.renderer.domElement.getBoundingClientRect()
    const ray = new THREE.Raycaster()
    ray.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1), this.camera)
    // Planets only from far out: from the station a click on the floor would hit the sky behind it.
    const far = this.system && this.camera.position.distanceTo(this.controls.target) > 200
    return (ray.intersectObjects(far ? [...this.hitboxes, ...this.system!.hits()] : this.hitboxes, false)[0]?.object.userData.agent as string | undefined) ?? null
  }

  private frame() {
    const dt = Math.min(this.clock.getDelta(), 0.1)
    const t = this.clock.elapsedTime
    if (this.flight) {
      const p = Math.min(1, (performance.now() - this.flight.t0) / 1100)
      const e = ease(p)
      this.controls.target.lerpVectors(this.flight.fromT, this.flight.toT, e)
      this.camera.position.lerpVectors(this.flight.fromP, this.flight.toP, e)
      this.camera.position.y += Math.sin(Math.PI * e) * this.flight.fromP.distanceTo(this.flight.toP) * 0.12
      if (p >= 1) {
        this.controls.maxDistance = this.flight.reach
        this.flight = null
      }
    }
    this.glide(dt)
    // Code scrolls on the screens of people at work.
    this.tex.code!.offset.y = (t * 0.035) % 1
    this.system?.tick(t, !this.still.matches)
    if (this.traffic.group.visible && !this.still.matches) this.traffic.tick(t)
    const idle = new THREE.Color(0x7d7499), mint = new THREE.Color(C.mint), chosen = new THREE.Color(0xa89aff), off = new THREE.Color(0x3b3f5c)
    // Bubbles over the desks only from close by: from afar they cover each other.
    const dist = this.camera.position.distanceTo(this.controls.target)
    this.labels.domElement.classList.toggle('office-far', dist > 19)
    // From the solar system the station is a dot: only the planets keep their names.
    this.labels.domElement.classList.toggle('office-space', dist > 200)
    for (const d of this.desks.values()) {
      d.k += (d.target - d.k) * Math.min(1, dt * 3)
      const at = this.still.matches ? 0 : t
      d.screen.emissiveIntensity = 0.04 + d.k * (1.15 + Math.sin(at * 2.3 + d.phase) * 0.06)
      d.halo.opacity = d.k * (this.dark ? 0.32 : 0.2)
      d.strip.color.copy(off).lerp(mint, d.k)
      d.ringMat.color.copy(idle).lerp(mint, d.k)
      if (d.id === this.selected) d.ringMat.color.lerp(chosen, 0.8)
      const s = 1 + d.k * 0.06 * Math.sin(at * 3 + d.phase)
      d.ring.scale.set(s, s, s)
      if (d.want !== d.place) {
        d.beam = Math.max(0, d.beam - dt * 3.5)
        if (d.beam === 0) this.moveRobot(d, d.want)
      } else d.beam = Math.min(1, d.beam + dt * 3.5)
      const b = ease(d.beam)
      d.robot.root.scale.set(1.12 * Math.max(0.02, b), 1.12 * Math.max(0.02, 2 * b - b * b), 1.12 * Math.max(0.02, b))
      d.tag.style.opacity = b < 0.6 ? '0' : ''
      // A hidden tag (its robot beaming in or out) can't be clicked.
      d.tag.classList.toggle('gone', b < 0.6)
      const place = this.places[d.place]
      poseRobot(d.robot, d.place < 0 ? d.k : 0, at, place?.kind === 'pong' ? place.side : d.phase)
    }
    this.rally(t)
    this.controls.update()
    this.renderer.render(this.scene, this.camera)
    this.labels.render(this.scene, this.camera)
    this.declutter(t)
  }

  private declutteredAt = -1
  /**
   * Name tags that would cover each other (robots side by side in the lounge, two rows of desks) move up
   * until they don't: the nearest (lowest on screen) stays, the others stack above it. A few times a
   * second is enough; `translate` adds to the position CSS2DRenderer sets.
   */
  private declutter(t: number) {
    if (t - this.declutteredAt < 0.15) return
    this.declutteredAt = t
    const tags = [...this.desks.values()].map((d) => d.tag).filter((el) => el.isConnected && el.style.opacity !== '0')
    for (const el of tags) el.style.translate = ''
    const boxes = tags
      .map((el) => ({ el, r: el.getBoundingClientRect() }))
      .filter((x) => x.r.width > 0 && x.r.height > 0)
      .sort((a, b) => b.r.bottom - a.r.bottom)
    const placed: { l: number; r: number; t: number; b: number }[] = []
    for (const { el, r } of boxes) {
      const box = { l: r.left, r: r.right, t: r.top, b: r.bottom }
      let dy = 0
      for (let i = 0; i < 6; i++) {
        const hit = placed.find((p) => box.l < p.r - 2 && box.r > p.l + 2 && box.t < p.b - 1 && box.b > p.t + 1)
        if (!hit) break
        const up = box.b - hit.t + 2
        dy -= up
        box.t -= up
        box.b -= up
      }
      if (dy) el.style.translate = `0 ${Math.round(dy)}px`
      placed.push(box)
    }
  }

  /** Puts a robot at its desk (-1) or a lounge place, with what it does there. */
  private moveRobot(d: Desk, place: number) {
    const spot = this.places[place]
    const root = d.robot.root
    if (spot) {
      spot.holder.add(root)
      root.position.set(0, spot.y, 0)
      d.robot.activity = spot.kind
    } else {
      d.group.add(root)
      root.position.set(0, 0.51, 0.66)
      d.robot.activity = 'desk'
      place = -1
    }
    root.rotation.set(0, 0, 0)
    const tag = root.children.find((c) => c instanceof CSS2DObject)
    if (tag) tag.position.y = 1.2 + (spot?.lift ?? 0)
    d.place = place
  }

  /** Moves the view over the floor while arrow keys or WASD are held, faster from further away. */
  private glide(dt: number) {
    if (!this.keys.size) return
    const k = this.keys
    const fwd = (k.has('ArrowUp') || k.has('KeyW') ? 1 : 0) - (k.has('ArrowDown') || k.has('KeyS') ? 1 : 0)
    const right = (k.has('ArrowRight') || k.has('KeyD') ? 1 : 0) - (k.has('ArrowLeft') || k.has('KeyA') ? 1 : 0)
    const ahead = new THREE.Vector3().subVectors(this.controls.target, this.camera.position).setY(0)
    if (ahead.lengthSq() < 1e-6) ahead.set(0, 0, -1)
    ahead.normalize()
    const side = new THREE.Vector3().crossVectors(ahead, new THREE.Vector3(0, 1, 0))
    const speed = Math.max(2, this.camera.position.distanceTo(this.controls.target) * 0.35) * dt
    const step = ahead.multiplyScalar(fwd * speed).addScaledVector(side, right * speed)
    this.controls.target.add(step)
    this.camera.position.add(step)
  }

  /** The ping pong ball, when both players of a table are there. */
  private rally(t: number) {
    if (!this.ball) return
    const [a, b] = this.places.filter((p) => p.kind === 'pong')
    const there = (p?: LoungePlace) => !!p && [...this.desks.values()].some((d) => d.place >= 0 && this.places[d.place] === p && d.beam === 1)
    this.ball.visible = there(a) && there(b) && !this.still.matches
    if (!this.ball.visible || !a || !b) return
    // Half a rally each way; it bounces once on the far side, then rises to the paddle.
    const u = (t / PONG) % 1, s = (u % 0.5) * 2
    const [from, to] = u < 0.5 ? [a, b] : [b, a]
    const x0 = from.holder.position.x + Math.sign(to.holder.position.x - from.holder.position.x) * 0.42
    const x1 = to.holder.position.x - Math.sign(to.holder.position.x - from.holder.position.x) * 0.42
    this.ball.position.x = x0 + (x1 - x0) * s
    this.ball.position.y = 0.82 + (s < 0.7 ? 0.32 * Math.sin((Math.PI * s) / 0.7) : 0.2 * Math.sin((Math.PI * (s - 0.7)) / 0.6))
  }

  private clearOffice() {
    this.disposeTree(this.office)
    this.office.clear()
    this.desks = new Map()
    this.places = []
    this.ball = null
    this.rooms.clear()
    this.planBoard = null
    this.hitboxes = []
    this.lights.length = 0
    // The office's own themed materials were disposed above; the first belongs to the scene.
    this.themed.splice(1)
  }

  /** Frees what `root` made for itself: not the kit's shared pieces, the scene's textures, or the scene's own materials. */
  private disposeTree(root: THREE.Object3D) {
    const keep = new Set<object>([...Object.values(this.tex), this.deckMat])
    if (this.deckMat.map) keep.add(this.deckMat.map)
    const shared = (x: object) => keep.has(x) || this.kit.owns(x)
    root.traverse((o) => {
      if (o instanceof CSS2DObject) o.element.remove()
      if (!(o instanceof THREE.Mesh || o instanceof THREE.Sprite || o instanceof THREE.Points || o instanceof THREE.Line)) return
      // Every sprite shares one geometry inside three.js.
      if (!(o instanceof THREE.Sprite) && !shared(o.geometry)) o.geometry.dispose()
      for (const m of [o.material].flat() as THREE.Material[]) {
        if (shared(m)) continue
        for (const v of Object.values(m)) if (v instanceof THREE.Texture && !shared(v)) v.dispose()
        m.dispose()
      }
    })
  }

  // ----- geometry and materials -----
  private themedMat(light: number, dark: number, rough = 0.8) {
    const mat = new THREE.MeshStandardMaterial({ roughness: rough })
    this.themed.push({ mat, light, dark })
    mat.color.set(this.dark ? dark : light)
    return mat
  }

  /** Lines of "code" for monitors: syntax-coloured bars on dark, tiling vertically so it can scroll. */
  private codeTex() {
    const t = canvasTex(256, 256, (g) => {
      g.fillStyle = '#0d1030'
      g.fillRect(0, 0, 256, 256)
      const r = rng('code')
      const cols = ['#5ce7c0', '#a89aff', '#8ff0d4', '#c9bfff', '#e9e4ff', '#5ce7c0']
      for (let y = 6; y < 256; y += 9) {
        let x = 10 + Math.floor(r() * 4) * 12
        const parts = 1 + Math.floor(r() * 4)
        for (let i = 0; i < parts && x < 240; i++) {
          const w = 12 + r() * 46
          g.fillStyle = pick(r, cols)
          g.globalAlpha = 0.85
          g.fillRect(x, y, Math.min(w, 246 - x), 4)
          x += w + 6
        }
      }
      g.globalAlpha = 1
    }, true)
    t.anisotropy = 4
    return t
  }

  /**
   * The manager's board, as on the landing page: what is being worked on now and by whom, then what is next.
   * Drawn only when that changes.
   */
  private drawBoard(status: Map<string, DeskStatus>) {
    const b = this.planBoard
    if (!b) return
    const now: [string, string][] = [], next: [string, string][] = []
    for (const [id, st] of status) {
      if (id === MANAGER) continue
      const who = this.names.get(id)
      if (!who) continue
      if (st.working) now.push([st.title || who, who])
      else if (st.next) next.push([st.next, who])
    }
    const plan = status.get(MANAGER)
    const rows = [...now, ...next].slice(0, 5)
    const key = JSON.stringify([rows, now.length, plan?.title ?? ''])
    if (key === b.key) return
    b.key = key
    const g = b.ctx, W = 1024, H = 512
    g.fillStyle = '#141433'
    g.fillRect(0, 0, W, H)
    g.strokeStyle = 'rgba(168,154,255,.18)'
    g.lineWidth = 2
    for (let x = 0; x < W; x += 64) { g.beginPath(); g.moveTo(x, 0); g.lineTo(x, H); g.stroke() }
    g.fillStyle = '#a89aff'
    g.font = '600 40px "Avenir Next", system-ui, sans-serif'
    g.fillText(fit(g, plan?.title || this.words.board, W - 200), 56, 82)
    g.fillStyle = now.length ? '#5ce7c0' : '#ffd166'
    g.beginPath()
    g.arc(W - 72, 68, 14, 0, Math.PI * 2)
    g.fill()
    if (!rows.length) {
      g.fillStyle = '#a9afcb'
      g.font = '500 32px "Avenir Next", system-ui, sans-serif'
      g.fillText(this.words.boardIdle, 72, 160)
    }
    rows.forEach(([title, who], i) => {
      const y = 150 + i * 72
      const working = i < now.length
      g.fillStyle = working ? 'rgba(92,231,192,.10)' : 'rgba(255,255,255,.06)'
      g.fillRect(48, y - 44, W - 96, 60)
      g.fillStyle = working ? '#5ce7c0' : '#5d5878'
      g.fillRect(48, y - 44, 6, 60)
      g.font = '500 28px ui-monospace, Menlo, monospace'
      const name = fit(g, who, 260)
      const w = g.measureText(name).width
      g.fillStyle = working ? '#5ce7c0' : '#a9afcb'
      g.fillText(name, W - 72 - w, y)
      g.fillStyle = '#f1f2fa'
      g.font = '500 32px "Avenir Next", system-ui, sans-serif'
      g.fillText(fit(g, title, W - 200 - w), 72, y)
    })
    b.tex.needsUpdate = true
  }

  private signTex(text: string, sub: string, color: string) {
    return canvasTex(1024, 320, (g) => {
      g.fillStyle = '#1e2038'
      g.beginPath()
      g.roundRect(8, 8, 1008, 304, 60)
      g.fill()
      g.strokeStyle = color
      g.lineWidth = 14
      g.stroke()
      g.fillStyle = color
      g.beginPath()
      g.roundRect(400, 270, 224, 16, 8)
      g.fill()
      g.fillStyle = '#f1f2fa'
      g.textAlign = 'center'
      g.textBaseline = 'middle'
      g.font = '700 120px ui-sans-serif, system-ui, sans-serif'
      g.fillText(text.length > 14 ? `${text.slice(0, 13)}…` : text, 512, 125)
      g.font = '500 66px ui-sans-serif, system-ui, sans-serif'
      g.fillStyle = '#a9afcb'
      g.fillText(sub, 512, 220)
    })
  }

  // ----- furniture -----
  private chair(k: Kit) {
    const g = new THREE.Group()
    const fabric = k.std(C.violet, 0.7), deep = k.std(C.violetDeep, 0.6, 0.15)
    g.add(k.mesh(k.cyl(0.3, 0.34, 0.05, 24), deep, 0, 0.03, 0), k.mesh(k.cyl(0.05, 0.05, 0.36, 12), deep, 0, 0.22, 0))
    g.add(k.mesh(k.rbox(0.58, 0.12, 0.54, 0.05), fabric, 0, 0.44, 0))
    const back = k.mesh(k.rbox(0.56, 0.74, 0.12, 0.06), fabric, 0, 0.84, 0.27)
    back.rotation.x = 0.06
    g.add(back)
    for (const s of [-1, 1]) g.add(k.mesh(k.rbox(0.08, 0.06, 0.34, 0.03), deep, s * 0.31, 0.62, 0.02))
    return g
  }

  /** Broad leaves in a pot with a strip of light. */
  private plant(r: () => number, scale = 1) {
    const k = this.kit, g = new THREE.Group()
    g.add(k.mesh(k.cyl(0.24, 0.2, 0.42, 24), k.std(C.plate, 0.7), 0, 0.21, 0), k.mesh(k.rbox(0.2, 0.05, 0.03, 0.015), k.glow(C.mint), 0, 0.17, 0.222, false))
    const count = 4 + Math.floor(r() * 3)
    for (let i = 0; i < count; i++) {
      const stem = new THREE.Group()
      stem.position.y = 0.4
      stem.rotation.y = (i / count) * Math.PI * 2 + r() * 0.5
      stem.rotation.z = 0.12 + r() * 0.5
      const len = 0.5 + r() * 0.35
      const leaf = k.mesh(k.sph(0.5, 16, 12), k.std(pick(r, ['#3f9f80', '#56b592', '#2f8a70']), 0.55), 0, len * 0.62, 0)
      leaf.scale.set(0.26, len, 0.07)
      stem.add(leaf)
      g.add(stem)
    }
    g.scale.setScalar(scale)
    return g
  }

  private totem(text: string, sub: string, color: string) {
    const k = this.kit, g = new THREE.Group()
    g.scale.setScalar(0.78)
    g.add(k.mesh(k.cyl(0.06, 0.09, 1.3, 12), k.std(C.violetDeep, 0.6, 0.15), 0, 0.65, 0), k.mesh(k.rbox(2.34, 0.8, 0.07, 0.06), k.std(C.violetDeep, 0.6), 0, 1.6, 0))
    const face = new THREE.Mesh(k.G('totem', () => new THREE.PlaneGeometry(2.24, 0.7)), new THREE.MeshBasicMaterial({ map: this.signTex(text, sub, color), transparent: true, toneMapped: false }))
    face.position.set(0, 1.6, 0.04)
    g.add(face)
    return g
  }

  /** A desk with its robot. `console`: the manager's, broader and without a laptop. */
  private desk(a: SceneAgent, console = false): Desk {
    const k = this.kit, g = new THREE.Group()
    const r = rng(a.seed + '#desk')
    const top = k.std(C.desk, 0.6), side = k.std(C.deskSide, 0.7)
    const W = console ? 2.3 : 1.7
    const strip = new THREE.MeshBasicMaterial({ color: C.mint, toneMapped: false })
    g.add(k.mesh(k.rbox(W, 0.12, 0.8, 0.05), top, 0, 0.74, 0))
    g.add(k.mesh(k.rbox(0.36, 0.7, 0.7, 0.04), top, -W / 2 + 0.22, 0.36, 0.01), k.mesh(k.rbox(W - 0.44, 0.66, 0.2, 0.03), side, 0.16, 0.36, -0.22))
    g.add(k.mesh(k.rbox(0.2, 0.66, 0.66, 0.03), side, W / 2 - 0.14, 0.36, 0.01))
    g.add(k.mesh(k.rbox(0.5, 0.075, 0.03, 0.02), strip, 0.12, 0.52, -0.325, false))
    const color = new THREE.Color(a.color)
    const screen = new THREE.MeshStandardMaterial({ color: 0x0d1030, roughness: 0.2, emissive: 0xffffff, emissiveMap: this.tex.code!, emissiveIntensity: 0.1 })
    if (console) {
      const panel = k.mesh(k.rbox(W - 0.3, 0.08, 0.5, 0.03), k.std('#8a7ba8', 0.55), 0, 0.86, -0.12)
      panel.rotation.x = 0.35
      g.add(panel)
      const sm = new THREE.Mesh(k.G('cscreen', () => new THREE.PlaneGeometry(1.5, 0.3)), screen)
      sm.position.set(0, 0.905, -0.11)
      sm.rotation.x = -Math.PI / 2 + 0.35
      g.add(sm)
    } else {
      const base = k.std('#7d7196', 0.4, 0.35)
      g.add(k.mesh(k.rbox(0.56, 0.025, 0.38, 0.01), base, 0, 0.815, 0.08))
      const lid = new THREE.Group()
      lid.position.set(0, 0.825, -0.1)
      lid.rotation.x = -0.28
      lid.add(k.mesh(k.rbox(0.58, 0.4, 0.025, 0.012), base, 0, 0.2, 0))
      const sm = new THREE.Mesh(k.G('screen', () => new THREE.PlaneGeometry(0.53, 0.35)), screen)
      sm.position.set(0, 0.2, 0.014)
      const mark = new THREE.Mesh(k.G('lidmark', () => new THREE.CircleGeometry(0.05, 6)), strip)
      mark.position.set(0, 0.2, -0.0135)
      mark.rotation.y = Math.PI
      lid.add(sm, mark)
      g.add(lid)
      g.add(k.mesh(k.cyl(0.06, 0.055, 0.14, 20), k.std(C.white, 0.5), 0.5, 0.87, -0.08))
      const n = 1 + Math.floor(r() * 3)
      for (let i = 0; i < n; i++) {
        const b = k.mesh(k.rbox(0.28, 0.05, 0.2, 0.012), k.std(i % 2 ? C.violetSoft : C.violet, 0.7), 0.62, 0.826 + i * 0.052, 0.18, false)
        b.rotation.y = (r() - 0.5) * 0.5
        g.add(b)
      }
      if (r() > 0.65) {
        const pl = this.plant(r, 0.36)
        pl.position.set(-0.66, 0.8, -0.16)
        g.add(pl)
      }
    }
    // Notes on the desk: one per open task (up to four).
    const notes: THREE.Object3D[] = ['#ffe08a', '#c9bfff', '#8ff0d4', '#ffc2d1'].map((c, i) => {
      const n = k.mesh(k.box(0.1, 0.006, 0.1), k.std(c, 0.9), -0.62 + (i % 2) * 0.13, 0.805 + Math.floor(i / 2) * 0.005, 0.1 + Math.floor(i / 2) * 0.13, false)
      n.rotation.y = (r() - 0.5) * 0.5
      n.visible = false
      g.add(n)
      return n
    })
    const halo = new THREE.SpriteMaterial({ map: this.tex.glow!, color: new THREE.Color(C.mint), blending: THREE.AdditiveBlending, transparent: true, opacity: 0, depthWrite: false })
    const sprite = new THREE.Sprite(halo)
    sprite.scale.set(1.5, 1.1, 1)
    sprite.position.set(0, 1.05, 0.02)
    g.add(sprite)
    const chair = this.chair(k)
    chair.position.set(0, 0, 0.72)
    g.add(chair)
    const robot = buildRobot(k, console ? 'hexagon' : agentShape(a.seed, robotHeadOf(a.avatar)), `#${color.getHexString()}`)
    robot.root.position.set(0, 0.51, 0.66)
    g.add(robot.root)
    const ringMat = new THREE.MeshBasicMaterial({ color: 0x7d7499, toneMapped: false })
    const ring = new THREE.Mesh(k.G('ring', () => new THREE.TorusGeometry(0.62, 0.03, 8, 6)), ringMat)
    ring.rotation.x = -Math.PI / 2
    ring.position.set(0, 0.03, 0.72)
    g.add(ring)
    const hit = new THREE.Mesh(k.G('hit', () => new THREE.BoxGeometry(1.8, 1.8, 2.1)), new THREE.MeshBasicMaterial({ visible: false }))
    hit.position.set(0, 0.9, 0.3)
    hit.userData.agent = a.id
    g.add(hit)
    this.hitboxes.push(hit)
    // label: speech bubble over a name pill (styled by .office-tag in index.css)
    const tag = document.createElement('div')
    tag.className = 'office-tag'
    const bubble = document.createElement('div')
    bubble.className = 'office-bubble'
    bubble.hidden = true
    bubble.append(document.createElement('b'), document.createElement('span'))
    // The name pill: the name on top, the role under it.
    const name = document.createElement('div')
    name.className = 'office-name'
    const line = document.createElement('div')
    const dot = document.createElement('i')
    const label = document.createElement('span')
    // An emoji goes before the name; a robot avatar is a picture, not text to show.
    label.textContent = a.avatar && robotIndex(a.avatar) === null ? `${a.avatar} ${a.label}` : a.label
    const chip = document.createElement('em')
    chip.hidden = true
    line.append(dot, label, chip)
    name.append(line)
    if (a.role) {
      const role = document.createElement('small')
      role.textContent = a.role
      name.append(role)
    }
    tag.append(bubble, name)
    // The name pill picks its agent too: a mouse click or the keyboard (the label layer itself lets clicks through).
    name.tabIndex = 0
    name.setAttribute('role', 'button')
    name.setAttribute('aria-label', a.label)
    name.addEventListener('pointerdown', (e) => e.stopPropagation())
    name.addEventListener('click', (e) => {
      e.stopPropagation()
      this.onPick(a.id)
    })
    name.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' && e.key !== ' ') return
      e.preventDefault()
      this.onPick(a.id)
    })
    const obj = new CSS2DObject(tag)
    // Over the head (it goes with the robot to the lounge); the manager's hangs below the front of the
    // console, so it doesn't cover the board.
    obj.center.set(0.5, console ? 0 : 1)
    if (console) {
      obj.position.set(0, 0.25, -0.95)
      g.add(obj)
    } else {
      obj.position.set(0, 1.2, 0.02)
      robot.root.add(obj)
      // Clicking the robot itself picks it, also in the lounge.
      const body = new THREE.Mesh(k.G('hitbot', () => new THREE.BoxGeometry(0.8, 1.6, 0.8)), new THREE.MeshBasicMaterial({ visible: false }))
      body.position.y = 0.5
      body.userData.agent = a.id
      robot.root.add(body)
      this.hitboxes.push(body)
    }
    return { place: -1, want: -1, beam: 1, placed: false, id: a.id, group: g, robot, screen, halo, strip, ring, ringMat, tag, bubble, chip, notes, k: 0, target: 0, phase: r() * 10 }
  }

  // ----- rooms -----
  /** A rug on the open deck, with an edge in `color`: how a team's place (or the lounge) is marked. */
  private rug(g: THREE.Group, x: number, z: number, w: number, d: number, color: string, light: number, dark: number) {
    const edge = this.kit.mesh(new THREE.PlaneGeometry(w + 0.2, d + 0.2), new THREE.MeshStandardMaterial({ color, roughness: 1 }), x, 0.018, z, false)
    const rug = this.kit.mesh(new THREE.PlaneGeometry(w, d), this.themedMat(light, dark, 1), x, 0.024, z, false)
    edge.rotation.x = rug.rotation.x = -Math.PI / 2
    g.add(edge, rug)
  }

  /** A team's place: no walls, a rug in the team's colour, its desks in rows facing the front. */
  private buildRoom(room: SceneRoom) {
    const r = rng(room.id)
    const n = room.agents.length
    const cols = Math.max(1, Math.min(n, Math.ceil(Math.sqrt(n * 1.2))))
    const rows = Math.max(1, Math.ceil(n / cols))
    const deskW = cols * PITCH_X
    const w = Math.max(deskW + 1.6, 5.2)
    const d = Math.max(rows * ROW_Z + 1.4, 5.2)
    const g = new THREE.Group()
    const z0 = -d / 2 + 1.75
    this.rug(g, 0, z0 + ((rows - 1) * ROW_Z) / 2 + 0.2, deskW + 0.6, rows * ROW_Z + 0.4, room.color, 0x8079b4, 0x5a5590)
    const desks: Desk[] = []
    room.agents.forEach((a, i) => {
      const row = Math.floor(i / cols), col = i % cols
      // Everyone faces the front, so you see who it is and whether they work.
      const desk = this.desk(a)
      desk.group.position.set(-deskW / 2 + (col + 0.5) * PITCH_X, 0, z0 + row * ROW_Z)
      desk.group.rotation.y = Math.PI
      g.add(desk.group)
      desks.push(desk)
    })
    for (const [px, pz] of [[-w / 2 + 0.35, -d / 2 + 0.4], [w / 2 - 0.35, -d / 2 + 0.4]] as const) {
      const pl = this.plant(r, 1.05)
      pl.position.set(px, 0, pz)
      g.add(pl)
    }
    const light = new THREE.PointLight(0xffe6d0, 0, 0, 2)
    light.position.set(0, 2.5, 0)
    light.userData = { day: 10 + w, night: 14 + w * 1.4 }
    this.lights.push(light)
    g.add(light)
    return { room, group: g, w, d, desks }
  }

  /** The lounge: a ping pong table, a sofa and a café table with a coffee bar, places for resting agents. */
  private buildLounge() {
    const k = this.kit, r = rng('lounge')
    const w = 9, d = 7
    const g = new THREE.Group()
    // Open like the teams' places: a mint-edged rug under the coffee corner and the ping pong table.
    this.rug(g, 0, 0, w - 0.5, d - 0.5, C.mint, 0x9a8fc4, 0x6a6198)
    const places: LoungePlace[] = []
    const place = (kind: LoungeKind, x: number, z: number, turn: number, y: number, side = 0, lift = 0) => {
      const holder = new THREE.Group()
      holder.position.set(x, 0, z)
      holder.rotation.y = turn
      g.add(holder)
      places.push({ holder, kind, y, side, lift })
    }

    // Ping pong, along x: the players face each other at its ends.
    const T = new THREE.Group(), TX = -2, TZ = -0.6
    T.position.set(TX, 0, TZ)
    const top = k.std('#2f5f86', 0.45), white = k.std('#f3f0f8', 0.5), leg = k.std(C.violetDeep, 0.6, 0.2)
    T.add(k.mesh(k.rbox(2.2, 0.06, 1.2, 0.02), top, 0, 0.76, 0))
    T.add(k.mesh(k.box(2.2, 0.004, 0.025), white, 0, 0.792, 0.585, false), k.mesh(k.box(2.2, 0.004, 0.025), white, 0, 0.792, -0.585, false), k.mesh(k.box(0.012, 0.004, 1.2), white, 0, 0.793, 0, false))
    for (const ex of [-1.08, 1.08]) T.add(k.mesh(k.box(0.025, 0.004, 1.2), white, ex, 0.792, 0, false))
    T.add(k.mesh(k.box(0.02, 0.15, 1.3), k.std('#e9e4f2', 0.8), 0, 0.86, 0, false))
    for (const [lx, lz] of [[-0.9, -0.48], [0.9, -0.48], [-0.9, 0.48], [0.9, 0.48]] as const) T.add(k.mesh(k.cyl(0.035, 0.035, 0.73, 10), leg, lx, 0.365, lz))
    g.add(T)
    // The ball flies between the two players (both in the room's own coordinates).
    this.ball = k.mesh(k.sph(0.035, 12, 8), k.std('#fff6e8', 0.3), TX, 0.9, TZ, true)
    this.ball.visible = false
    g.add(this.ball)
    place('pong', TX - 1.55, TZ, -Math.PI / 2, STAND_Y, 0)
    place('pong', TX + 1.55, TZ, Math.PI / 2, STAND_Y, 0.5)

    // A sofa at the back, facing the room, a low table with mugs in front.
    const fabric = k.std(C.violet, 0.75), deep = k.std(C.violetDeep, 0.65)
    const S = new THREE.Group(), SX = 2.4, SZ = -d / 2 + 0.75
    S.position.set(SX, 0, SZ)
    S.add(k.mesh(k.rbox(2.6, 0.3, 0.85, 0.06), deep, 0, 0.18, 0), k.mesh(k.rbox(2.6, 0.62, 0.22, 0.08), fabric, 0, 0.62, -0.33))
    for (const sx of [-1.38, 1.38]) S.add(k.mesh(k.rbox(0.2, 0.58, 0.85, 0.07), fabric, sx, 0.36, 0))
    for (const cx of [-0.8, 0, 0.8]) S.add(k.mesh(k.rbox(0.76, 0.12, 0.66, 0.05), k.std(C.violetSoft, 0.8), cx, 0.38, 0.06))
    g.add(S)
    for (const cx of [0, -0.8, 0.8]) place('coffee', SX + cx, SZ + 0.18, Math.PI, 0.45, 0, cx === 0 ? 0.42 : 0)
    const low = new THREE.Group()
    low.position.set(SX, 0, SZ + 1.35)
    low.add(k.mesh(k.rbox(1.4, 0.06, 0.6, 0.03), k.std(C.desk, 0.6), 0, 0.36, 0), k.mesh(k.rbox(1.2, 0.3, 0.4, 0.03), k.std(C.deskSide, 0.7), 0, 0.17, 0))
    low.add(k.mesh(k.cyl(0.05, 0.044, 0.1, 18), k.std('#f4efe6', 0.4), -0.3, 0.44, 0.05), k.mesh(k.cyl(0.05, 0.044, 0.1, 18), k.std('#ffe08a', 0.5), 0.35, 0.44, -0.08))
    g.add(low)

    // The coffee bar by the door, and a café table with two stools.
    const bar = new THREE.Group()
    bar.position.set(-w / 2 + 0.45, 0, 1.5)
    bar.rotation.y = Math.PI / 2
    bar.add(k.mesh(k.rbox(2.2, 0.95, 0.6, 0.04), k.std(C.deskSide, 0.7), 0, 0.475, 0), k.mesh(k.rbox(2.3, 0.06, 0.7, 0.03), k.std(C.desk, 0.55), 0, 0.98, 0.02))
    bar.add(k.mesh(k.rbox(1.6, 0.06, 0.03, 0.02), k.glow(C.mint), 0, 0.7, 0.31, false))
    const machine = k.std('#3a3358', 0.4, 0.4)
    bar.add(k.mesh(k.rbox(0.5, 0.6, 0.42, 0.05), machine, -0.5, 1.31, -0.04), k.mesh(k.rbox(0.36, 0.07, 0.02, 0.01), k.glow(C.mint), -0.5, 1.48, 0.18, false), k.mesh(k.cyl(0.02, 0.02, 0.1, 8), k.std(C.brass, 0.3, 0.8), -0.5, 1.12, 0.12))
    for (let i = 0; i < 4; i++) bar.add(k.mesh(k.cyl(0.05, 0.044, 0.1, 18), k.std(pick(r, ['#f4efe6', '#ffe08a', '#c9bfff']), 0.45), 0.15 + i * 0.16, 1.06, 0.1, false))
    g.add(bar)
    const cafe = new THREE.Group(), CX = 2.4, CZ = 1.9
    cafe.position.set(CX, 0, CZ)
    cafe.add(k.mesh(k.cyl(0.45, 0.45, 0.05, 28), k.std(C.desk, 0.55), 0, 0.74, 0), k.mesh(k.cyl(0.05, 0.05, 0.72, 10), deep, 0, 0.36, 0), k.mesh(k.cyl(0.28, 0.3, 0.03, 24), deep, 0, 0.015, 0))
    for (const sx of [-0.95, 0.95]) cafe.add(k.mesh(k.cyl(0.23, 0.23, 0.08, 22), k.std(C.violet, 0.7), sx, 0.46, 0), k.mesh(k.cyl(0.04, 0.05, 0.44, 10), deep, sx, 0.22, 0))
    g.add(cafe)
    place('coffee', CX - 0.95, CZ, -Math.PI / 2, 0.51)
    place('coffee', CX + 0.95, CZ, Math.PI / 2, 0.51)

    for (const [px, pz] of [[-w / 2 + 0.5, -d / 2 + 0.5], [w / 2 - 0.5, d / 2 - 0.5], [0.2, -d / 2 + 0.5]] as const) {
      const pl = this.plant(r, 1.15)
      pl.position.set(px, 0, pz)
      g.add(pl)
    }
    const light = new THREE.PointLight(0xffe6d0, 0, 0, 2)
    light.position.set(0, 2.5, 0)
    light.userData = { day: 10 + w, night: 14 + w * 1.4 }
    this.lights.push(light)
    g.add(light)
    this.places = places
    return { group: g, w, d }
  }

  /**
   * The command deck in front, as on the landing page: the manager on a raised hexagon with a mint rim, the
   * board behind it, and the mark on the floor beside it.
   */
  private buildLobby(width: number, before?: Desk) {
    const k = this.kit, g = new THREE.Group()
    const big = Math.min(3.2, width / 3)
    if (width / 2 > HEX_R + 0.8 + big) {
      const mark = new THREE.Mesh(new THREE.PlaneGeometry(big, big), new THREE.MeshBasicMaterial({ map: markTex(), transparent: true, opacity: 0.9, depthWrite: false }))
      mark.rotation.x = -Math.PI / 2
      mark.position.set(-(HEX_R + 0.6 + big / 2), 0.03, 0.4)
      g.add(mark)
    }
    const hx = 0, hz = 0.2
    const top = k.mesh(k.cyl(HEX_R - 0.15, HEX_R, HEX_H, 6), k.std(C.violetDeep, 0.55, 0.15), hx, HEX_H / 2, hz)
    top.rotation.y = Math.PI / 6
    const rim = k.mesh(k.G('deckrim', () => new THREE.TorusGeometry(HEX_R - 0.09, 0.035, 6, 6)), k.glow(C.mint), hx, HEX_H + 0.01, hz, false)
    rim.rotation.set(-Math.PI / 2, 0, Math.PI / 6)
    g.add(top, rim)

    // The board stands on the back of the hexagon, facing the front, drawn from the work (`drawBoard`).
    const canvas = document.createElement('canvas')
    canvas.width = 1024
    canvas.height = 512
    const tex = new THREE.CanvasTexture(canvas)
    tex.colorSpace = THREE.SRGBColorSpace
    tex.anisotropy = 8
    const ctx = canvas.getContext('2d')
    if (ctx) this.planBoard = { ctx, tex, key: '' }
    const BW = 3.4, BH = BW * 0.53, BY = HEX_H + 1.85, BZ = hz - 1.55
    g.add(k.mesh(k.rbox(BW + 0.22, BH + 0.22, 0.12, 0.05), k.std(C.violet, 0.5, 0.1), hx, BY, BZ - 0.08))
    const face = new THREE.Mesh(new THREE.PlaneGeometry(BW, BH), new THREE.MeshBasicMaterial({ map: tex, toneMapped: false }))
    face.position.set(hx, BY, BZ)
    g.add(face)
    for (const s of [-1, 1]) g.add(k.mesh(k.rbox(0.12, BY - BH / 2 - HEX_H + 0.1, 0.12, 0.03), k.std(C.violetDeep, 0.6), hx + s * (BW / 2 - 0.3), HEX_H + (BY - BH / 2 - HEX_H) / 2, BZ - 0.12))

    const m = this.desk({ id: MANAGER, label: this.words.manager, role: '', avatar: '', color: C.violet, seed: MANAGER }, true)
    m.group.position.set(hx, HEX_H, hz + 0.35)
    m.group.rotation.y = Math.PI
    g.add(m.group)
    if (before) {
      m.k = before.k
      m.target = before.target
    }
    this.desks.set(MANAGER, m)
    const r = rng('lobby')
    for (const [px, pz] of [[-width / 2 + 0.7, LOBBY_D / 2 - 0.7], [width / 2 - 0.7, LOBBY_D / 2 - 0.7]] as const) {
      const pl = this.plant(r, 1.35)
      pl.position.set(px, 0, pz)
      g.add(pl)
    }
    for (const x of [-width / 4, width / 4]) {
      const l = new THREE.PointLight(0xffe6d0, 0, 0, 2)
      l.position.set(x, 3, 0.5)
      l.userData = { day: 14, night: 20 }
      this.lights.push(l)
      g.add(l)
    }
    return g
  }
}

/** `text`, cut with an ellipsis so it is at most `max` pixels wide in the context's font. */
function fit(g: CanvasRenderingContext2D, text: string, max: number) {
  if (g.measureText(text).width <= max) return text
  let t = text
  while (t.length > 1 && g.measureText(`${t}…`).width > max) t = t.slice(0, -1)
  return `${t}…`
}

/** The mark, for the floor. */
function markTex() {
  return canvasTex(512, 512, (g) => {
    g.scale(8, 8)
    g.fillStyle = C.violet
    g.fill(new Path2D(MARK), 'evenodd')
    g.strokeStyle = C.mint
    g.lineWidth = 5
    g.lineCap = 'round'
    g.beginPath()
    g.moveTo(51, 41)
    g.lineTo(59, 41)
    g.stroke()
  })
}
