// Life around the station: Scraptron starships on their rounds, a mothership far off, and a belt of
// tumbling rocks. Pure scenery: nothing here can be clicked, and it stands still with reduced motion.
import * as THREE from 'three'
import { MARK } from '@/ui/logo'
import { C, canvasTex, type Kit, rng } from './kit'

/**
 * One ship's flight: an ellipse round the station, rising and falling, weaving from side to side. A chaser
 * flies the same ellipse a little behind the one it chases (`lag`); now and then a ship rolls.
 */
interface Route { ship: THREE.Group; a: number; b: number; y: number; rise: number; speed: number; phase: number; tilt: number; weave: number; lag: number; chaser: boolean; roll: number }
interface Rock { at: THREE.Vector3; angle: number; radius: number; size: number; axis: THREE.Vector3; spin: number; drift: number }

/** The mark on a hull: violet hexagon and its mint underline, on transparent. */
function markTex() {
  return canvasTex(256, 256, (g) => {
    g.scale(4, 4)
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

/** The name along the mothership's side. */
function nameTex() {
  return canvasTex(1024, 128, (g) => {
    g.fillStyle = '#ece6f0'
    g.font = '800 92px ui-sans-serif, system-ui, sans-serif'
    g.textAlign = 'center'
    g.textBaseline = 'middle'
    g.fillText('S C R A P T R O N', 512, 68)
  })
}

function glowTex() {
  return canvasTex(128, 128, (g) => {
    const gr = g.createRadialGradient(64, 64, 0, 64, 64, 64)
    gr.addColorStop(0, 'rgba(255,255,255,1)')
    gr.addColorStop(0.3, 'rgba(255,255,255,.5)')
    gr.addColorStop(1, 'rgba(255,255,255,0)')
    g.fillStyle = gr
    g.fillRect(0, 0, 128, 128)
  })
}

/** A cone of light behind an engine, bright at the nozzle and gone at its tip (pointing along -z). */
function trail(length: number, width: number) {
  const geo = new THREE.CylinderGeometry(width, 0.01, length, 12, 4, true)
  geo.rotateX(-Math.PI / 2)
  geo.translate(0, 0, -length / 2)
  const pos = geo.getAttribute('position')
  const col = new Float32Array(pos.count * 4)
  const mint = new THREE.Color(C.mint)
  for (let i = 0; i < pos.count; i++) {
    const f = 1 + pos.getZ(i) / length
    col.set([mint.r, mint.g, mint.b, Math.max(0, f) ** 1.6 * 0.75], i * 4)
  }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 4))
  return new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, side: THREE.DoubleSide }))
}

/**
 * A Scraptron fighter, nose along +z: a long violet hull with a sharp white nose, swept wings bent down at
 * the tips, a cannon under each wing, mint cockpit and engines, the mark on top. It never fires.
 */
function starship(k: Kit, mark: THREE.Texture, glow: THREE.Texture, r: () => number) {
  const g = new THREE.Group()
  const hull = k.std(C.violet, 0.4, 0.35), white = k.std(C.white, 0.35, 0.15), dark = k.std(C.violetDeep, 0.45, 0.4)
  const body = k.mesh(k.cap(0.5, 2.8), hull, 0, 0, 0, false)
  body.rotation.x = Math.PI / 2
  body.scale.set(1, 1, 0.62)
  const nose = k.mesh(k.G('fighternose', () => new THREE.ConeGeometry(0.4, 1.9, 6)), white, 0, -0.02, 2.55, false)
  nose.rotation.x = Math.PI / 2
  const cockpit = k.mesh(k.sph(0.32, 18, 12), k.glow(C.mint), 0, 0.26, 1.15, false)
  cockpit.scale.set(0.8, 0.45, 1.7)
  g.add(body, nose, cockpit)
  for (const s of [-1, 1]) {
    // Wings swept hard back, their tips bent down; a lit edge and a cannon under each.
    const wing = k.mesh(k.rbox(2.6, 0.08, 1.1, 0.03), white, s * 1.45, -0.12, -0.75, false)
    wing.rotation.set(0, s * 0.62, s * -0.16)
    const edge = k.mesh(k.rbox(2.0, 0.05, 0.06, 0.02), k.glow(C.mint), s * 1.5, -0.05, -0.18, false)
    edge.rotation.set(0, s * 0.62, s * -0.16)
    const canard = k.mesh(k.rbox(0.9, 0.05, 0.4, 0.02), dark, s * 0.6, 0, 1.5, false)
    canard.rotation.y = s * 0.5
    const gun = k.mesh(k.cyl(0.06, 0.08, 1.6, 10), dark, s * 1.1, -0.32, 0.45, false)
    gun.rotation.x = Math.PI / 2
    const pod = k.mesh(k.cyl(0.22, 0.32, 1.5, 16), dark, s * 2.3, -0.4, -1.25, false)
    pod.rotation.x = Math.PI / 2
    const flame = new THREE.Sprite(new THREE.SpriteMaterial({ map: glow, color: C.mint, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, toneMapped: false }))
    flame.scale.setScalar(1.3)
    flame.position.set(s * 2.3, -0.4, -2.05)
    const tr = trail(7 + r() * 4, 0.28)
    tr.position.set(s * 2.3, -0.4, -2)
    g.add(wing, edge, canard, gun, pod, flame, tr)
  }
  // Twin tail fins, leaning out.
  for (const s of [-1, 1]) {
    const fin = k.mesh(k.rbox(0.07, 0.9, 1.1, 0.03), dark, s * 0.32, 0.5, -1.35, false)
    fin.rotation.set(-0.5, 0, s * 0.35)
    g.add(fin)
  }
  const flame = new THREE.Sprite(new THREE.SpriteMaterial({ map: glow, color: C.mint, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, toneMapped: false }))
  flame.scale.setScalar(2)
  flame.position.set(0, 0, -2.2)
  const tr = trail(10 + r() * 5, 0.42)
  tr.position.set(0, 0, -2.1)
  const decal = new THREE.Mesh(new THREE.PlaneGeometry(0.8, 0.8), new THREE.MeshBasicMaterial({ map: mark, transparent: true, depthWrite: false }))
  decal.rotation.x = -Math.PI / 2
  decal.position.set(0, 0.32, -0.5)
  g.add(flame, tr, decal)
  return g
}

/**
 * A flat hull from a top-view outline (x across, z along, bow at +z), `height` thick and bevelled, centred on
 * y = 0.
 */
function hullGeometry(outline: [number, number][], height: number, bevel: number) {
  const shape = new THREE.Shape(outline.map(([x, z]) => new THREE.Vector2(x, z)))
  const geo = new THREE.ExtrudeGeometry(shape, { depth: height - bevel * 2, bevelEnabled: true, bevelSize: bevel, bevelThickness: bevel, bevelSegments: 2, curveSegments: 4 })
  // The shape's y becomes the ship's z; the extrusion goes down, so lift it back to the middle.
  geo.rotateX(Math.PI / 2)
  geo.translate(0, height / 2 - bevel, 0)
  geo.computeVertexNormals()
  return geo
}

/**
 * The mothership, a capital ship: a long arrow-shaped hull with a pointed bow, a raised deck, a command
 * tower with a lit bridge, wings with engine pods, three big engines at the stern, rows of lit windows and the
 * name along both sides. Bow along +z.
 */
function mothership(k: Kit, glow: THREE.Texture) {
  const g = new THREE.Group()
  const hull = k.std(C.violetDeep, 0.45, 0.35), plate = k.std(C.plate, 0.55, 0.2), violet = k.std(C.violet, 0.45, 0.3), dark = k.std('#2a2160', 0.5, 0.4)
  // The lower hull and the deck on top of it, both arrow-shaped.
  const lower = new THREE.Mesh(hullGeometry([[-4.6, -20], [4.6, -20], [5.4, -9], [5.2, 6], [2.6, 20], [0, 31], [-2.6, 20], [-5.2, 6], [-5.4, -9]], 3.4, 0.5), hull)
  const deck = new THREE.Mesh(hullGeometry([[-3.4, -19], [3.4, -19], [3.8, -6], [3.5, 6], [1.6, 17], [0, 23], [-1.6, 17], [-3.5, 6], [-3.8, -6]], 1.4, 0.3), plate)
  deck.position.y = 2.2
  const keel = k.mesh(k.rbox(1.2, 1.8, 26, 0.4), hull, 0, -2.2, 2, false)
  g.add(lower, deck, keel)
  // A stripe along the deck and a glowing seam down the middle.
  g.add(k.mesh(k.rbox(0.5, 0.06, 30, 0.02), k.glow(C.mint), 0, 2.93, 1, false))
  for (const s of [-1, 1]) g.add(k.mesh(k.rbox(0.9, 0.08, 24, 0.03), violet, s * 2.2, 2.93, -2, false))

  // The command tower, set back, with a wide bridge lit across its front and a mast on top.
  g.add(k.mesh(k.rbox(4.4, 2.6, 6, 0.4), plate, 0, 4.2, -12), k.mesh(k.rbox(3.2, 1.6, 4.2, 0.3), violet, 0, 6.2, -12.4))
  const bridge = k.mesh(k.rbox(6.4, 1.2, 2.8, 0.35), plate, 0, 7.4, -11.6)
  const glass = k.mesh(k.rbox(5.4, 0.36, 0.06, 0.03), k.glow(C.lamp), 0, 7.45, -10.18, false)
  g.add(bridge, glass)
  for (const s of [-1, 1]) g.add(k.mesh(k.rbox(0.06, 0.36, 2, 0.02), k.glow(C.lamp), s * 3.22, 7.45, -11.6, false))
  g.add(k.mesh(k.cyl(0.12, 0.16, 3.4, 8), dark, 0.8, 9.6, -12.2), k.mesh(k.sph(0.22, 10, 8), k.glow(C.mint), 0.8, 11.4, -12.2, false))
  const dish = k.mesh(k.G('mshipdish', () => new THREE.SphereGeometry(1, 20, 10, 0, Math.PI * 2, 0, Math.PI / 3)), plate, -1.2, 8.4, -12.6, false)
  dish.rotation.x = -0.7
  g.add(dish)
  // Turrets along the deck.
  for (const z of [-2, 8]) {
    g.add(k.mesh(k.cyl(0.9, 1.1, 0.6, 16), violet, 0, 3.2, z))
    for (const s of [-1, 1]) {
      const barrel = k.mesh(k.cyl(0.12, 0.12, 2.2, 8), dark, s * 0.35, 3.45, z + 1.2, false)
      barrel.rotation.x = Math.PI / 2
      g.add(barrel)
    }
  }

  for (const s of [-1, 1]) {
    // A wing reaching out and back, with an engine pod at its tip.
    const wing = k.mesh(k.rbox(7, 0.5, 9, 0.2), hull, s * 8, -0.4, -10, false)
    wing.rotation.y = s * 0.3
    const edge = k.mesh(k.rbox(6, 0.12, 0.14, 0.05), k.glow(C.mint), s * 8.4, -0.15, -5.8, false)
    edge.rotation.y = s * 0.3
    const pod = k.mesh(k.cyl(1, 1.2, 8, 18), violet, s * 11.2, -0.4, -12, false)
    pod.rotation.x = Math.PI / 2
    const podCap = k.mesh(k.G('mshippodcap', () => new THREE.ConeGeometry(1, 2.4, 18)), plate, s * 11.2, -0.4, -6.8, false)
    podCap.rotation.x = Math.PI / 2
    g.add(wing, edge, pod, podCap)
    const podFlame = new THREE.Sprite(new THREE.SpriteMaterial({ map: glow, color: C.mint, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, toneMapped: false }))
    podFlame.scale.setScalar(3.6)
    podFlame.position.set(s * 11.2, -0.4, -16.4)
    const podTrail = trail(16, 0.95)
    podTrail.position.set(s * 11.2, -0.4, -16.1)
    g.add(podFlame, podTrail)

    // Two rows of windows along the side (warm above, mint below), the name between them, lights at the bow.
    for (let i = 0; i < 12; i++) g.add(k.mesh(k.box(0.06, 0.26, 0.9), k.glow(C.lamp), s * 5.3, 0.9, -8 + i * 1.15, false))
    for (let i = 0; i < 16; i++) g.add(k.mesh(k.box(0.06, 0.2, 0.7), k.glow(C.mint), s * 5.3, -1.1, -8.4 + i * 0.95, false))
    const name = new THREE.Mesh(new THREE.PlaneGeometry(12, 1.5), new THREE.MeshBasicMaterial({ map: nameTex(), transparent: true, depthWrite: false, toneMapped: false }))
    name.position.set(s * 5.32, -0.1, -1.8)
    // Facing out on each side, so it reads left to right from either.
    name.rotation.y = s * Math.PI / 2
    g.add(name)
    g.add(k.mesh(k.sph(0.25, 10, 8), k.glow(s < 0 ? '#ff6b7a' : C.mint), s * 2.7, 0.2, 19.6, false))
  }

  // The stern: an engine block with three big nozzles, each with a glowing core, a flare and a long trail.
  g.add(k.mesh(k.rbox(9.6, 3.2, 3, 0.4), dark, 0, 0, -20.6))
  for (const [x, y, rad] of [[-3, -0.2, 1.3], [3, -0.2, 1.3], [0, 0.6, 1.6]] as const) {
    const nozzle = k.mesh(k.cyl(rad, rad * 1.25, 2.2, 22), violet, x, y, -22.6, false)
    nozzle.rotation.x = Math.PI / 2
    const core = k.mesh(k.cyl(rad * 0.85, rad * 0.85, 0.1, 22), k.glow(C.mint), x, y, -23.72, false)
    core.rotation.x = Math.PI / 2
    const engine = new THREE.Sprite(new THREE.SpriteMaterial({ map: glow, color: C.mint, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, toneMapped: false }))
    engine.scale.setScalar(rad * 4.5)
    engine.position.set(x, y, -24)
    const tr = trail(30, rad * 1.05)
    tr.position.set(x, y, -23.7)
    g.add(nozzle, core, engine, tr)
  }
  return g
}

/** A rough rock: an icosahedron pushed in and out (the same push for corners that meet, so it stays closed). */
function rockGeometry(seed: string) {
  const r = rng(seed)
  const geo = new THREE.IcosahedronGeometry(1, 1)
  const pos = geo.getAttribute('position')
  const bumps = new Map<string, number>()
  const v = new THREE.Vector3()
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i)
    const key = `${v.x.toFixed(3)},${v.y.toFixed(3)},${v.z.toFixed(3)}`
    if (!bumps.has(key)) bumps.set(key, 0.7 + r() * 0.55)
    v.multiplyScalar(bumps.get(key)!)
    pos.setXYZ(i, v.x, v.y * (0.75 + r() * 0.01), v.z)
  }
  geo.computeVertexNormals()
  return geo
}

export function buildTraffic(k: Kit) {
  const group = new THREE.Group()
  const r = rng('traffic')
  const glow = glowTex(), mark = markTex()
  const routes: Route[] = []
  // Four chases: a ship running and weaving, and one on its tail.
  for (let i = 0; i < 4; i++) {
    const base = { a: 1.0 + r() * 0.6, b: 0.85 + r() * 0.5, y: (r() - 0.4) * 22, rise: 3 + r() * 6, speed: (0.08 + r() * 0.06) * (r() < 0.5 ? -1 : 1), phase: r() * Math.PI * 2, tilt: (r() - 0.5) * 0.7 }
    for (const chaser of [false, true]) {
      const ship = starship(k, mark, glow, r)
      ship.scale.setScalar(0.6 + r() * 0.25)
      group.add(ship)
      routes.push({ ...base, ship, weave: 1.5 + r() * 2.5, lag: chaser ? 0.11 + r() * 0.05 : 0, chaser, roll: 6 + r() * 8 })
    }
  }

  const big = mothership(k, glow)
  group.add(big)

  // Three kinds of rock, many of each, drifting round the station in a loose belt.
  const rockMat = new THREE.MeshStandardMaterial({ color: '#7d7192', roughness: 0.95, metalness: 0.05, flatShading: true })
  const kinds = ['a', 'b', 'c'].map((s) => new THREE.InstancedMesh(rockGeometry(`rock-${s}`), rockMat, 22))
  const rocks: Rock[][] = kinds.map((mesh, n) => {
    group.add(mesh)
    return Array.from({ length: mesh.count }, () => {
      const big = r() < 0.12
      return {
        at: new THREE.Vector3(),
        angle: r() * Math.PI * 2,
        radius: 1.25 + r() * 1.1 + n * 0.08,
        size: big ? 2.2 + r() * 2.2 : 0.25 + r() * 1.1,
        axis: new THREE.Vector3(r() - 0.5, r() - 0.5, r() - 0.5).normalize(),
        spin: 0.05 + r() * 0.3,
        drift: (0.004 + r() * 0.006) * (n === 1 ? -1 : 1),
      } satisfies Rock
    }).map((rock) => {
      rock.at.y = (r() - 0.5) * 22
      return rock
    })
  })

  let reach = 30
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3(), ahead = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0), X = new THREE.Vector3(1, 0, 0)
  const place = (rt: Route, t: number, out: THREE.Vector3) => {
    const th = rt.phase + rt.speed * t - Math.sign(rt.speed) * rt.lag
    // Weaving across the path: out and in from the ellipse, up and down faster than the round.
    const wob = Math.sin(t * 1.3 + rt.phase * 3) * rt.weave
    const rad = 1 + wob / (rt.a * reach)
    return out.set(Math.cos(th) * rt.a * reach * rad, rt.y + Math.sin(th * 3) * rt.rise + Math.cos(t * 1.7 + rt.phase) * rt.weave * 0.6, Math.sin(th) * rt.b * reach * rad).applyAxisAngle(X, rt.tilt)
  }

  const tick = (t: number) => {
    for (const rt of routes) {
      // The chaser lags in time a little too, so it follows the same weave its target flew.
      const at = t - (rt.chaser ? 0.35 : 0)
      place(rt, at, rt.ship.position)
      // Where it will be a moment later: the nose points the way it flies, whichever way round it goes.
      place(rt, at + 0.25, ahead)
      rt.ship.up.copy(up)
      rt.ship.lookAt(ahead)
      // Leaning hard into the turn and the weave, and a quick roll every few seconds.
      const lean = Math.sign(rt.speed) * -0.6 + Math.cos(at * 1.3 + rt.phase * 3) * 0.55
      const u = (at % rt.roll) / rt.roll, spin = u > 0.9 ? ((u - 0.9) / 0.1) * Math.PI * 2 : 0
      rt.ship.rotateZ(lean + spin * Math.sign(rt.speed))
    }
    // The mothership crosses far behind, slowly, and comes round again.
    // It starts a little left of the middle, so you see it soon after the office opens.
    const u = ((t * 0.005 + 0.38) % 1) * 2 - 1
    // Low and far, so from the usual view it passes in front of the planet, behind the station.
    big.position.set(u * reach * 4, -reach * 0.8, -reach * 3.6 + Math.sin(u * 2) * reach * 0.4)
    big.lookAt(big.position.x + 1, big.position.y, big.position.z + Math.cos(u * 2) * 0.4)
    kinds.forEach((mesh, n) => {
      rocks[n]!.forEach((rock, i) => {
        const a = rock.angle + rock.drift * t
        p.set(Math.cos(a) * rock.radius * reach, rock.at.y, Math.sin(a) * rock.radius * reach * 0.8)
        q.setFromAxisAngle(rock.axis, rock.spin * t)
        s.setScalar(rock.size)
        mesh.setMatrixAt(i, m.compose(p, q, s))
      })
      mesh.instanceMatrix.needsUpdate = true
    })
  }
  tick(0)

  return {
    group,
    /** How far from the station's middle its outer edge is: ships and rocks keep beyond it. */
    fit(radius: number) {
      reach = Math.max(26, radius + 10)
    },
    tick,
  }
}
