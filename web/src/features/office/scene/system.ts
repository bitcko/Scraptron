// The solar system around the station: a sun, the home planet (the office of everyone) and one planet per
// project. The station always floats in front of the planet of the office you look at; going to another
// project moves the whole system until that planet comes round behind the station.
import * as THREE from 'three'
import { CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js'
import { C, canvasTex, rng } from './kit'

export interface SystemBody { id: string; name: string }
/** What `pick` reports: the home planet, or a project's planet. */
export const HOME = '@home'
export const planetPick = (id: string | null) => `@planet:${id ?? HOME}`

/** Where the planet you are at sits, seen from the station: low on the upper left, behind it. */
const ANCHOR = new THREE.Vector3(-62, -62, -230)
/** From the home planet the sun is up and behind on the left, so you see its dark face and a crescent. */
const SUN_DIR = new THREE.Vector3(-0.72, 0.5, -0.48).normalize()
const PALETTE = ['#5ce7c0', '#ff9ecb', '#ffd166', '#7aa7ff', '#ff8a5c', '#b48cff', '#6fd3ff', '#9be36b']
const TRAVEL_MS = 2600

interface Body { id: string; group: THREE.Group; at: THREE.Vector3; radius: number; mat: THREE.ShaderMaterial; label: CSS2DObject; hit: THREE.Mesh; spin: number }

const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2)

/** A planet's surface: noise bands in its colour, lit from `light` (towards the sun), with a bright rim on the lit side. */
function planetMaterial(tint: THREE.Color, seed: number) {
  return new THREE.ShaderMaterial({
    fog: false,
    uniforms: { light: { value: SUN_DIR.clone() }, tint: { value: tint }, seed: { value: seed } },
    vertexShader: 'varying vec3 n; varying vec3 v; varying vec3 p; void main(){ n = normalize(mat3(modelMatrix) * normal); vec4 w = modelMatrix * vec4(position,1.); v = normalize(cameraPosition - w.xyz); p = normalize(position) * 56.; gl_Position = projectionMatrix * viewMatrix * w; }',
    fragmentShader: `uniform vec3 light; uniform vec3 tint; uniform float seed; varying vec3 n; varying vec3 v; varying vec3 p;
      float h(vec3 x){ return fract(sin(dot(floor(x), vec3(12.99, 78.23, 37.72)) + seed) * 43758.5); }
      float noise(vec3 x){ vec3 f = fract(x); f = f*f*(3.-2.*f); vec3 i = floor(x);
        return mix(mix(mix(h(i),h(i+vec3(1,0,0)),f.x),mix(h(i+vec3(0,1,0)),h(i+vec3(1,1,0)),f.x),f.y),mix(mix(h(i+vec3(0,0,1)),h(i+vec3(1,0,1)),f.x),mix(h(i+vec3(0,1,1)),h(i+vec3(1,1,1)),f.x),f.y),f.z); }
      void main(){
        float ground = noise(p * .1) * .55 + noise(p * .27) * .3 + noise(p * .8) * .15;
        float lit = smoothstep(.05, .75, dot(n, light));
        float rim = pow(1. - max(dot(n, v), 0.), 3.2);
        vec3 c = mix(vec3(.035,.03,.09), mix(tint * .35, tint * .95, ground), lit);
        c += rim * smoothstep(0., .5, dot(n, light)) * mix(tint, vec3(1.), .35) * .8;
        gl_FragColor = vec4(c, 1.);
        #include <colorspace_fragment>
      }`,
  })
}

function glowTex(inner: string, outer: string, from = 0) {
  return canvasTex(256, 256, (c) => {
    const gr = c.createRadialGradient(128, 128, from, 128, 128, 128)
    gr.addColorStop(0, inner)
    gr.addColorStop(1, outer)
    c.fillStyle = gr
    c.fillRect(0, 0, 256, 256)
  })
}

/**
 * Builds the system. `onLabel` makes the planet's name tag (the scene owns label styles). The system's
 * group is moved, not the station: `travel` slides it until the chosen planet is at the anchor.
 */
export function buildSystem(bodies: readonly SystemBody[], homeName: string) {
  const group = new THREE.Group()
  const list: Body[] = []
  const sunAt = new THREE.Vector3()

  // The sun: a white-hot ball and a wide warm glow.
  const sun = new THREE.Mesh(new THREE.SphereGeometry(34, 48, 32), new THREE.MeshBasicMaterial({ color: '#fff1d6', toneMapped: false, fog: false }))
  const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex('rgba(255,214,150,.9)', 'rgba(255,170,90,0)', 20), blending: THREE.AdditiveBlending, depthWrite: false, fog: false, transparent: true, opacity: 0.85 }))
  glow.scale.setScalar(260)
  group.add(sun, glow)

  const add = (id: string, name: string, at: THREE.Vector3, radius: number, tint: THREE.Color, seed: number, ringed: boolean) => {
    const g = new THREE.Group()
    g.position.copy(at)
    const mat = planetMaterial(tint, seed)
    const ball = new THREE.Mesh(new THREE.SphereGeometry(radius, 72, 48), mat)
    const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex(`rgba(${tint.r * 255 | 0},${tint.g * 255 | 0},${tint.b * 255 | 0},.5)`, 'rgba(0,0,0,0)', 112), blending: THREE.AdditiveBlending, depthWrite: false, fog: false, transparent: true, opacity: 0.32 }))
    halo.scale.setScalar(radius * 2.3)
    g.add(halo, ball)
    if (ringed) {
      const ring = new THREE.Mesh(new THREE.RingGeometry(radius * 1.35, radius * 1.9, 96), new THREE.MeshBasicMaterial({ color: tint.clone().lerp(new THREE.Color('#ffffff'), 0.4), transparent: true, opacity: 0.35, side: THREE.DoubleSide, fog: false, depthWrite: false }))
      ring.rotation.set(1.25, 0.2, 0.35)
      g.add(ring)
    }
    // The orbit around the sun, faint.
    const r = Math.hypot(at.x, at.z)
    const orbit = new THREE.LineLoop(
      new THREE.BufferGeometry().setFromPoints(Array.from({ length: 200 }, (_, i) => new THREE.Vector3(Math.cos((i / 200) * Math.PI * 2) * r, at.y, Math.sin((i / 200) * Math.PI * 2) * r))),
      new THREE.LineBasicMaterial({ color: 0x8f7cff, transparent: true, opacity: 0.12, fog: false }),
    )
    group.add(orbit)
    // Clicking the planet goes there.
    const hit = new THREE.Mesh(new THREE.SphereGeometry(radius * 1.15, 16, 12), new THREE.MeshBasicMaterial({ visible: false }))
    hit.userData.agent = planetPick(id === HOME ? null : id)
    g.add(hit)
    const tag = document.createElement('div')
    tag.className = 'office-planet'
    tag.textContent = name
    const label = new CSS2DObject(tag)
    label.position.set(0, radius * 1.25, 0)
    label.center.set(0.5, 1)
    g.add(label)
    group.add(g)
    list.push({ id, group: g, at, radius, mat, label, hit, spin: 0.004 + seed * 0.0005 })
  }

  // The home planet: the violet one of the illustration, placed so the sun lights it from behind.
  add(HOME, homeName, SUN_DIR.clone().multiplyScalar(-300), 56, new THREE.Color('#6f58d8'), 0, false)
  // Moon of the home planet, as before.
  const moonOrbit = new THREE.Group()
  moonOrbit.rotation.set(1.2, 0.25, 0.3)
  const moon = new THREE.Mesh(new THREE.SphereGeometry(1.4, 16, 12), new THREE.MeshBasicMaterial({ color: C.mint, toneMapped: false, fog: false }))
  moonOrbit.add(moon)
  list[0]!.group.add(moonOrbit)
  // Projects on wider and wider orbits, spread round the sun by the golden angle.
  bodies.forEach((b, i) => {
    const r = rng(b.id)
    const dist = 420 + i * 150
    const a = 0.9 + i * 2.39996
    const radius = 26 + r() * 20
    add(b.id, b.name, new THREE.Vector3(Math.cos(a) * dist, (r() - 0.5) * 60, Math.sin(a) * dist), radius, new THREE.Color(PALETTE[i % PALETTE.length]!), 1 + i, r() < 0.4)
  })

  let focus = HOME
  let from: THREE.Vector3 | null = null
  let t0 = 0
  const offsetFor = (id: string) => {
    const b = list.find((x) => x.id === id) ?? list[0]!
    return ANCHOR.clone().sub(b.at)
  }
  group.position.copy(offsetFor(HOME))

  return {
    group,
    /** Planets you can click: not the one you are at. */
    hits: () => list.filter((b) => b.id !== focus).map((b) => b.hit),
    /** Goes to a project's planet (null: the home planet). True when the system had to move. */
    travel(id: string | null, instant: boolean) {
      const next = id && list.some((b) => b.id === id) ? id : HOME
      if (next === focus) return false
      focus = next
      if (instant) {
        group.position.copy(offsetFor(focus))
        from = null
      } else {
        from = group.position.clone()
        t0 = performance.now()
      }
      return true
    },
    /** Where the sun is in the scene, and how big the system is (for the overview). */
    extent() {
      sunAt.copy(group.position)
      const far = Math.max(...list.map((b) => b.at.length() + b.radius))
      return { center: sunAt.clone(), radius: far }
    },
    tick(t: number, moving: boolean) {
      if (from) {
        const p = Math.min(1, (performance.now() - t0) / TRAVEL_MS)
        group.position.lerpVectors(from, offsetFor(focus), ease(p))
        if (p >= 1) from = null
      }
      // The planet you are at has no name tag over it: you are there.
      for (const b of list) {
        b.label.visible = b.id !== focus
        if (moving) b.group.rotation.y = t * b.spin
        // Light comes from the sun.
        ;(b.mat.uniforms.light!.value as THREE.Vector3).copy(b.at).negate().normalize()
      }
      if (moving) moon.position.set(Math.cos(t * 0.05 + 3.6) * 81, 0, Math.sin(t * 0.05 + 3.6) * 81)
      return !!from
    },
  }
}
