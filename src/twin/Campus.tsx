/** 부지: 잘라낸 지면, 도로와 주차장, 154kV 변전소와 배전 설비, 조경 */
import { Color3, Matrix, Quaternion, Vector3, type Mesh, type Scene } from './babylon'
import { hash } from '../model/equipment'
import { Batch, Batched, castShadow, once } from './batch'
import { useNodes } from './engine'
import { cylinder, Geo, icosphere, roundedBox } from './geo'
import { materials, std } from './materials'
import { drawSubstation } from './substation'
import { noiseTexture, perScene } from './textures'
import { BUILDING, ZONE } from './world'

const FRONT = [ZONE.x0, ZONE.x1]
/** 건물 앞뒤 시설이 건물 깊이에 맞춰 물러나는 거리 */
const F = BUILDING.z1 - ZONE.z1
const LAND = { x0: -134, x1: 134, z0: -46 - F, z1: 58 + F }
/** 건물 둘레 포장의 반폭과, 그 바깥을 도는 길의 중심 */
const AX = 62.5
const RX = AX + 3.25
type Rect = [x0: number, z0: number, x1: number, z1: number]

const ROADS: Rect[] = [
  [LAND.x0, 44 + F, LAND.x1, 53 + F], // 앞 도로
  [-RX - 3.25, -35 - F, -AX, 44 + F],
  [AX, -35 - F, RX + 3.25, 44 + F],
  [-AX, -35 - F, AX, -28.5 - F],
  [-AX, 28 + F, AX, 34.5 + F],
]
const PARKING: Rect = [RX + 3.25, 25, 130, 40.5]
const YARDS: Rect[] = [[-117, -42.5, -71.5, 40.8], [72, -41, 130, 24.5]]
const APRON: Rect = [-AX, -28.5 - F, AX, 28 + F]
const SITE_IN: Rect = [-132, -44 - F, 132, 41.5 + F]
const WALKS = FRONT.map((w): Rect => [w - 3, 28 + F, w + 3, 44 + F])
/** 같은 설비를 되풀이하는 간격 */
const SUBSTATIONS = [33, 62].flatMap((dx) => [0, 19.5].map((dz) => [dx, dz]))
const WATER = [33, 62].flatMap((dx) => [17, 29.5].map((dz) => [dx, dz]))
const PARK_ROWS = [25, 34.8]

const slots: { x: number; z: number; r: number }[] = []
for (const [k, z] of PARK_ROWS.entries()) for (let i = 0; i < 20; i++) slots.push({ x: 75 + i * 2.7, z: z + 2.7, r: k * Math.PI })
const CARS = [
  ...slots.filter((_, i) => hash(i * 7 + 3) > 0.35),
  { x: -20, z: 46.6 + F, r: Math.PI / 2 }, { x: 26, z: 50.6 + F, r: -Math.PI / 2 }, { x: 55, z: 46.6 + F, r: Math.PI / 2 }, { x: RX - 0.8, z: 20, r: 0 }, { x: -84, z: 50.6 + F, r: -Math.PI / 2 }, { x: 98, z: 46.6 + F, r: Math.PI / 2 },
]

const ground = once(() => {
  const b = new Batch()
  const { x0, x1, z0, z1 } = LAND
  b.span('soil', x0, -5, z0, x1, -0.55, z1)
  b.span('grass', x0, -0.55, z0, x1, 0, z1)
  // 겹치는 면이 깜박이지 않도록 조금씩 높이를 다르게 둔다
  b.span('paving', APRON[0], 0, APRON[1], APRON[2], 0.1, APRON[3])
  for (const r of ROADS) b.span('asphalt', r[0], 0, r[1], r[2], 0.05, r[3])
  for (const x of [-RX, RX]) b.span('asphalt', x - 3.25, 0, 43.9 + F, x + 3.25, 0.051, 44.1 + F)
  b.span('asphalt', PARKING[0], 0, PARKING[1], PARKING[2], 0.045, PARKING[3])
  for (const y of YARDS) b.span('gravel', y[0], 0, y[1], y[2], 0.06, y[3])
  // 차선
  for (let x = x0 + 2; x < x1 - 3; x += 6) b.span('marking', x, 0.05, 48.4 + F, x + 3, 0.06, 48.6 + F)
  for (const z of [44.4 + F, 52.6 + F]) b.span('marking', x0, 0.05, z - 0.07, x1, 0.06, z + 0.07)
  for (const x of [-RX, RX]) for (let z = -30 - F; z < 26 + F; z += 5) b.span('marking', x - 0.07, 0.05, z, x + 0.07, 0.06, z + 2.4)
  for (let i = 0; i < 10; i++) b.span('marking', -RX - 2.8 + i * 0.6, 0.05, 35.6 + F, -RX - 2.5 + i * 0.6, 0.062, 38.2 + F)
  for (const z of PARK_ROWS)
    for (let i = 0; i <= 20; i++) {
      const x = 73.65 + i * 2.7
      b.span('marking', x - 0.06, 0.045, z, x + 0.06, 0.055, z + 5.4)
    }
  // 경계석
  for (const [ax, az, bx, bz] of [[-AX, -28.5 - F, AX, -28.3 - F], [-AX, 27.8 + F, AX, 28 + F], [-AX - 0.2, -28.5 - F, -AX + 0.1, 28 + F], [AX - 0.1, -28.5 - F, AX + 0.2, 28 + F]]) b.span('concrete', ax, 0, az, bx, 0.18, bz)
  for (const [ax, bx] of [[x0, -RX - 3.25], [-AX, AX], [RX + 3.25, x1]]) b.span('concrete', ax, 0, 43.8 + F, bx, 0.16, 44 + F)
  for (const r of WALKS) b.span('paving', r[0], 0.1, r[1], r[2], 0.12, r[3])
  // 건물 앞 화단
  for (const w of FRONT) for (const [a, c] of [[w - 23, w - 8], [w + 8, w + 10.2], [w + 21, w + 24]]) {
    b.span('concrete', a, 0.1, 21.6 + F, c, 0.5, 24.4 + F)
    b.span('grass', a + 0.2, 0.5, 21.8 + F, c - 0.2, 0.53, 24.2 + F)
  }
  return b.build()
})

const facilities = once(() => {
  const b = new Batch()
  b.at(-94)
  drawSubstation(b)
  // 22.9kV 배전 설비
  for (const [dx, dz] of SUBSTATIONS) {
  b.at(dx, dz)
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
  }
  // 보충수 탱크
  for (const [dx, dz] of WATER) {
  b.at(dx, dz)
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
  }
  // 경비실, 정문, 담장
  b.at(33.75 - RX, F)
  b.span('concrete', -27.5, 0, 36.6, -21.5, 0.3, 41)
  b.span('facade', -27, 0.3, 37, -22, 1.2, 40.6)
  b.span('glass', -26.95, 1.2, 37.05, -22.05, 2.5, 40.55)
  b.span('darkSteel', -27.8, 2.5, 36.2, -21.2, 2.85, 41.4)
  for (const x of [-37.5, -30]) b.box('fuel', x, 0.6, 39.6, 0.4, 1.2, 0.4)
  b.box('white', -34, 1.1, 39.6, 6.8, 0.1, 0.08)
  for (let i = 0; i < 4; i++) b.box('fire', -36.6 + i * 1.7, 1.1, 39.6, 0.7, 0.104, 0.084)
  b.at(0)
  const [fx0, fz0, fx1, fz1] = SITE_IN
  const fence = (ax: number, az: number, bx: number, bz: number) => {
    const n = Math.round(Math.hypot(bx - ax, bz - az) / 3)
    for (let i = 0; i <= n; i++) b.box('darkSteel', ax + ((bx - ax) * i) / n, 1.1, az + ((bz - az) * i) / n, 0.08, 2.2, 0.08)
    for (const y of [0.3, 0.7, 1.1, 1.5, 1.9]) b.span('darkSteel', ax - 0.015, y, az - 0.015, bx + 0.015, y + 0.035, bz + 0.015)
  }
  fence(fx0, fz0, fx1, fz0)
  fence(fx0, fz0, fx0, fz1)
  fence(fx1, fz0, fx1, fz1)
  fence(fx0, fz1, -RX - 4.25, fz1)
  fence(-RX + 4.25, fz1, RX - 4.25, fz1)
  fence(RX + 4.25, fz1, fx1, fz1)
  // 가로등
  for (const [x, z, d] of [...[-117, -95, -75, -42, -14, 14, 42, 75, 95, 117].map((x) => [x, 43 + F, 1]), ...[-35, 0, 30].flatMap((z) => [[1.2 - AX, z, -1], [AX - 1.2, z, 1]])]) {
    const horizontal = z === 43 + F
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
  for (let i = 0; i < 2000 && out.length < 320; i++) {
    const x = LAND.x0 + 3 + hash(i * 3.1) * (LAND.x1 - LAND.x0 - 6)
    const z = LAND.z0 + 2.5 + hash(i * 5.7 + 40) * (LAND.z1 - LAND.z0 - 5)
    if ([...ROADS, PARKING, ...YARDS, APRON, [4 - RX, 35 + F, 14 - RX, 43 + F] as Rect, ...WALKS, [-102, LAND.z0, -86, -42] as Rect].some((r) => inRect(x, z, r, 2.2))) continue
    if (out.some((t) => Math.hypot(t.x - x, t.z - z) < 3)) continue
    out.push({ x, z, s: 0.75 + hash(i + 11) * 0.7, k: hash(i + 77) })
  }
  for (const w of FRONT) for (let i = 0; i < 6; i++) out.push({ x: w - 21.8 + i * 2.5, z: 23 + F, s: 0.5, k: hash(i + 500) })
  return out
})()

const foliage = once(() => {
  const parts = Array.from({ length: 7 }, (_, i) => {
    const r = 0.95 + hash(i + 5) * 0.55
    const g = icosphere(r, 3)
    for (let k = 0; k < g.count; k++) {
      const [x, y, z] = [g.pos[k * 3], g.pos[k * 3 + 1], g.pos[k * 3 + 2]]
      // 같은 위치의 꼭짓점이 갈라지지 않도록 좌표로 흔든다
      const q = 1 + 0.13 * Math.sin(x * 7.3 + i) * Math.sin(y * 8.1) + 0.09 * Math.sin(z * 13.7 + x * 11)
      g.nrm.splice(k * 3, 3, x / r, y / r, z / r)
      g.pos.splice(k * 3, 3, x * q, y * q * 0.9, z * q)
    }
    const a = (i * Math.PI * 2) / 6
    return g.translate(i === 6 ? 0 : Math.cos(a) * 0.95, i === 6 ? 4.9 : 3.1 + (i % 3) * 0.6, i === 6 ? 0 : Math.sin(a) * 0.95)
  })
  return Geo.merge(parts)
})
const trunk = once(() => cylinder(0.1, 0.19, 3, 8).translate(0, 1.5, 0))

/** 형상 하나를 여러 자리에 놓는다. colors를 주면 인스턴스마다 색을 곱한다. */
function scatter(scene: Scene, geo: Geo, mats: Matrix[], colors?: number[]) {
  const m = geo.mesh('scatter', scene)
  const buf = new Float32Array(mats.length * 16)
  mats.forEach((x, i) => x.copyToArray(buf, i * 16))
  m.thinInstanceSetBuffer('matrix', buf, 16, true)
  if (colors) m.thinInstanceSetBuffer('color', new Float32Array(colors), 4, true)
  m.isPickable = false
  m.receiveShadows = true
  castShadow(m)
  m.freezeWorldMatrix()
  return m
}

const treeMats = perScene((scene) => {
  const leaf = noiseTexture(scene, '#e2e2e2', 0.6)
  leaf.uScale = 3
  leaf.vScale = 2
  return { leaf: std(scene, 'leaf', '#ffffff', 0.95, 0, { map: leaf }), trunk: std(scene, 'trunk', '#5d4a38', 1) }
})

function Trees() {
  useNodes((scene) => {
    const k = treeMats(scene)
    const mats = TREES.map((t) => Matrix.Compose(new Vector3(t.s, t.s * (0.9 + t.k * 0.35), t.s), Quaternion.RotationYawPitchRoll(t.k * 6.3, 0, 0), new Vector3(t.x, 0, t.z)))
    const colors = TREES.flatMap((t, i) => {
      const c = new Color3()
      hsl(0.24 + t.k * 0.07, 0.34 + 0.12 * t.k, 0.25 + 0.1 * hash(i + 31), c)
      return [c.r, c.g, c.b, 1]
    })
    const leaves = scatter(scene, foliage(), mats, colors)
    leaves.material = k.leaf
    const trunks = scatter(scene, trunk(), mats)
    trunks.material = k.trunk
    return [leaves, trunks]
  }, [])
  return null
}

/** three.js의 setHSL과 같은 변환. 결과는 선형 색 */
function hsl(h: number, s: number, l: number, out: Color3) {
  const f = (n: number) => {
    const k = (n + h * 12) % 12
    const a = s * Math.min(l, 1 - l)
    return l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))
  }
  out.set(f(0), f(8), f(4))
  return out.toLinearSpaceToRef(out)
}

// ── 자동차 ────────────────────────────────────────────────────
const carBody = once(() => Geo.merge([
  roundedBox(1.82, 0.62, 4.5, 0.2).translate(0, 0.62, 0),
  roundedBox(1.5, 0.1, 1.9, 0.05).translate(0, 1.44, -0.25),
]))
const carCabin = once(() => {
  const g = roundedBox(1.66, 0.62, 2.7, 0.12)
  for (let i = 0; i < g.count; i++) if (g.pos[i * 3 + 1] > 0) {
    g.pos[i * 3] *= 0.86
    g.pos[i * 3 + 2] *= 0.7
  }
  return g.normals().translate(0, 1.12, -0.25)
})
const carWheels = once(() => Geo.merge([-0.8, 0.8].flatMap((x) => [-1.4, 1.4].map((z) => cylinder(0.33, 0.33, 0.24, 18).rotateZ(Math.PI / 2).translate(x, 0.33, z)))))
const PAINT = ['#e9eaeb', '#e9eaeb', '#2a2d31', '#8d9398', '#2f4a6b', '#7c2a26', '#c9ccce']
const paintMat = perScene((scene) => std(scene, 'paint', '#ffffff', 0.25, 0.35))

function Cars() {
  useNodes((scene) => {
    const m = materials(scene)
    const mats = CARS.map((c) => Matrix.Compose(Vector3.One(), Quaternion.RotationYawPitchRoll(c.r, 0, 0), new Vector3(c.x, 0.05, c.z)))
    const colors = CARS.flatMap((_, i) => {
      const c = Color3.FromHexString(PAINT[Math.floor(hash(i * 13 + 1) * PAINT.length)]).toLinearSpace()
      return [c.r, c.g, c.b, 1]
    })
    const parts: [Geo, Mesh['material'], number[]?][] = [[carBody(), paintMat(scene), colors], [carCabin(), m.glass], [carWheels(), m.cableDark]]
    return parts.map(([g, mat, col]) => {
      const x = scatter(scene, g, mats, col)
      x.material = mat
      return x
    })
  }, [])
  return null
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
