import * as THREE from 'three'
import { CSS2DObject, CSS2DRenderer } from 'three/addons/renderers/CSS2DRenderer.js'
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js'
import { C, Kit, canvasTex, lerp, rng } from '@office/kit'
import { buildRobot, poseRobot, type Robot } from '@office/robot'
import { buildHull, buildSpace } from '@office/station'
import { buildSystem } from '@office/system'
import { ease, shotAt, sideAt, span, storyAt, type Story } from './timeline'
import { CREW, MANAGER_ID, type CrewMember } from './crew'

export { CREW, MANAGER_ID, type CrewMember }

/** The worker machines that float around the station. */
const MACHINES = [
  { name: 'This Mac', sub: '4 sessions', at: new THREE.Vector3(12.5, 4, -10), kind: 'laptop' },
  { name: 'Linux box', sub: '6 sessions', at: new THREE.Vector3(13, -3.5, 6.5), kind: 'tower' },
  { name: 'Windows PC', sub: '2 sessions', at: new THREE.Vector3(-1, -7, 13), kind: 'tower' },
] as const

const TEAM_COLOR = { web: '#ff9ecb', platform: '#7aa7ff' } as const
/** Desk places, in CREW order: the web team on the left, the platform team on the right, two rows each. */
const DESK_AT: readonly [number, number][] = [
  [-6.6, -0.4], [-4.0, -0.4], [-6.6, 2.5], [-4.0, 2.5],
  [4.0, -0.4], [6.6, -0.4], [4.0, 2.5], [6.6, 2.5],
]
/** Before the reader approves a plan: which desk each task card flies to (at most this many cards). */
const CARDS = [0, 4, 1, 5, 2, 6] as const
const MANAGER_AT = new THREE.Vector3(0, 0.38, -2.4)
const BOARD_AT = new THREE.Vector3(0, 2.55, -4.35)
const RAIL_Y = 6.4

interface Desk {
  member: CrewMember | null
  group: THREE.Group
  robot: Robot
  screen: THREE.MeshStandardMaterial
  strip: THREE.MeshBasicMaterial
  halo: THREE.SpriteMaterial
  ring: THREE.MeshBasicMaterial
  beam: THREE.Mesh
  hit: THREE.Mesh
  phase: number
  /** 0 … 1: how much it works now (eased toward its target). */
  k: number
  /** When it last waved, in seconds of the clock. */
  waved: number
}

export interface Hover {
  id: string
  x: number
  y: number
}

const DIM = new THREE.Color('#5d5878')
const MINT = new THREE.Color(C.mint)

/**
 * The scroll story in 3D: the app's orbital workshop, its robots and desks, the worker machines, the manager's
 * board, task cards and branches. `setProgress` drives everything from the page's scroll position.
 */
export class LandingScene {
  private readonly renderer: THREE.WebGLRenderer
  private readonly labels: CSS2DRenderer
  private readonly scene = new THREE.Scene()
  private readonly camera = new THREE.PerspectiveCamera(40, 1, 0.1, 6000)
  private readonly kit = new Kit()
  private readonly clock = new THREE.Timer()
  private readonly still = matchMedia('(prefers-reduced-motion: reduce)')
  private readonly ray = new THREE.Raycaster()
  private readonly desks: Desk[] = []
  private readonly manager: Desk
  private readonly system = buildSystem([], 'Home')
  private readonly machines: { group: THREE.Group; link: THREE.Mesh; linkMat: THREE.MeshBasicMaterial; pulses: THREE.Mesh[]; curve: THREE.CatmullRomCurve3; tag: HTMLDivElement }[] = []
  private readonly cards: THREE.Mesh[] = []
  /** One per desk, in `CREW` order. */
  private readonly branches: { mesh: THREE.Mesh; count: number }[] = []
  private readonly commits: THREE.Mesh[] = []
  private readonly rail: THREE.Mesh
  private readonly railMat: THREE.MeshBasicMaterial
  private readonly rugs: THREE.Mesh[] = []
  private readonly board: { tex: THREE.CanvasTexture; ctx: CanvasRenderingContext2D; mat: THREE.MeshBasicMaterial }
  private readonly ro: ResizeObserver
  /** Removes the window listener when the page unmounts the scene. */
  private readonly stop = new AbortController()

  private p = 0
  private pointer = new THREE.Vector2(0, 0)
  private sway = new THREE.Vector2(0, 0)
  private highlight: string | null = null
  private approved = false
  private plan: { title: string; agent: string }[] = []
  /** The desk each task card flies to, in plan order: the approved plan's agents, or `CARDS`. */
  private targets: number[] = [...CARDS]
  private merged = -10
  private lastBoard = ''
  private offsetX = 0
  private offsetY = 0
  private side = 1
  private hovered: string | null = null
  private readonly onHover: (h: Hover | null) => void
  private readonly host: HTMLElement

  constructor(host: HTMLElement, onHover: (h: Hover | null) => void) {
    this.host = host
    this.onHover = onHover
    const small = innerWidth < 900
    this.renderer = new THREE.WebGLRenderer({ antialias: !small, powerPreference: 'high-performance' })
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, small ? 1.5 : 1.75))
    this.renderer.shadowMap.enabled = !small
    this.renderer.shadowMap.type = THREE.PCFShadowMap
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping
    this.renderer.domElement.setAttribute('aria-hidden', 'true')
    host.appendChild(this.renderer.domElement)
    const labelHost = document.createElement('div')
    labelHost.className = 'scene-labels'
    host.appendChild(labelHost)
    this.labels = new CSS2DRenderer({ element: labelHost })

    const pmrem = new THREE.PMREMGenerator(this.renderer)
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture
    pmrem.dispose()
    this.scene.background = new THREE.Color(C.space)
    const sun = new THREE.DirectionalLight('#fff3e6', 2.2)
    sun.position.set(-12, 26, 20)
    sun.castShadow = true
    sun.shadow.mapSize.set(2048, 2048)
    sun.shadow.bias = -0.0004
    sun.shadow.normalBias = 0.02
    Object.assign(sun.shadow.camera, { left: -16, right: 16, top: 16, bottom: -16, near: 1, far: 80 })
    sun.shadow.camera.updateProjectionMatrix()
    const rim = new THREE.DirectionalLight('#9d8cff', 1.4)
    rim.position.set(-30, 12, -40)
    this.scene.add(new THREE.HemisphereLight('#cfc6ff', '#2a2350', 1.1), sun, rim, buildSpace().group, this.system.group)

    const k = this.kit
    const deck = new THREE.MeshStandardMaterial({ color: '#b9aecb', roughness: 0.75 })
    deck.map = panelTex()
    deck.map.repeat.set(0.16, 0.16)
    this.scene.add(buildHull(k, 17, 4.6, 4.4, deck))

    // Rugs in each team's colour.
    for (const team of ['web', 'platform'] as const) {
      const x = team === 'web' ? -5.3 : 5.3
      const edge = k.mesh(new THREE.PlaneGeometry(5.2, 6.2), new THREE.MeshStandardMaterial({ color: TEAM_COLOR[team], roughness: 1, transparent: true }), x, 0.018, 0.6, false)
      const rug = k.mesh(new THREE.PlaneGeometry(5, 6), new THREE.MeshStandardMaterial({ color: '#6c66a3', roughness: 1, transparent: true }), x, 0.024, 0.6, false)
      for (const m of [edge, rug]) {
        m.rotation.x = -Math.PI / 2
        this.rugs.push(m)
        this.scene.add(m)
      }
    }

    CREW.forEach((m, i) => {
      const d = this.desk(m, rng(m.id), false)
      const [x, z] = DESK_AT[i]!
      d.group.position.set(x, 0, z)
      this.desks.push(d)
    })

    // The command deck: a raised hexagon with the manager's console and its board.
    const deckTop = k.mesh(k.cyl(2.3, 2.45, 0.38, 6), k.std(C.violetDeep, 0.55, 0.15), MANAGER_AT.x, 0.19, MANAGER_AT.z - 0.4)
    deckTop.rotation.y = Math.PI / 6
    const deckRim = k.mesh(k.G('deckrim', () => new THREE.TorusGeometry(2.36, 0.035, 6, 6)), k.glow(C.mint), MANAGER_AT.x, 0.39, MANAGER_AT.z - 0.4, false)
    deckRim.rotation.set(-Math.PI / 2, 0, Math.PI / 6)
    this.scene.add(deckTop, deckRim)
    this.manager = this.desk(null, rng('manager'), true)
    this.manager.group.position.copy(MANAGER_AT)
    this.manager.k = 0.4

    const canvas = document.createElement('canvas')
    canvas.width = 1024
    canvas.height = 512
    const tex = new THREE.CanvasTexture(canvas)
    tex.colorSpace = THREE.SRGBColorSpace
    tex.anisotropy = 8
    const boardMat = new THREE.MeshBasicMaterial({ map: tex, toneMapped: false })
    this.board = { tex, ctx: canvas.getContext('2d')!, mat: boardMat }
    const frame = k.mesh(k.rbox(4.3, 2.3, 0.14, 0.06), k.std(C.violet, 0.5, 0.1), BOARD_AT.x, BOARD_AT.y, BOARD_AT.z - 0.09)
    const face = new THREE.Mesh(new THREE.PlaneGeometry(4.05, 2.03), boardMat)
    face.position.copy(BOARD_AT)
    const legs = [-1, 1].map((s) => k.mesh(k.rbox(0.14, BOARD_AT.y - 1.1, 0.14, 0.03), k.std(C.violetDeep, 0.6), s * 1.7, (BOARD_AT.y - 1.1) / 2 + 0.38, BOARD_AT.z - 0.14))
    this.scene.add(frame, face, ...legs)

    // The worker machines, each linked to the station by a beam that carries work.
    for (const m of MACHINES) {
      const g = new THREE.Group()
      g.position.copy(m.at)
      const pad = k.mesh(k.prism(6, 1.5, 0.3, 0.06), k.std(C.violet, 0.5, 0.15))
      pad.rotation.x = Math.PI / 2
      g.add(pad, k.mesh(k.G('padrim', () => new THREE.TorusGeometry(1.52, 0.03, 6, 6)), k.glow(C.mint), 0, -0.02, 0, false))
      g.children[1]!.rotation.x = Math.PI / 2
      if (m.kind === 'laptop') {
        const base = k.std('#d9d3e6', 0.35, 0.4)
        g.add(k.mesh(k.rbox(1.5, 0.06, 1.0, 0.03), base, 0, 0.2, 0))
        const lid = new THREE.Group()
        lid.position.set(0, 0.22, -0.48)
        lid.rotation.x = -0.25
        const scr = new THREE.Mesh(k.G('mscreen', () => new THREE.PlaneGeometry(1.36, 0.86)), new THREE.MeshBasicMaterial({ map: codeTex(), toneMapped: false }))
        scr.position.set(0, 0.48, 0.02)
        lid.add(k.mesh(k.rbox(1.5, 1.0, 0.04, 0.02), base, 0, 0.48, 0), scr)
        g.add(lid)
      } else {
        const body = k.std('#3b3566', 0.45, 0.3)
        g.add(k.mesh(k.rbox(0.9, 1.6, 1.1, 0.06), body, 0, 0.95, 0))
        for (let i = 0; i < 4; i++) g.add(k.mesh(k.rbox(0.6, 0.06, 0.02, 0.01), k.glow(i < 3 ? C.mint : '#ffd166'), 0, 0.45 + i * 0.28, 0.56, false))
      }
      const tag = document.createElement('div')
      tag.className = 'scene-tag'
      tag.innerHTML = `<b>${m.name}</b><span>${m.sub}</span>`
      const label = new CSS2DObject(tag)
      label.position.set(0, 2.3, 0)
      g.add(label)
      g.scale.setScalar(0.001)
      this.scene.add(g)
      // To the nearest point of the hull's edge.
      const to = new THREE.Vector3(THREE.MathUtils.clamp(m.at.x, -9.4, 9.4), -0.6, THREE.MathUtils.clamp(m.at.z, -5.2, 5.2))
      const mid = m.at.clone().lerp(to, 0.5).add(new THREE.Vector3(0, -2.5, 0))
      const curve = new THREE.CatmullRomCurve3([m.at.clone().add(new THREE.Vector3(0, -0.2, 0)), mid, to])
      const linkMat = new THREE.MeshBasicMaterial({ color: C.mint, transparent: true, opacity: 0, toneMapped: false, depthWrite: false })
      const link = new THREE.Mesh(new THREE.TubeGeometry(curve, 64, 0.04, 6), linkMat)
      const pulses = [0, 1, 2].map(() => {
        const p = new THREE.Mesh(k.sph(0.13, 12, 8), k.glow(C.mint))
        p.visible = false
        return p
      })
      this.scene.add(link, ...pulses)
      this.machines.push({ group: g, link, linkMat, pulses, curve, tag })
    }

    // Task cards: they leave the board and land on the desks.
    const colours = ['#ffe08a', '#c9bfff', '#8ff0d4', '#ffc2d1', '#ffe08a', '#8ff0d4']
    CARDS.forEach((_, i) => {
      const card = k.mesh(k.rbox(0.42, 0.03, 0.3, 0.012), k.std(colours[i]!, 0.8), 0, 0, 0, false)
      card.visible = false
      this.scene.add(card)
      this.cards.push(card)
    })

    // Main, a glowing rail above the station, and a branch from each desk up to it (drawn for the desks with a task).
    this.railMat = new THREE.MeshBasicMaterial({ color: C.mint, transparent: true, opacity: 0, toneMapped: false })
    this.rail = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, 18, 12), this.railMat)
    this.rail.rotation.z = Math.PI / 2
    this.rail.position.set(0, RAIL_Y, -1)
    this.scene.add(this.rail)
    DESK_AT.forEach(([x, z], di) => {
      const a = new THREE.Vector3(x, 2.15, z - 0.6)
      const top = new THREE.Vector3(x * 0.55, RAIL_Y, -1)
      const curve = new THREE.CubicBezierCurve3(a, new THREE.Vector3(x, 4.3, z - 0.6), new THREE.Vector3(x * 0.8, RAIL_Y - 0.3, -0.5), top)
      const geo = new THREE.TubeGeometry(curve, 48, 0.035, 6)
      const mat = new THREE.MeshBasicMaterial({ color: CREW[di]!.color, transparent: true, opacity: 0.95, toneMapped: false })
      const mesh = new THREE.Mesh(geo, mat)
      geo.setDrawRange(0, 0)
      this.scene.add(mesh)
      this.branches.push({ mesh, count: geo.index!.count })
      const dot = new THREE.Mesh(k.sph(0.16, 16, 12), k.glow(CREW[di]!.color))
      dot.position.copy(top)
      dot.scale.setScalar(0.001)
      this.commits.push(dot)
      this.scene.add(dot)
    })

    this.drawBoard()
    const el = this.renderer.domElement
    el.addEventListener('pointermove', (e) => this.pointerMove(e))
    el.addEventListener('pointerleave', () => this.setHovered(null))
    el.addEventListener('click', (e) => {
      const id = this.pick(e.clientX, e.clientY)
      if (id) this.wave(id)
    })
    window.addEventListener('pointermove', (e) => this.pointer.set((e.clientX / innerWidth) * 2 - 1, (e.clientY / innerHeight) * 2 - 1), { passive: true, signal: this.stop.signal })
    this.ro = new ResizeObserver(() => this.resize())
    this.ro.observe(host)
    this.resize()
    this.renderer.setAnimationLoop(() => this.frame())
  }

  /** The scroll position as a chapter index with a fraction (see `progressAt`). */
  setProgress(p: number) {
    this.p = p
  }

  /** Moves the picture so the subject sits beside the text (`x`, to the side away from it) or above it (`y`, on narrow screens). */
  setOffset(x: number, y: number) {
    this.offsetX = x
    this.offsetY = y
    this.resize()
  }

  /** Lights one robot's ring (the page's crew list points at it), or none. */
  setHighlight(id: string | null) {
    this.highlight = id
  }

  /** The plan the reader approved: its titles go on the board. */
  setPlan(tasks: { title: string; agent: string }[], approved: boolean) {
    this.plan = tasks
    this.approved = approved
    // Once approved, the cards go to the plan's own agents.
    const desks = tasks.map((t) => CREW.findIndex((m) => m.name === t.agent)).filter((d) => d >= 0).slice(0, CARDS.length)
    this.targets = approved && desks.length ? desks : [...CARDS]
    this.drawBoard()
  }

  /** A branch was accepted: its line flashes into main. */
  merge() {
    this.merged = this.clock.getElapsed()
  }

  wave(id: string) {
    const d = id === MANAGER_ID ? this.manager : this.desks.find((x) => x.member?.id === id)
    if (d) d.waved = this.clock.getElapsed()
  }

  /** Stops drawing and takes the canvas and labels off the page, so the page can start a fresh scene. */
  dispose() {
    this.renderer.setAnimationLoop(null)
    this.ro.disconnect()
    this.stop.abort()
    this.kit.dispose()
    this.renderer.dispose()
    this.renderer.domElement.remove()
    this.labels.domElement.remove()
  }

  private desk(member: CrewMember | null, r: () => number, console: boolean): Desk {
    const k = this.kit, g = new THREE.Group()
    const top = k.std(C.desk, 0.6), side = k.std(C.deskSide, 0.7)
    const W = console ? 2.3 : 1.7
    const strip = new THREE.MeshBasicMaterial({ color: DIM, toneMapped: false })
    // Built facing -z like the app's desks, then turned so the robots face the camera.
    const inner = new THREE.Group()
    inner.rotation.y = Math.PI
    g.add(inner)
    inner.add(k.mesh(k.rbox(W, 0.12, 0.8, 0.05), top, 0, 0.74, 0))
    inner.add(k.mesh(k.rbox(0.36, 0.7, 0.7, 0.04), top, -W / 2 + 0.22, 0.36, 0.01), k.mesh(k.rbox(W - 0.44, 0.66, 0.2, 0.03), side, 0.16, 0.36, -0.22))
    inner.add(k.mesh(k.rbox(0.2, 0.66, 0.66, 0.03), side, W / 2 - 0.14, 0.36, 0.01))
    inner.add(k.mesh(k.rbox(0.5, 0.075, 0.03, 0.02), strip, 0.12, 0.52, -0.325, false))
    const screen = new THREE.MeshStandardMaterial({ color: 0x0d1030, roughness: 0.2, emissive: 0xffffff, emissiveMap: k.T('code', codeTex), emissiveIntensity: 0.08 })
    if (console) {
      const panel = k.mesh(k.rbox(W - 0.3, 0.08, 0.5, 0.03), k.std('#8a7ba8', 0.55), 0, 0.86, -0.12)
      panel.rotation.x = 0.35
      const sm = new THREE.Mesh(k.G('cscreen', () => new THREE.PlaneGeometry(1.5, 0.3)), screen)
      sm.position.set(0, 0.905, -0.11)
      sm.rotation.x = -Math.PI / 2 + 0.35
      inner.add(panel, sm)
    } else {
      const base = k.std('#7d7196', 0.4, 0.35)
      inner.add(k.mesh(k.rbox(0.56, 0.025, 0.38, 0.01), base, 0, 0.815, 0.08))
      const lid = new THREE.Group()
      lid.position.set(0, 0.825, -0.1)
      lid.rotation.x = -0.28
      lid.add(k.mesh(k.rbox(0.58, 0.4, 0.025, 0.012), base, 0, 0.2, 0))
      const sm = new THREE.Mesh(k.G('screen', () => new THREE.PlaneGeometry(0.53, 0.35)), screen)
      sm.position.set(0, 0.2, 0.014)
      lid.add(sm)
      inner.add(lid, k.mesh(k.cyl(0.06, 0.055, 0.14, 20), k.std(C.white, 0.5), 0.5, 0.87, -0.08))
      const n = 1 + Math.floor(r() * 3)
      for (let i = 0; i < n; i++) {
        const b = k.mesh(k.rbox(0.28, 0.05, 0.2, 0.012), k.std(i % 2 ? C.violetSoft : C.violet, 0.7), 0.62, 0.826 + i * 0.052, 0.18, false)
        b.rotation.y = (r() - 0.5) * 0.5
        inner.add(b)
      }
    }
    const halo = new THREE.SpriteMaterial({ map: k.T('glow', glowTex), color: MINT, blending: THREE.AdditiveBlending, transparent: true, opacity: 0, depthWrite: false })
    const sprite = new THREE.Sprite(halo)
    sprite.scale.set(1.5, 1.1, 1)
    sprite.position.set(0, 1.05, 0.02)
    inner.add(sprite)
    // A chair: seat, back and a post.
    const chair = new THREE.Group()
    chair.position.set(0, 0, 0.72)
    const cm = k.std(C.violetDeep, 0.6)
    chair.add(k.mesh(k.rbox(0.56, 0.08, 0.5, 0.03), cm, 0, 0.47, 0), k.mesh(k.rbox(0.56, 0.6, 0.08, 0.03), cm, 0, 0.8, 0.26), k.mesh(k.cyl(0.04, 0.04, 0.42, 10), k.std('#2b2a4a', 0.5, 0.3), 0, 0.22, 0))
    inner.add(chair)
    const robot = buildRobot(k, console ? 'hexagon' : member!.shape, member?.color ?? '#5ce7c0')
    robot.root.position.set(0, 0.51, 0.66)
    inner.add(robot.root)
    const ringMat = new THREE.MeshBasicMaterial({ color: member?.color ?? C.mint, toneMapped: false, transparent: true, opacity: 0 })
    const ring = new THREE.Mesh(k.G('ring', () => new THREE.TorusGeometry(0.62, 0.035, 8, 6)), ringMat)
    ring.rotation.x = -Math.PI / 2
    ring.position.set(0, 0.035, 0.72)
    inner.add(ring)
    const beam = new THREE.Mesh(k.G('beam', () => new THREE.CylinderGeometry(0.55, 0.7, 5, 24, 1, true)), new THREE.MeshBasicMaterial({ color: C.mint, transparent: true, opacity: 0, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false }))
    beam.position.set(0, 2.5, 0.66)
    inner.add(beam)
    const hit = new THREE.Mesh(k.G('hit', () => new THREE.BoxGeometry(1.2, 2.2, 1.4)), new THREE.MeshBasicMaterial({ visible: false }))
    hit.position.set(0, 1.1, 0.66)
    hit.userData.id = member?.id ?? MANAGER_ID
    inner.add(hit)
    this.scene.add(g)
    return { member, group: g, robot, screen, strip, halo, ring: ringMat, beam, hit, phase: r() * 10, k: 0, waved: -10 }
  }

  private drawBoard() {
    const key = JSON.stringify([this.plan, this.approved, Math.round(this.storyNow().plan * 6)])
    if (key === this.lastBoard) return
    this.lastBoard = key
    const g = this.board.ctx, W = 1024, H = 512
    g.fillStyle = '#141433'
    g.fillRect(0, 0, W, H)
    g.strokeStyle = 'rgba(168,154,255,.18)'
    g.lineWidth = 2
    for (let x = 0; x < W; x += 64) { g.beginPath(); g.moveTo(x, 0); g.lineTo(x, H); g.stroke() }
    g.fillStyle = '#a89aff'
    g.font = '600 40px "Avenir Next", system-ui, sans-serif'
    g.fillText(this.approved ? 'Plan approved' : 'Plan', 56, 82)
    g.fillStyle = this.approved ? '#5ce7c0' : '#ffd166'
    g.beginPath()
    g.arc(W - 72, 68, 14, 0, Math.PI * 2)
    g.fill()
    const tasks = this.plan.length ? this.plan : [
      { title: 'Sign in with GitHub', agent: 'Ada' },
      { title: 'OAuth callback route', agent: 'Bolt' },
      { title: 'Session cookie tests', agent: 'Kip' },
      { title: 'Users table migration', agent: 'Ion' },
    ]
    const shown = Math.max(1, Math.round(this.storyNow().plan * tasks.length))
    tasks.slice(0, Math.min(5, shown)).forEach((t, i) => {
      const y = 140 + i * 72
      g.fillStyle = 'rgba(255,255,255,.06)'
      g.fillRect(48, y - 44, W - 96, 60)
      g.fillStyle = '#f1f2fa'
      g.font = '500 32px "Avenir Next", system-ui, sans-serif'
      g.fillText(t.title, 72, y)
      g.fillStyle = '#5ce7c0'
      g.font = '500 28px ui-monospace, Menlo, monospace'
      const w = g.measureText(t.agent).width
      g.fillText(t.agent, W - 72 - w, y)
    })
    this.board.tex.needsUpdate = true
  }

  private storyNow(): Story {
    return storyAt(this.still.matches ? Math.round(this.p) : this.p)
  }

  private frame() {
    this.clock.update()
    const dt = Math.min(0.05, this.clock.getDelta())
    const still = this.still.matches
    const t = still ? 2 : this.clock.getElapsed()
    const p = still ? Math.round(this.p) : this.p
    const s = storyAt(p)
    this.drawBoard()

    // Camera: the chapter's shot, nudged by the pointer.
    const shot = shotAt(p)
    this.sway.lerp(still ? new THREE.Vector2() : this.pointer, 1 - Math.exp(-dt * 3))
    this.camera.position.set(shot.pos[0] + this.sway.x * 0.9, shot.pos[1] - this.sway.y * 0.5, shot.pos[2])
    this.camera.lookAt(shot.look[0], shot.look[1], shot.look[2])
    const side = sideAt(p)
    if (Math.abs(side - this.side) > 1e-4) {
      this.side = side
      this.resize()
    }

    // Machines grow in one after another, and work flows along their links once the crew works.
    this.machines.forEach((m, i) => {
      const v = ease(span(s.machines, i * 0.25, i * 0.25 + 0.5))
      m.group.scale.setScalar(Math.max(0.001, v))
      m.group.position.y = MACHINES[i]!.at.y + Math.sin(t * 0.6 + i * 2) * 0.18
      m.group.rotation.y = Math.sin(t * 0.25 + i) * 0.3
      m.linkMat.opacity = 0.55 * span(s.machines, i * 0.25 + 0.3, i * 0.25 + 0.6)
      m.tag.style.opacity = String(v * (p < 2.6 || p > 5.6 ? 1 : 0))
      m.pulses.forEach((pl, j) => {
        pl.visible = m.linkMat.opacity > 0.2 && !still
        pl.position.copy(m.curve.getPointAt(((t * 0.22 + j / 3 + i * 0.13) % 1)))
      })
    })

    for (const r of this.rugs) (r.material as THREE.MeshStandardMaterial).opacity = 0.2 + 0.8 * s.crew
    this.desks.forEach((d, i) => {
      // The robot beams in at its desk.
      const b = ease(span(s.crew, i * 0.08, i * 0.08 + 0.36))
      d.robot.root.visible = b > 0.02
      d.robot.root.scale.setScalar(1.12 * Math.max(0.001, b))
      ;(d.beam.material as THREE.MeshBasicMaterial).opacity = still ? 0 : Math.sin(b * Math.PI) * 0.35
      // It works once its card has landed; without a task it stays idle.
      const card = this.targets.indexOf(i)
      const start = card >= 0 ? card * 0.09 + 0.45 : Infinity
      d.k += ((s.work > start ? 1 : 0) - d.k) * (1 - Math.exp(-dt * 4))
      if (still) d.k = s.work > start ? 1 : 0
      this.poseDesk(d, t, d.k)
      d.ring.opacity = this.highlight === d.member?.id || this.hovered === d.member?.id ? 1 : 0.25 * b
    })
    this.poseDesk(this.manager, t, ease(span(s.plan, 0, 0.6)) * 0.7 + 0.3)
    this.manager.ring.opacity = this.hovered === MANAGER_ID ? 1 : 0.35

    // Cards: up off the board, across, and down onto the desks.
    this.cards.forEach((c, i) => {
      const desk = this.targets[i]
      const f = ease(span(s.work, i * 0.09, i * 0.09 + 0.45))
      c.visible = desk !== undefined && s.plan > 0.5 && f > 0 && s.branches < 1
      if (desk === undefined) return
      const [x, z] = DESK_AT[desk]!
      const from = new THREE.Vector3(BOARD_AT.x + (i - 2.5) * 0.5, BOARD_AT.y + 0.6, BOARD_AT.z + 0.4)
      const to = new THREE.Vector3(x + 0.55, 0.83, z - 0.25)
      c.position.lerpVectors(from, to, f)
      c.position.y += Math.sin(f * Math.PI) * 3
      c.rotation.set(Math.sin(f * Math.PI) * 0.6, f * Math.PI * 2 + i, 0)
    })

    // Branches rise from the desks into main, one after another; an accepted one flashes.
    const flash = Math.max(0, 1 - (this.clock.getElapsed() - this.merged) / 1.2)
    this.railMat.opacity = Math.min(1, 0.85 * ease(span(s.branches, 0, 0.3)) + flash * 0.4)
    this.rail.visible = this.railMat.opacity > 0.01
    this.branches.forEach((br, d) => {
      const i = this.targets.indexOf(d)
      const f = i < 0 ? 0 : ease(span(s.branches, i * 0.1, i * 0.1 + 0.45))
      br.mesh.geometry.setDrawRange(0, Math.floor((br.count * f) / 3) * 3)
      this.commits[d]!.scale.setScalar(f >= 1 ? 1 + flash * 0.8 : 0.001)
    })

    this.system.tick(t, !still)
    this.renderer.render(this.scene, this.camera)
    this.labels.render(this.scene, this.camera)
  }

  private poseDesk(d: Desk, t: number, k: number) {
    poseRobot(d.robot, k, t, d.phase)
    d.screen.emissiveIntensity = lerp(0.08, 1, k)
    d.strip.color.copy(DIM).lerp(MINT, k)
    d.halo.opacity = 0.32 * k
    // A wave: the right arm up, swinging, for two seconds.
    const w = this.clock.getElapsed() - d.waved
    if (w < 2) {
      const a = d.robot.arms[1]!
      const up = Math.sin(Math.min(1, w * 4, (2 - w) * 4) * Math.PI / 2)
      a.shoulder.rotation.set(0, 0, lerp(a.shoulder.rotation.z, 2.5 + Math.sin(w * 14) * 0.25, up))
      a.elbow.rotation.x = lerp(a.elbow.rotation.x, 0.2, up)
      d.robot.head.rotation.y = 0
      for (const e of d.robot.eyes) e.scale.y = 1
      d.robot.eyeMat.color.copy(MINT)
    }
  }

  private pick(x: number, y: number): string | null {
    const rect = this.renderer.domElement.getBoundingClientRect()
    const v = new THREE.Vector2(((x - rect.left) / rect.width) * 2 - 1, -((y - rect.top) / rect.height) * 2 + 1)
    this.ray.setFromCamera(v, this.camera)
    const hits = [...this.desks.filter((d) => d.robot.root.visible), this.manager].map((d) => d.hit)
    const found = this.ray.intersectObjects(hits, false)[0]
    return (found?.object.userData.id as string | undefined) ?? null
  }

  private pointerMove(e: PointerEvent) {
    const id = this.pick(e.clientX, e.clientY)
    this.setHovered(id)
    this.renderer.domElement.style.cursor = id ? 'pointer' : ''
    if (id) this.onHover({ id, x: e.clientX, y: e.clientY })
  }

  private setHovered(id: string | null) {
    if (id === this.hovered) return
    this.hovered = id
    if (!id) this.onHover(null)
  }

  private resize() {
    const w = this.host.clientWidth, h = this.host.clientHeight
    if (!w || !h) return
    this.renderer.setSize(w, h, false)
    this.labels.setSize(w, h)
    this.camera.aspect = w / h
    this.camera.fov = w < h ? 56 : 40
    this.camera.setViewOffset(w, h, -this.offsetX * this.side, this.offsetY, w, h)
    this.camera.updateProjectionMatrix()
  }
}

function panelTex() {
  return canvasTex(512, 512, (g) => {
    const r = rng('panels')
    for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) {
      const v = 224 + Math.floor(r() * 31)
      g.fillStyle = `rgb(${v},${v},${v})`
      g.fillRect(x * 128, y * 128, 128, 128)
    }
    g.strokeStyle = 'rgba(40,30,80,.28)'
    g.lineWidth = 3
    for (let i = 0; i <= 4; i++) { g.strokeRect(i * 128, -4, 0, 520); g.strokeRect(-4, i * 128, 520, 0) }
  }, true)
}

function codeTex() {
  return canvasTex(256, 168, (g) => {
    const r = rng('code')
    g.fillStyle = '#0d1030'
    g.fillRect(0, 0, 256, 168)
    const cols = ['#a89aff', '#5ce7c0', '#ffd166', '#ff9ecb', '#c9cbe0']
    for (let y = 14; y < 160; y += 13) {
      let x = 14 + Math.floor(r() * 3) * 14
      const n = 1 + Math.floor(r() * 4)
      for (let i = 0; i < n && x < 230; i++) {
        const w = 14 + r() * 50
        g.fillStyle = cols[Math.floor(r() * cols.length)]!
        g.fillRect(x, y, Math.min(w, 240 - x), 6)
        x += w + 8
      }
    }
  })
}

function glowTex() {
  return canvasTex(128, 128, (g) => {
    const gr = g.createRadialGradient(64, 64, 0, 64, 64, 64)
    gr.addColorStop(0, 'rgba(255,255,255,1)')
    gr.addColorStop(0.35, 'rgba(255,255,255,.45)')
    gr.addColorStop(1, 'rgba(255,255,255,0)')
    g.fillStyle = gr
    g.fillRect(0, 0, 128, 128)
  })
}
