import * as THREE from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'

/** The colours of the orbital workshop (design/scraptron/illustrations). */
export const C = {
  space: 0x12122a,
  violet: '#5a3bd0',
  violetDeep: '#3c2a8c',
  violetSoft: '#7a63d8',
  plate: '#c3b6cf',
  desk: '#b5a8c6',
  deskSide: '#80738f',
  white: '#ece6f0',
  joint: '#2b2a4a',
  face: '#0d2a35',
  mint: '#5ce7c0',
  lamp: '#fff0df',
  brass: '#b59a82',
} as const

/** Shared geometries and materials, and short ways to make meshes of them. */
export class Kit {
  private readonly geos = new Map<string, THREE.BufferGeometry>()
  private readonly mats = new Map<string, THREE.Material>()
  private readonly texs = new Map<string, THREE.Texture>()
  private readonly made = new WeakSet<object>()
  private keep<T extends object>(x: T): T {
    this.made.add(x)
    return x
  }

  G<T extends THREE.BufferGeometry>(key: string, make: () => T): T {
    if (!this.geos.has(key)) this.geos.set(key, this.keep(make()))
    return this.geos.get(key) as T
  }
  /** A texture made once and shared. */
  T(key: string, make: () => THREE.Texture): THREE.Texture {
    if (!this.texs.has(key)) this.texs.set(key, this.keep(make()))
    return this.texs.get(key)!
  }
  /** Whether the kit made this (then the kit disposes it, not whoever used it). */
  owns(x: object) {
    return this.made.has(x)
  }
  std(color: string, rough = 0.7, metal = 0): THREE.MeshStandardMaterial {
    const key = `${color}|${rough}|${metal}`
    if (!this.mats.has(key)) this.mats.set(key, this.keep(new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: metal })))
    return this.mats.get(key) as THREE.MeshStandardMaterial
  }
  /** Lit from within: strips, lamps, screens. */
  glow(color: string): THREE.MeshBasicMaterial {
    const key = `glow|${color}`
    if (!this.mats.has(key)) this.mats.set(key, this.keep(new THREE.MeshBasicMaterial({ color, toneMapped: false })))
    return this.mats.get(key) as THREE.MeshBasicMaterial
  }
  mesh(geo: THREE.BufferGeometry, mat: THREE.Material, x = 0, y = 0, z = 0, cast = true) {
    const m = new THREE.Mesh(geo, mat)
    m.position.set(x, y, z)
    m.castShadow = cast
    m.receiveShadow = true
    return m
  }
  box = (w: number, h: number, d: number) => this.G(`b${w},${h},${d}`, () => new THREE.BoxGeometry(w, h, d))
  rbox = (w: number, h: number, d: number, r = 0.02) => this.G(`r${w},${h},${d},${r}`, () => new RoundedBoxGeometry(w, h, d, 3, Math.min(r, w / 2, h / 2, d / 2)))
  cyl = (a: number, b: number, h: number, s = 16) => this.G(`c${a},${b},${h},${s}`, () => new THREE.CylinderGeometry(a, b, h, s))
  sph = (r: number, w = 20, h = 14) => this.G(`s${r},${w},${h}`, () => new THREE.SphereGeometry(r, w, h))
  cap = (r: number, l: number) => this.G(`p${r},${l}`, () => new THREE.CapsuleGeometry(r, l, 6, 12))
  /** A regular polygon standing up (facing z), with soft edges. */
  prism(sides: number, radius: number, depth: number, bevel: number, turn = 0) {
    return this.G(`x${sides},${radius},${depth},${bevel},${turn}`, () => {
      const shape = new THREE.Shape()
      for (let i = 0; i < sides; i++) {
        const a = turn + (i / sides) * Math.PI * 2
        shape[i ? 'lineTo' : 'moveTo'](Math.cos(a) * radius, Math.sin(a) * radius)
      }
      shape.closePath()
      const g = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: true, bevelSize: bevel, bevelThickness: bevel, bevelSegments: 4, curveSegments: 4 })
      g.translate(0, 0, -depth / 2)
      return g
    })
  }
  /** A straight bar from one point to another. */
  bar(a: THREE.Vector3, b: THREE.Vector3, w: number, h: number, mat: THREE.Material) {
    const len = a.distanceTo(b)
    const m = this.mesh(this.rbox(w, h, Number(len.toFixed(3)), Math.min(w, h) * 0.15), mat)
    m.position.lerpVectors(a, b, 0.5)
    m.lookAt(b)
    return m
  }
  dispose() {
    for (const g of this.geos.values()) g.dispose()
    for (const m of this.mats.values()) m.dispose()
    for (const t of this.texs.values()) t.dispose()
  }
}

export function rng(seed: string) {
  let a = 2166136261
  for (const ch of seed) a = Math.imul(a ^ ch.charCodeAt(0), 16777619)
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
export const pick = <T,>(r: () => number, arr: readonly T[]) => arr[Math.floor(r() * arr.length)]!
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t

export function canvasTex(w: number, h: number, draw: (g: CanvasRenderingContext2D) => void, repeat = false) {
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  draw(c.getContext('2d')!)
  const t = new THREE.CanvasTexture(c)
  t.colorSpace = THREE.SRGBColorSpace
  // Floors and walls are seen at a grazing angle: keep them sharp.
  t.anisotropy = 8
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping
  return t
}
