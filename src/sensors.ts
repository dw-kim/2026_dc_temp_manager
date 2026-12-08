/** 사용자가 3D 공간에 놓는 가상 온습도계. 좌표는 홀 안쪽 기준(m)이다. */
import { create } from 'zustand'
import type { Snapshot } from './data/source'
import { DX, DY, DZ, HALLS, NX, NY, NZ, ROOM, idx } from './model/layout'
import { relativeHumidity, solid } from './sim/engine'

type V3 = [number, number, number]

/** 설치 위치. stand: 바닥에 세움, side: 랙·CRAC 옆면에 붙임, top: 랙·CRAC 위 */
export interface Spot {
  hall: number
  mount: 'stand' | 'side' | 'top'
  at: V3
  /** 옆면에 붙였을 때 바깥쪽 방향 */
  normal: V3
}
export interface Sensor extends Spot {
  id: number
  name: string
}

/** 바닥에 세울 때의 기본 높이 */
const STAND_Y = 1.5
/** 조절할 수 있는 높이 범위 */
export const HEIGHTS = { stand: [0.3, 3], side: [0.1, 2] } as const

const cellAt = (x: number, y: number, z: number) => idx(Math.floor(x / DX), Math.floor(y / DY), Math.floor(z / DZ))
const inRoom = (x: number, y: number, z: number) => x >= 0 && x < ROOM.w && y >= 0 && y < ROOM.h && z >= 0 && z < ROOM.d

/** 광선이 홀 안에서 처음 닿는 바닥이나 설비 표면을 설치 위치로 바꾼다. 놓을 수 없는 곳이면 null */
export function findSpot(hall: number, o: V3, d: V3): (Spot & { dist: number }) | null {
  const size: V3 = [ROOM.w, ROOM.h, ROOM.d]
  let near = 0
  let far = Infinity
  for (let a = 0; a < 3; a++) {
    if (Math.abs(d[a]) < 1e-9) {
      if (o[a] < 0 || o[a] >= size[a]) return null
      continue
    }
    const t0 = -o[a] / d[a]
    const t1 = (size[a] - o[a]) / d[a]
    near = Math.max(near, Math.min(t0, t1))
    far = Math.min(far, Math.max(t0, t1))
  }
  if (near >= far) return null
  const p = (t: number): V3 => [o[0] + d[0] * t, o[1] + d[1] * t, o[2] + d[2] * t]
  let last: V3 | null = null
  for (let t = near + 1e-4; t < far; t += 0.01) {
    const q = p(t)
    if (!inRoom(...q)) continue
    if (solid[cellAt(...q)]) {
      // 벽 너머로 설비의 뒷면부터 닿은 경우
      if (!last) return null
      const [x, y, z] = last
      if (Math.floor(y / DY) !== Math.floor(q[1] / DY)) return { hall, mount: 'top', at: [x, y + 0.25, z], normal: [0, 1, 0], dist: t }
      const alongZ = Math.floor(z / DZ) !== Math.floor(q[2] / DZ)
      const normal: V3 = alongZ ? [0, 0, -Math.sign(d[2])] : [-Math.sign(d[0]), 0, 0]
      const [lo, hi] = HEIGHTS.side
      return { hall, mount: 'side', at: [x + normal[0] * 0.04, Math.min(hi, Math.max(lo, y)), z + normal[2] * 0.04], normal, dist: t }
    }
    last = q
  }
  const end = p(far)
  if (Math.abs(end[1]) > 1e-3) return null
  return { hall, mount: 'stand', at: [end[0], STAND_Y, end[2]], normal: [0, 1, 0], dist: far }
}

/** 두 점 사이를 랙이나 CRAC이 가리지 않는지 */
export function clearPath(a: V3, b: V3) {
  const n = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]) / 0.08)
  for (let i = 0; i <= n; i++) {
    const k = i / n
    const [x, y, z] = [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k]
    if (inRoom(x, y, z) && solid[cellAt(x, y, z)]) return false
  }
  return true
}

/** 그 지점의 공기 온도와 상대습도. 주변 칸을 거리로 보간하되 랙 안쪽 칸은 뺀다. */
export function read(snap: Pick<Snapshot, 'air' | 'dew'>, [x, y, z]: V3) {
  const g = [x / DX - 0.5, y / DY - 0.5, z / DZ - 0.5]
  const size = [NX, NY, NZ]
  const c = g.map(Math.floor)
  let sum = 0
  let weight = 0
  for (let k = 0; k < 8; k++) {
    let w = 1
    const n = [0, 1, 2].map((a) => {
      const up = (k >> a) & 1
      w *= up ? g[a] - c[a] : 1 - g[a] + c[a]
      return Math.min(size[a] - 1, Math.max(0, c[a] + up))
    })
    const i = idx(n[0], n[1], n[2])
    if (solid[i]) continue
    sum += w * snap.air[i]
    weight += w
  }
  const t = weight > 1e-6 ? sum / weight : snap.air[cellAt(x, y, z)]
  return { t, rh: relativeHumidity(t, snap.dew) }
}

// ── 저장 ─────────────────────────────────────────────────────
const KEY = 'dc-thermal-sensors'

function load(): Sensor[] {
  try {
    const list: Sensor[] = JSON.parse(localStorage.getItem(KEY) ?? '[]')
    // 배치가 바뀌어 설비 안이나 홀 밖에 놓이게 된 것은 버린다
    return list.filter((s) => HALLS[s.hall] && inRoom(...s.at) && !solid[cellAt(...s.at)])
  } catch {
    return []
  }
}

interface SensorState {
  sensors: Sensor[]
  selected: number | null
  add(spot: Spot): void
  update(id: number, p: Partial<Pick<Sensor, 'name' | 'at'>>): void
  remove(id: number): void
  select(id: number | null): void
}

export const useSensors = create<SensorState>((set) => ({
  sensors: load(),
  selected: null,
  add: ({ hall, mount, at, normal }) =>
    set(({ sensors }) => {
      const id = Math.max(0, ...sensors.map((s) => s.id)) + 1
      return { sensors: [...sensors, { id, name: `온습도계 ${id}`, hall, mount, at, normal }], selected: id }
    }),
  update: (id, p) => set(({ sensors }) => ({ sensors: sensors.map((s) => (s.id === id ? { ...s, ...p } : s)) })),
  remove: (id) => set(({ sensors, selected }) => ({ sensors: sensors.filter((s) => s.id !== id), selected: selected === id ? null : selected })),
  select: (selected) => set({ selected }),
}))
useSensors.subscribe((s, prev) => {
  if (s.sensors === prev.sensors) return
  try {
    localStorage.setItem(KEY, JSON.stringify(s.sensors))
  } catch {
    // 저장소를 쓸 수 없으면 이번 방문에서만 유지된다
  }
})
