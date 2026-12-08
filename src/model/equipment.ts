import { NR, RACKS, RACK_LEVELS, type HallProfile } from './layout'

export const RACK_U = 42
/** 랙당 전력 한도(kW, 정격 합계) */
export const RACK_LIMIT_KW = 15

export type EquipType = 'web' | 'server' | 'storage' | 'gpu' | 'ai' | 'blade' | 'switch'

export interface EquipSpec {
  type: EquipType
  name: string
  u: number
  kw: number
  /** 정격 부하에서 흡배기 온도차. 풍량을 결정한다. */
  designDt: number
}

export const CATALOG: Record<EquipType, EquipSpec> = {
  web: { type: 'web', name: '1U 웹 서버', u: 1, kw: 0.35, designDt: 14 },
  server: { type: 'server', name: '2U 범용 서버', u: 2, kw: 0.65, designDt: 13 },
  storage: { type: 'storage', name: '2U 스토리지', u: 2, kw: 0.4, designDt: 10 },
  gpu: { type: 'gpu', name: '4U GPU 서버', u: 4, kw: 3.2, designDt: 19 },
  ai: { type: 'ai', name: '8U AI 서버', u: 8, kw: 6.5, designDt: 20 },
  blade: { type: 'blade', name: '10U 블레이드 섀시', u: 10, kw: 4.8, designDt: 16 },
  switch: { type: 'switch', name: '1U 네트워크 스위치', u: 1, kw: 0.2, designDt: 12 },
}

export interface Device {
  id: string
  type: EquipType
  rack: number
  /** 맨 아래 U 번호(1부터) */
  u: number
}
export interface Layout {
  devices: Device[]
  /** 랙별 블랭킹 패널 설치 여부 */
  blanking: boolean[]
}

export const spec = (d: Device) => CATALOG[d.type]
export const uLabel = (u: number, h: number) => (h > 1 ? `U${u}–${u + h - 1}` : `U${u}`)

/** U 구간 [u, u+h)이 열 해석 층마다 차지하는 비율 (합 = 1) */
export function levelShares(u: number, h: number): [level: number, share: number][] {
  const per = RACK_U / RACK_LEVELS
  const out: [number, number][] = []
  for (let l = 0; l < RACK_LEVELS; l++) {
    const o = Math.min(u - 1 + h, (l + 1) * per) - Math.max(u - 1, l * per)
    if (o > 1e-9) out.push([l, o / h])
  }
  return out
}

export function occupancy(layout: Layout, rack: number, ignore?: string) {
  const occ = new Array<boolean>(RACK_U).fill(false)
  for (const d of layout.devices)
    if (d.rack === rack && d.id !== ignore) for (let k = 0; k < spec(d).u; k++) occ[d.u - 1 + k] = true
  return occ
}

export function rackKw(layout: Layout, rack: number, ignore?: string) {
  let kw = 0
  for (const d of layout.devices) if (d.rack === rack && d.id !== ignore) kw += spec(d).kw
  return kw
}

/** 배치 가능 여부. 불가하면 사유를 돌려준다. */
export function checkFit(layout: Layout, type: EquipType, rack: number, u: number, ignore?: string): string | null {
  const s = CATALOG[type]
  if (u < 1 || u + s.u - 1 > RACK_U) return '랙 범위를 벗어납니다'
  const occ = occupancy(layout, rack, ignore)
  for (let k = 0; k < s.u; k++) if (occ[u - 1 + k]) return `U${u + k}에 이미 장비가 있습니다`
  if (rackKw(layout, rack, ignore) + s.kw > RACK_LIMIT_KW + 1e-9) return `랙 전력 한도 ${RACK_LIMIT_KW}kW를 넘습니다`
  return null
}

/** 장비 위아래로 비워 두는 U 수 */
export const GAP_U = 1

/** 추천할 수 있는 자리. 다른 장비와 위아래로 GAP_U만큼 떨어진 곳만 고른다. */
export function freeSlots(layout: Layout, type: EquipType, rack: number, ignore?: string) {
  const out: number[] = []
  const s = CATALOG[type]
  if (rackKw(layout, rack, ignore) + s.kw > RACK_LIMIT_KW + 1e-9) return out
  const occ = occupancy(layout, rack, ignore)
  for (let u = 1; u + s.u - 1 <= RACK_U; u++) if (!occ.slice(Math.max(0, u - 1 - GAP_U), u - 1 + s.u + GAP_U).includes(true)) out.push(u)
  return out
}

export function hash(n: number) {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453
  return s - Math.floor(s)
}

interface Mix {
  /** 일반 랙의 목표 정격 전력(kW)과 장비 구성 비율(누적) */
  kw: number
  types: [EquipType, number][]
  /** 블레이드 섀시 랙 비율, 빈 랙 비율 */
  blade: number
  empty: number
  /** GPU 랙인지. block은 열 안에서의 순번 */
  gpu(row: number, i: number): boolean
}
const MIX: Record<HallProfile, Mix> = {
  general: { kw: 4.8, types: [['server', 0.5], ['storage', 0.7], ['web', 1]], blade: 0.12, empty: 0.05, gpu: (r, i) => r === 4 && i >= 18 && i <= 20 },
  cloud: { kw: 5.6, types: [['server', 0.65], ['web', 0.95], ['storage', 1]], blade: 0.2, empty: 0.02, gpu: (r, i) => r === 7 && i >= 4 && i <= 6 },
  ai: { kw: 4.6, types: [['server', 0.6], ['storage', 0.9], ['web', 1]], blade: 0.05, empty: 0.08, gpu: (r, i) => r >= 3 && r <= 6 && i % 12 >= 3 && i % 12 <= 8 },
  storage: { kw: 4, types: [['storage', 0.75], ['server', 0.95], ['web', 1]], blade: 0, empty: 0.15, gpu: () => false },
}

/** 가상 실장 현황. GPU 랙은 장비가 상단에 몰린, 흔히 문제가 되는 배치로 시작한다. */
export function defaultLayout(hall: number, profile: HallProfile): Layout {
  const devices: Device[] = []
  const mix = MIX[profile]
  const seed = hall * 1000
  let serial = 1
  for (const rack of RACKS) {
    const r = rack.index
    const h = (n: number) => hash(seed + r * 3.17 + n)
    if (h(1) < mix.empty) continue
    let kw = 0
    const add = (type: EquipType, u: number) => {
      devices.push({ id: `EQ-${hall + 1}${String(serial++).padStart(4, '0')}`, type, rack: r, u })
      kw += CATALOG[type].kw
    }
    add('switch', RACK_U)
    let u = 1
    if (mix.gpu(rack.row.index, r % 24)) {
      for (; u <= 10; u += 2 + GAP_U) add(h(u + 7) > 0.5 ? 'storage' : 'server', u)
      for (const g of [23, 28, 33]) add('gpu', g)
      continue
    }
    const budget = mix.kw + 1.6 * (h(5) - 0.5)
    if (h(41) < mix.blade) {
      add('blade', 1)
      u = 12
    }
    for (let k = 0; u <= 39 && kw < budget; k++) {
      const p = h(53 + k * 3.7)
      const type = mix.types.find(([, upTo]) => p <= upTo)![0]
      add(type, u)
      u += CATALOG[type].u + GAP_U
    }
  }
  return { devices, blanking: Array.from({ length: NR }, (_, r) => hash(seed + r + 300) > 0.6) }
}
