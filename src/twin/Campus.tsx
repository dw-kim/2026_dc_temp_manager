/** 부지: 잘라낸 지면, 도로와 주차장, 비상발전기와 변전 설비, 조경 */
import { useLayoutEffect, useMemo, useRef } from 'react'
import * as THREE from 'three'
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { hash } from '../model/equipment'
import { Batch, Batched, once } from './batch'
import { materials } from './materials'
import { noiseTexture } from './textures'

const LAND = { x0: -72, x1: 72, z0: -46, z1: 58 }
type Rect = [x0: number, z0: number, x1: number, z1: number]

const ROADS: Rect[] = [
  [-72, 44, 72, 53], // 앞 도로
  [-37, -35, -30.5, 44],
  [30.5, -35, 37, 44],
  [-30.5, -35, 30.5, -28.5],
  [-30.5, 28, 30.5, 34.5],
]
const PARKING: Rect = [37, 4, 66, 38]
const YARDS: Rect[] = [[-68, -38, -40, 4], [40, -40, 68, -4]]
const APRON: Rect = [-30.5, -28.5, 30.5, 28]
const SITE_IN: Rect = [-70, -42, 70, 41]

const slots: { x: number; z: number; r: number }[] = []
for (const [z, r] of [[7.5, 0], [17.5, Math.PI], [23, 0], [34.5, Math.PI]] as const) for (let i = 0; i < 10; i++) slots.push({ x: 39.4 + i * 2.7, z, r })
const CARS = [
  ...slots.filter((_, i) => hash(i * 7 + 3) > 0.35),
  { x: -20, z: 46.6, r: Math.PI / 2 }, { x: 26, z: 50.6, r: -Math.PI / 2 }, { x: 55, z: 46.6, r: Math.PI / 2 }, { x: 33, z: 20, r: 0 },
]

const ground = once(() => {
  const b = new Batch()
  const { x0, x1, z0, z1 } = LAND
  b.span('soil', x0, -5, z0, x1, -0.55, z1)
  b.span('grass', x0, -0.55, z0, x1, 0, z1)
  // 겹치는 면이 깜박이지 않도록 조금씩 높이를 다르게 둔다
  b.span('paving', APRON[0], 0, APRON[1], APRON[2], 0.1, APRON[3])
  for (const r of ROADS) b.span('asphalt', r[0], 0, r[1], r[2], 0.05, r[3])
  for (const x of [-33.75, 33.75]) b.span('asphalt', x - 3.25, 0, 43.9, x + 3.25, 0.051, 44.1)
  b.span('asphalt', PARKING[0], 0, PARKING[1], PARKING[2], 0.045, PARKING[3])
  for (const y of YARDS) b.span('gravel', y[0], 0, y[1], y[2], 0.06, y[3])
  // 차선
  for (let x = x0 + 2; x < x1 - 3; x += 6) b.span('marking', x, 0.05, 48.4, x + 3, 0.06, 48.6)
  for (const z of [44.4, 52.6]) b.span('marking', x0, 0.05, z - 0.07, x1, 0.06, z + 0.07)
  for (const x of [-33.75, 33.75]) for (let z = -30; z < 26; z += 5) b.span('marking', x - 0.07, 0.05, z, x + 0.07, 0.06, z + 2.4)
  for (let i = 0; i < 10; i++) b.span('marking', -33.75 - 2.8 + i * 0.6, 0.05, 35.6, -33.75 - 2.5 + i * 0.6, 0.062, 38.2)
  for (const z of [4.8, 14.8, 20.3, 31.8])
    for (let i = 0; i <= 10; i++) {
      const x = 38.05 + i * 2.7
      b.span('marking', x - 0.06, 0.045, z, x + 0.06, 0.055, z + 5.4)
    }
  // 경계석
  for (const [ax, az, bx, bz] of [[-30.5, -28.5, 30.5, -28.3], [-30.5, 27.8, 30.5, 28], [-30.7, -28.5, -30.4, 28], [30.4, -28.5, 30.7, 28]]) b.span('concrete', ax, 0, az, bx, 0.18, bz)
  for (const [ax, bx] of [[-72, -37], [-30.5, 30.5], [37, 72]]) b.span('concrete', ax, 0, 43.8, bx, 0.16, 44)
  b.span('paving', -3, 0.1, 28, 3, 0.12, 44)
  // 건물 앞 화단
  for (const [a, c] of [[-23, -8], [8, 10.2], [21, 24]]) {
    b.span('concrete', a, 0.1, 21.6, c, 0.5, 24.4)
    b.span('grass', a + 0.2, 0.5, 21.8, c - 0.2, 0.53, 24.2)
  }
  return b.build()
})

const facilities = once(() => {
  const b = new Batch()
  // 비상발전기 6대
  for (let i = 0; i < 6; i++) {
    const z = -34.5 + i * 5.6
    b.span('concrete', -61, 0, z - 2, -45, 0.35, z + 2)
    b.span('facade', -60, 0.6, z - 1.5, -47, 3.8, z + 1.5)
    b.span('darkSteel', -60.1, 0.35, z - 1.55, -46.9, 0.62, z + 1.55)
    b.span('louver', -60.08, 1, z - 1.2, -59.9, 3.4, z + 1.2)
    b.span('louver', -47.1, 1, z - 1.2, -46.92, 3.4, z + 1.2)
    for (let k = 0; k < 4; k++) {
      b.span('gray', -58.4 + k * 2.8, 0.9, z + 1.5, -56.4 + k * 2.8, 3.4, z + 1.54)
      b.box('darkSteel', -56.7 + k * 2.8, 2.1, z + 1.58, 0.06, 0.4, 0.06)
    }
    b.cyl('gray', [-56.5, 4.35, z], [-52, 4.35, z], 0.5, 22)
    b.pipe('steel', [[-52, 4.35, z], [-51, 4.35, z], [-51, 6.6, z]], 0.2)
    for (const x of [-55.5, -53]) b.box('darkSteel', x, 3.95, z, 0.2, 0.4, 0.8)
    b.pipe('fuel', [[-47, 0.75, z + 0.9], [-43.4, 0.75, z + 0.9]], 0.07, false)
  }
  b.pipe('fuel', [[-43.4, 0.75, -34], [-43.4, 0.75, 9], [-50, 0.75, 9]], 0.1)
  // 연료탱크
  for (const z of [9, 14]) {
    b.span('concrete', -64, 0, z - 2, -49.5, 0.4, z + 2)
    b.cyl('white', [-62.4, 2.1, z], [-51.2, 2.1, z], 1.45, 34)
    for (const x of [-62.4, -51.2]) b.add('white', new THREE.SphereGeometry(1.45, 28, 18).scale(0.35, 1, 1).translate(x, 2.1, z))
    for (const x of [-60, -53.6]) b.box('concrete', x, 0.75, z, 0.6, 0.9, 2.4)
    for (const x of [-61, -57, -53]) b.cyl('steel', [x, 2.1, z], [x + 0.08, 2.1, z], 1.47, 34)
    b.box('steel', -57, 3.65, z, 6, 0.08, 0.9)
  }
  // 변전 설비
  for (let i = 0; i < 3; i++) {
    const x = 45.5 + i * 8.4
    b.span('concrete', x - 2.6, 0, -35.5, x + 2.6, 0.4, -29.5)
    b.box('gray', x, 2, -32.5, 3, 3, 2.6)
    for (const e of [-1, 1]) for (let k = 0; k < 9; k++) b.box('gray', x - 1.3 + k * 0.32, 1.9, -32.5 + e * 1.75, 0.06, 2.2, 0.8)
    b.cyl('gray', [x - 1.3, 4.3, -31.6], [x + 1.3, 4.3, -31.6], 0.4, 20)
    for (const e of [-0.9, 0, 0.9]) {
      for (let k = 0; k < 6; k++) b.cyl('copper', [x + e, 3.55 + k * 0.2, -33], [x + e, 3.63 + k * 0.2, -33], 0.17, 14)
      b.cyl('steel', [x + e, 3.5, -33], [x + e, 4.95, -33], 0.05, 8)
      b.pipe('steel', [[x + e, 4.95, -33], [x + e, 6.8, -38]], 0.025, false)
    }
  }
  for (const x of [42, 54, 66]) {
    for (const dz of [-0.35, 0.35]) b.cyl('steel', [x, 0, -38 + dz], [x, 7, -38 + dz * 0.4], 0.09, 8)
    for (let k = 1; k < 7; k++) b.box('steel', x, k, -38, 0.06, 0.06, 0.75 - k * 0.06)
  }
  b.box('steel', 54, 6.9, -38, 24.4, 0.25, 0.35)
  for (let i = 0; i < 7; i++) {
    b.box('white', 43.5 + i * 3.5, 1.45, -24, 3.3, 2.6, 2.8)
    b.box('louver', 43.5 + i * 3.5, 0.9, -22.57, 2.4, 0.8, 0.06)
    b.box('darkSteel', 43.5 + i * 3.5, 2.8, -24, 3.5, 0.14, 3)
  }
  // 보충수 탱크
  for (const x of [47, 60]) {
    b.cyl('concrete', [x, 0, -13], [x, 0.4, -13], 5.1, 48)
    b.cyl('white', [x, 0.4, -13], [x, 7, -13], 4.6, 56)
    b.cyl('white', [x, 7, -13], [x, 7.9, -13], 4.6, 56, 0.5)
    for (const y of [2.2, 4.4, 6.8]) b.cyl('steel', [x, y, -13], [x, y + 0.08, -13], 4.64, 56)
    b.cyl('supply', [x, 5.4, -13], [x, 5.8, -13], 4.63, 56)
    for (let k = 0; k < 14; k++) b.box('steel', x, 0.7 + k * 0.5, -8.3, 0.5, 0.04, 0.04)
    for (const e of [-0.25, 0.25]) b.box('steel', x + e, 3.8, -8.3, 0.05, 7.4, 0.05)
  }
  b.pipe('supply', [[47, 0.9, -8.5], [47, 0.9, -6], [60, 0.9, -6], [60, 0.9, -8.5]], 0.2)
  // 경비실, 정문, 담장
  b.span('concrete', -27.5, 0, 36.6, -21.5, 0.3, 41)
  b.span('facade', -27, 0.3, 37, -22, 1.2, 40.6)
  b.span('glass', -26.95, 1.2, 37.05, -22.05, 2.5, 40.55)
  b.span('darkSteel', -27.8, 2.5, 36.2, -21.2, 2.85, 41.4)
  for (const x of [-37.5, -30]) b.box('fuel', x, 0.6, 39.6, 0.4, 1.2, 0.4)
  b.box('white', -34, 1.1, 39.6, 6.8, 0.1, 0.08)
  for (let i = 0; i < 4; i++) b.box('fire', -36.6 + i * 1.7, 1.1, 39.6, 0.7, 0.104, 0.084)
  const [fx0, fz0, fx1, fz1] = SITE_IN
  const fence = (ax: number, az: number, bx: number, bz: number) => {
    const n = Math.round(Math.hypot(bx - ax, bz - az) / 3)
    for (let i = 0; i <= n; i++) b.box('darkSteel', ax + ((bx - ax) * i) / n, 1.1, az + ((bz - az) * i) / n, 0.08, 2.2, 0.08)
    for (const y of [0.3, 0.7, 1.1, 1.5, 1.9]) b.span('darkSteel', ax - 0.015, y, az - 0.015, bx + 0.015, y + 0.035, bz + 0.015)
  }
  fence(fx0, fz0, fx1, fz0)
  fence(fx0, fz0, fx0, fz1)
  fence(fx1, fz0, fx1, fz1)
  fence(fx0, fz1, -38, fz1)
  fence(-29.5, fz1, 29.5, fz1)
  fence(38, fz1, fx1, fz1)
  // 가로등
  for (const [x, z, d] of [[-60, 43, 1], [-42, 43, 1], [-12, 43, 1], [12, 43, 1], [46, 43, 1], [64, 43, 1], [-29.3, -20, -1], [-29.3, 10, -1], [29.3, -20, 1], [29.3, 10, 1], [51.5, 19, 1]]) {
    const horizontal = z === 43
    b.cyl('gray', [x, 0, z], [x, 6.5, z], 0.09, 10, 0.06)
    const e: [number, number, number] = horizontal ? [x, 6.7, z + 1.6] : [x + d * 1.6, 6.7, z]
    b.cyl('gray', [x, 6.5, z], e, 0.05, 8)
    b.box('darkSteel', e[0], 6.68, e[2], horizontal ? 0.3 : 0.7, 0.08, horizontal ? 0.7 : 0.3)
  }
  return b.build()
})

// ── 나무 ─────────────────────────────────────────────────────
const inRect = (x: number, z: number, r: Rect, m: number) => x > r[0] - m && x < r[2] + m && z > r[1] - m && z < r[3] + m
const TREES = (() => {
  const out: { x: number; z: number; s: number; k: number }[] = []
  for (let i = 0; i < 900 && out.length < 170; i++) {
    const x = LAND.x0 + 3 + hash(i * 3.1) * (LAND.x1 - LAND.x0 - 6)
    const z = LAND.z0 + 2.5 + hash(i * 5.7 + 40) * (LAND.z1 - LAND.z0 - 5)
    if ([...ROADS, PARKING, ...YARDS, APRON, [-29, 35, -20, 43] as Rect, [-66, 5, -42, 18] as Rect, [-4, 28, 4, 44] as Rect].some((r) => inRect(x, z, r, 2.2))) continue
    if (out.some((t) => Math.hypot(t.x - x, t.z - z) < 3)) continue
    out.push({ x, z, s: 0.75 + hash(i + 11) * 0.7, k: hash(i + 77) })
  }
  for (let i = 0; i < 6; i++) out.push({ x: -21.8 + i * 2.5, z: 23, s: 0.5, k: hash(i + 500) })
  return out
})()

const foliage = once(() => {
  const parts = Array.from({ length: 7 }, (_, i) => {
    const r = 0.95 + hash(i + 5) * 0.55
    const g = new THREE.IcosahedronGeometry(r, 3)
    const p = g.attributes.position
    const n = g.attributes.normal
    const v = new THREE.Vector3()
    for (let k = 0; k < p.count; k++) {
      v.fromBufferAttribute(p, k)
      // 같은 위치의 꼭짓점이 갈라지지 않도록 좌표로 흔든다
      const q = 1 + 0.13 * Math.sin(v.x * 7.3 + i) * Math.sin(v.y * 8.1) + 0.09 * Math.sin(v.z * 13.7 + v.x * 11)
      n.setXYZ(k, v.x / r, v.y / r, v.z / r)
      p.setXYZ(k, v.x * q, v.y * q * 0.9, v.z * q)
    }
    const a = (i * Math.PI * 2) / 6
    return g.translate(i === 6 ? 0 : Math.cos(a) * 0.95, i === 6 ? 4.9 : 3.1 + (i % 3) * 0.6, i === 6 ? 0 : Math.sin(a) * 0.95)
  })
  return mergeGeometries(parts)!
})
const trunk = once(() => new THREE.CylinderGeometry(0.1, 0.19, 3, 8).translate(0, 1.5, 0))

function Trees() {
  const leaves = useRef<THREE.InstancedMesh>(null)
  const trunks = useRef<THREE.InstancedMesh>(null)
  const leaf = useMemo(() => {
    const t = noiseTexture('#e2e2e2', 0.6)
    t.repeat.set(3, 2)
    return t
  }, [])
  useLayoutEffect(() => {
    const o = new THREE.Object3D()
    const c = new THREE.Color()
    TREES.forEach((t, i) => {
      o.position.set(t.x, 0, t.z)
      o.rotation.y = t.k * 6.3
      o.scale.set(t.s, t.s * (0.9 + t.k * 0.35), t.s)
      o.updateMatrix()
      leaves.current!.setMatrixAt(i, o.matrix)
      trunks.current!.setMatrixAt(i, o.matrix)
      leaves.current!.setColorAt(i, c.setHSL(0.24 + t.k * 0.07, 0.34 + 0.12 * t.k, 0.25 + 0.1 * hash(i + 31)))
    })
    for (const m of [leaves, trunks]) m.current!.instanceMatrix.needsUpdate = true
    leaves.current!.instanceColor!.needsUpdate = true
  }, [])
  return (
    <>
      <instancedMesh ref={leaves} args={[foliage(), undefined, TREES.length]} frustumCulled={false} dispose={null} castShadow receiveShadow raycast={() => null}>
        <meshStandardMaterial roughness={0.95} map={leaf} />
      </instancedMesh>
      <instancedMesh ref={trunks} args={[trunk(), undefined, TREES.length]} frustumCulled={false} dispose={null} castShadow raycast={() => null}>
        <meshStandardMaterial color="#5d4a38" roughness={1} />
      </instancedMesh>
    </>
  )
}

// ── 자동차 ────────────────────────────────────────────────────
const carBody = once(() => mergeGeometries([
  new RoundedBoxGeometry(1.82, 0.62, 4.5, 3, 0.2).translate(0, 0.62, 0),
  new RoundedBoxGeometry(1.5, 0.1, 1.9, 2, 0.05).translate(0, 1.44, -0.25),
])!)
const carCabin = once(() => {
  const g = new RoundedBoxGeometry(1.66, 0.62, 2.7, 3, 0.12)
  const p = g.attributes.position
  for (let i = 0; i < p.count; i++) if (p.getY(i) > 0) p.setXYZ(i, p.getX(i) * 0.86, p.getY(i), p.getZ(i) * 0.7)
  g.computeVertexNormals()
  return g.translate(0, 1.12, -0.25)
})
const carWheels = once(() => mergeGeometries([-0.8, 0.8].flatMap((x) => [-1.4, 1.4].map((z) => new THREE.CylinderGeometry(0.33, 0.33, 0.24, 18).rotateZ(Math.PI / 2).translate(x, 0.33, z))))!)
const PAINT = ['#e9eaeb', '#e9eaeb', '#2a2d31', '#8d9398', '#2f4a6b', '#7c2a26', '#c9ccce']

function Cars() {
  const refs = [useRef<THREE.InstancedMesh>(null), useRef<THREE.InstancedMesh>(null), useRef<THREE.InstancedMesh>(null)]
  const paint = useMemo(() => new THREE.MeshStandardMaterial({ roughness: 0.25, metalness: 0.35 }), [])
  useLayoutEffect(() => {
    const o = new THREE.Object3D()
    CARS.forEach((c, i) => {
      o.position.set(c.x, 0.05, c.z)
      o.rotation.y = c.r
      o.updateMatrix()
      for (const r of refs) r.current!.setMatrixAt(i, o.matrix)
      refs[0].current!.setColorAt(i, new THREE.Color(PAINT[Math.floor(hash(i * 13 + 1) * PAINT.length)]))
    })
    for (const r of refs) r.current!.instanceMatrix.needsUpdate = true
    refs[0].current!.instanceColor!.needsUpdate = true
  }, [])
  const m = materials()
  return [
    [carBody(), paint],
    [carCabin(), m.glass],
    [carWheels(), m.cableDark],
  ].map(([g, mat], i) => (
    <instancedMesh key={i} ref={refs[i]} args={[g as THREE.BufferGeometry, mat as THREE.Material, CARS.length]} frustumCulled={false} dispose={null} castShadow receiveShadow raycast={() => null} />
  ))
}

export function Campus() {
  return (
    <>
      <Batched built={ground()} cast={false} />
      <Batched built={facilities()} />
      <Trees />
      <Cars />
    </>
  )
}
