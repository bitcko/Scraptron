import * as THREE from 'three'
import { C, canvasTex, pick, rng, type Kit } from './kit'

/** Everything outside: stars, the crescent planet, and a satellite on its orbit. */
export function buildSpace() {
  const g = new THREE.Group()
  const r = rng('stars')
  const pos: number[] = [], col: number[] = []
  for (let i = 0; i < 900; i++) {
    const v = new THREE.Vector3(r() * 2 - 1, r() * 2 - 1, r() * 2 - 1).normalize().multiplyScalar(2600)
    pos.push(v.x, v.y, v.z)
    const b = 0.25 + r() * r() * 0.75
    col.push(b * 0.86, b * 0.84, b)
  }
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3))
  g.add(new THREE.Points(geo, new THREE.PointsMaterial({ size: 1.7, sizeAttenuation: false, vertexColors: true, fog: false, depthWrite: false })))

  // The planets and the sun are in system.ts.
  return { group: g }
}

/** The outline of the station's deck: a rectangle with cut corners. */
function outline(x0: number, x1: number, z0: number, z1: number, cut: number) {
  return [[x0 + cut, z0], [x1 - cut, z0], [x1, z0 + cut], [x1, z1 - cut], [x1 - cut, z1], [x0 + cut, z1], [x0, z1 - cut], [x0, z0 + cut]] as const
}
function slab(pts: readonly (readonly [number, number])[], depth: number, hole?: readonly (readonly [number, number])[]) {
  const s = new THREE.Shape(pts.map(([x, z]) => new THREE.Vector2(x, -z)))
  if (hole) s.holes.push(new THREE.Path(hole.map(([x, z]) => new THREE.Vector2(x, -z))))
  const g = new THREE.ExtrudeGeometry(s, { depth, bevelEnabled: true, bevelSize: 0.06, bevelThickness: 0.06, bevelSegments: 2 })
  g.rotateX(-Math.PI / 2)
  return g
}

/** A salvaged plate, riveted on. */
function plate(k: Kit, w: number, h: number, r: () => number) {
  const g = new THREE.Group()
  g.add(k.mesh(k.rbox(w, h, 0.1, 0.05), k.std(C.plate, 0.75)))
  for (const x of [-1, 1]) for (const y of [-1, 1]) {
    const rivet = k.mesh(k.cyl(0.05, 0.05, 0.03, 12), k.std('#9d8fb0', 0.5, 0.3), x * (w / 2 - 0.13), y * (h / 2 - 0.13), 0.055, false)
    rivet.rotation.x = Math.PI / 2
    g.add(rivet)
  }
  g.rotation.z = (r() - 0.5) * 0.08
  return g
}

function solarPanel(k: Kit) {
  const g = new THREE.Group()
  const map = k.T('solar', () => canvasTex(256, 160, (c) => {
    c.fillStyle = '#4b46a8'
    c.fillRect(0, 0, 256, 160)
    c.strokeStyle = '#9d95e6'
    c.lineWidth = 3
    for (let x = 0; x <= 256; x += 64) { c.beginPath(); c.moveTo(x, 0); c.lineTo(x, 160); c.stroke() }
    for (let y = 0; y <= 160; y += 53) { c.beginPath(); c.moveTo(0, y); c.lineTo(256, y); c.stroke() }
  }))
  const face = new THREE.MeshStandardMaterial({ map, roughness: 0.35, metalness: 0.25 })
  g.add(k.mesh(k.rbox(3.6, 0.1, 2.3, 0.03), k.std(C.plate, 0.6)))
  const top = k.mesh(k.G('solarface', () => new THREE.PlaneGeometry(3.45, 2.15)), face, 0, 0.056, 0, false)
  top.rotation.x = -Math.PI / 2
  g.add(top)
  return g
}

/** The hull around the rooms: deck, violet frame, plates, ribs at the back, and what hangs on it. */
export function buildHull(k: Kit, w: number, back: number, front: number, floorMat: THREE.Material) {
  const g = new THREE.Group()
  const r = rng('hull')
  const violet = k.std(C.violet, 0.55, 0.1), deep = k.std(C.violetDeep, 0.6, 0.15), pipe = k.std('#6a5aa0', 0.5, 0.3), grey = k.std('#9d90ad', 0.6, 0.15)
  const x1 = w / 2 + 1.5, x0 = -x1, z0 = -back - 1.2, z1 = front + 1.2, cut = 1.9
  const inner = outline(x0, x1, z0, z1, cut), outer = outline(x0 - 0.55, x1 + 0.55, z0 - 0.55, z1 + 0.55, cut + 0.25)
  g.add(k.mesh(slab(inner, 0.3), floorMat, 0, -0.4, 0, false))
  g.add(k.mesh(slab(outer, 0.62, inner), violet, 0, -0.56, 0))
  g.add(k.mesh(slab(outline(x0 + 0.5, x1 - 0.5, z0 + 0.5, z1 - 0.5, cut), 0.5), deep, 0, -1.05, 0))
  // Along the edges: plates, clamps and lights.
  for (let i = 0; i < 8; i++) {
    const [ax, az] = outer[i]!, [bx, bz] = outer[(i + 1) % 8]!
    const len = Math.hypot(bx - ax, bz - az), dir = Math.atan2(bx - ax, bz - az)
    const n = Math.max(1, Math.round(len / 3.4))
    for (let j = 0; j < n; j++) {
      const f = (j + 0.5) / n
      const holder = new THREE.Group()
      holder.position.set(ax + (bx - ax) * f, -0.28, az + (bz - az) * f)
      holder.rotation.y = dir - Math.PI / 2
      const what = r()
      if (what < 0.5) {
        const p = plate(k, Math.min(len * 0.5, 1.1 + r() * 0.8), 0.72, r)
        p.position.z = 0.1
        holder.add(p)
      } else if (what < 0.75) holder.add(k.mesh(k.rbox(0.5, 0.95, 0.5, 0.06), deep, 0, -0.12, -0.02), k.mesh(k.rbox(0.28, 0.78, 0.2, 0.03), k.std(C.brass, 0.6), 0.6, 0, 0.02))
      else holder.add(k.mesh(k.rbox(1.1, 0.4, 0.1, 0.04), deep, 0, 0, 0.06), k.mesh(k.rbox(0.8, 0.1, 0.05, 0.02), k.glow(C.mint), 0, 0, 0.12, false))
      // The outside faces away from the middle.
      const outward = new THREE.Vector3(0, 0, 1).applyAxisAngle(new THREE.Vector3(0, 1, 0), holder.rotation.y)
      if (outward.dot(new THREE.Vector3(holder.position.x, 0, holder.position.z - (z0 + z1) / 2)) < 0) holder.rotation.y += Math.PI
      g.add(holder)
    }
  }
  // Railings along the front, open in the middle.
  for (const s of [-1, 1]) {
    const from = s * 2.2, to = s * (x1 - cut - 0.1)
    if (Math.abs(to) - Math.abs(from) < 1.2) continue
    const len = Math.abs(to - from), n = Math.max(2, Math.round(len / 1.3) + 1)
    for (let i = 0; i < n; i++) g.add(k.mesh(k.cyl(0.035, 0.035, 0.62, 10), grey, from + ((to - from) * i) / (n - 1), 0.28, z1 - 0.12))
    for (const y of [0.33, 0.6]) g.add(k.bar(new THREE.Vector3(from, y, z1 - 0.12), new THREE.Vector3(to, y, z1 - 0.12), 0.06, 0.06, grey))
  }
  // Ribs behind the rooms, leaning in over them, and a beam with lamps along the top.
  const H = 3.5, zb = z0 + 0.15
  const ribs = Math.max(2, Math.round((x1 - x0 - 2 * cut) / 4.2) + 1)
  for (let i = 0; i < ribs; i++) {
    const x = x0 + cut + ((x1 - x0 - 2 * cut) * i) / (ribs - 1)
    const a = new THREE.Vector3(x, -0.1, zb), b = new THREE.Vector3(x, H - 0.7, zb), c = new THREE.Vector3(x, H, zb + 0.8)
    g.add(k.bar(a, b, 0.42, 0.34, violet), k.bar(b, c, 0.42, 0.34, violet))
    if (r() < 0.65) {
      const p = plate(k, 0.95, 0.9, r)
      p.position.set(x, H - 0.1, zb + 0.18)
      p.rotation.x = -0.75
      g.add(p)
    }
  }
  const xl = x0 + cut, xr = x1 - cut
  g.add(k.bar(new THREE.Vector3(xl - 0.2, H, zb + 0.8), new THREE.Vector3(xr + 0.2, H, zb + 0.8), 0.34, 0.4, violet))
  g.add(k.bar(new THREE.Vector3(xl - 0.2, H - 0.72, zb), new THREE.Vector3(xr + 0.2, H - 0.72, zb), 0.3, 0.3, deep))
  for (let i = 0; i < ribs - 1; i++) {
    const x = xl + ((xr - xl) * (i + 0.5)) / (ribs - 1)
    g.add(k.mesh(k.rbox(1.9, 0.12, 0.3, 0.04), grey, x, H - 0.24, zb + 0.95, false), k.mesh(k.rbox(1.7, 0.07, 0.16, 0.03), k.glow(C.lamp), x, H - 0.32, zb + 0.95, false))
  }
  // Corner struts lean out to the cut corners, so the hull reads as a ring.
  for (const s of [-1, 1]) {
    const x = s * (x1 - cut), xo = s * (x1 + 0.1)
    g.add(k.bar(new THREE.Vector3(x, H, zb + 0.8), new THREE.Vector3(xo, H - 1.1, zb + 1.7), 0.36, 0.36, violet))
    g.add(k.bar(new THREE.Vector3(xo, H - 1.1, zb + 1.7), new THREE.Vector3(xo + s * 0.25, 0.1, zb + 2), 0.36, 0.36, violet))
    const p = plate(k, 1, 1.2, r)
    p.position.set(xo + s * 0.3, 1.35, zb + 1.85)
    p.rotation.y = s * Math.PI / 2
    g.add(p)
  }
  // On the roof: tanks with a pipe, an antenna, a dish.
  const top = H + 0.2, zr = zb + 0.55
  const tank = k.mesh(k.cyl(0.75, 0.75, 1.15, 28), k.std('#8a78b8', 0.5, 0.1), xl + (xr - xl) * 0.42, top + 0.55, zr)
  g.add(tank, k.mesh(k.cyl(0.82, 0.82, 0.14, 28), grey, tank.position.x, top + 1.1, zr), k.mesh(k.rbox(0.62, 0.11, 0.05, 0.02), k.glow(C.mint), tank.position.x, top + 0.68, zr + 0.75, false))
  const dome = k.mesh(k.sph(0.52), violet, tank.position.x - 1.35, top + 0.1, zr)
  const bend = k.mesh(k.G('bend', () => new THREE.TorusGeometry(0.55, 0.13, 12, 24, Math.PI)), pipe, tank.position.x - 0.85, top + 0.5, zr)
  g.add(dome, bend)
  const ax = xl + (xr - xl) * 0.66
  g.add(k.mesh(k.cyl(0.07, 0.1, 1.1, 10), grey, ax, top + 0.5, zr), k.mesh(k.rbox(0.22, 0.2, 0.22, 0.04), violet, ax, top + 1.1, zr), k.mesh(k.cyl(0.03, 0.04, 1.1, 8), grey, ax, top + 1.7, zr), k.mesh(k.sph(0.055), k.std(C.white, 0.5), ax, top + 2.28, zr))
  const dish = new THREE.Group()
  dish.position.set(xl + (xr - xl) * 0.82, top, zr)
  dish.add(k.mesh(k.cyl(0.14, 0.3, 0.7, 16), grey, 0, 0.35, 0))
  const bowl = new THREE.Group()
  bowl.position.y = 0.95
  bowl.rotation.set(0.55, 0.45, 0)
  const bowlMat = k.std('#cfc5d8', 0.65)
  bowlMat.side = THREE.DoubleSide
  bowl.add(k.mesh(k.G('bowl', () => new THREE.SphereGeometry(1.35, 40, 14, 0, Math.PI * 2, 0, 0.82).rotateX(-Math.PI / 2).translate(0, 0, 1.2)), bowlMat), k.mesh(k.sph(0.13), k.glow(C.mint), 0, 0, 0.75, false))
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2 + 0.5
    bowl.add(k.bar(new THREE.Vector3(Math.cos(a) * 0.62, Math.sin(a) * 0.62, 0.05), new THREE.Vector3(0, 0, 0.7), 0.04, 0.04, grey))
  }
  dish.add(bowl)
  g.add(dish)
  // Solar panels on arms, left and right.
  for (const [s, y, z, ry] of [[1, 1.1, z0 + 2.4, 0.35], [1, -0.7, z1 - 2, -0.5], [-1, -0.5, z0 + 4.5, 0.4]] as const) {
    const p = solarPanel(k)
    const x = s * (x1 + 3.4)
    p.position.set(x, y, z)
    p.rotation.set(0.35, ry, s * 0.28)
    g.add(p, k.bar(new THREE.Vector3(s * (x1 + 0.4), y - 0.5, z), new THREE.Vector3(x - s * 0.6, y - 0.25, z), 0.16, 0.16, grey), k.mesh(k.sph(0.2), violet, s * (x1 + 0.7), y - 0.48, z))
  }
  // Below: tanks, a keel, hoses.
  for (const [x, z] of [[x1 * 0.45, z1 - 0.2], [-x1 * 0.5, z0 + 1]] as const) {
    const t = k.mesh(k.cap(0.62, 1.9), k.std('#a79bb8', 0.55, 0.1), x, -1.55, z)
    t.rotation.z = Math.PI / 2
    const band = k.mesh(k.cyl(0.66, 0.66, 0.28, 28), deep, x + 0.35, -1.55, z)
    band.rotation.z = Math.PI / 2
    g.add(t, band, k.mesh(k.rbox(0.62, 0.11, 0.05, 0.02), k.glow(C.mint), x - 0.35, -1.45, z + 0.6, false))
  }
  for (let i = 0; i < Math.max(3, Math.round(w / 5)); i++) {
    const hose = k.mesh(k.G('hose', () => new THREE.TorusGeometry(0.6, 0.09, 10, 24, Math.PI)), pick(r, [pipe, deep, grey]), x0 + cut + r() * (x1 - x0 - 2 * cut), -0.85, z1 + 0.3)
    hose.rotation.z = Math.PI
    g.add(hose)
  }
  return g
}
