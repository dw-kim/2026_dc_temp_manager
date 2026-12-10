/**
 * 데이터센터 배치. 같은 구조의 전산홀이 한 층에 8개씩 있고, 4개가 한 구역을 이룬다. 홀끼리 섞이는 공기는 계산하지 않는다.
 * 격자 단위는 바닥 타일 한 장(0.6m)이고, 열 해석·2D 평면도·3D 트윈이 모두 이 파일의 좌표를 공유한다.
 *
 *   x: 열(row) 방향, y: 높이, z: 통로를 가로지르는 방향
 */
export type HallProfile = 'general' | 'cloud' | 'ai' | 'storage'
export interface HallDef {
  index: number
  /** 있는 층. 1층은 사무실이라 2층부터다. */
  level: number
  /** 층 안의 구역. 0은 건물 앞쪽 A구역, 1은 뒤쪽 B구역. 한 구역의 홀들은 벽 없이 이어진다. */
  area: number
  id: string
  name: string
  profile: HallProfile
}
const PROFILE_NAME: Record<HallProfile, string> = { general: '일반 업무', cloud: '클라우드', ai: 'AI·고밀도', storage: '스토리지' }

/** 2층부터 층마다, 왼쪽부터 A구역 4개와 B구역 4개 */
const FLOOR_HALLS: HallProfile[][] = [
  ['general', 'cloud', 'ai', 'storage', 'cloud', 'cloud', 'general', 'storage'],
  ['ai', 'ai', 'cloud', 'storage', 'general', 'storage', 'cloud', 'ai'],
]
export const HALLS_PER_FLOOR = 8
export const HALLS_PER_AREA = 4
export const AREAS = ['A구역', 'B구역']
/** 전산홀이 있는 층. 위층부터 */
export const HALL_LEVELS = FLOOR_HALLS.map((_, f) => f + 2).reverse()
export const HALLS: HallDef[] = FLOOR_HALLS.flatMap((list, f) =>
  list.map((profile, i) => ({
    index: f * HALLS_PER_FLOOR + i,
    level: f + 2,
    area: Math.floor(i / HALLS_PER_AREA),
    id: `${f * HALLS_PER_FLOOR + i + 1}홀`,
    name: PROFILE_NAME[profile],
    profile,
  })),
)
export const hallsOn = (level: number) => HALLS.filter((h) => h.level === level)
export const hallsIn = (level: number, area: number) => HALLS.filter((h) => h.level === level && h.area === area)
/** 같은 층 다른 구역의 같은 자리에 있는 홀 */
export const sameSpotIn = (hall: number, area: number) => hallsIn(HALLS[hall].level, area)[hall % HALLS_PER_AREA].index
/** 다른 층의 같은 자리에 있는 홀 */
export const sameSpot = (hall: number, level: number) => hallsOn(level)[hall % HALLS_PER_FLOOR].index

export const DX = 0.6
export const DY = 0.42
export const DZ = 0.6
export const NX = 36
export const NY = 8
export const NZ = 44
export const N = NX * NY * NZ
export const ROOM = { w: NX * DX, h: NY * DY, d: NZ * DZ }

/** 랙 높이(격자 칸). 2.1m = 42U급 */
export const RACK_LEVELS = 5
/**
 * 한 열은 가운데 횡단 통로를 사이에 둔 두 블록이다.
 * 통로(4칸, 2.4m)는 앞 블록 끝 랙부터 간격 1칸, 분전반 1칸, 지나다니는 길 2칸 순이다.
 */
export const BLOCK = 12
export const BLOCK_X0 = [4, 20]
export const RACKS_PER_ROW = BLOCK * BLOCK_X0.length
/** 열 안의 순번(0부터) → 격자 x */
export const rackX = (i: number) => BLOCK_X0[Math.floor(i / BLOCK)] + (i % BLOCK)

export const idx = (x: number, y: number, z: number) => x + NX * (y + NY * z)

export interface RowDef {
  index: number
  id: string
  /** 랙이 차지하는 시작 z 칸(깊이 2칸) */
  z: number
  /** 전면(흡기)이 향하는 z 방향 */
  facing: 1 | -1
  inletZ: number
  outletZ: number
}

const AISLES = 5
const PITCH = 8

/** 콜드존: 서로 마주 보는 두 열이 하나의 냉복도를 공유한다. */
export const COLD_AISLES = Array.from({ length: AISLES }, (_, i) => ({
  id: `냉복도 ${i + 1}`,
  zs: [5 + i * PITCH, 6 + i * PITCH],
}))

export const ROWS: RowDef[] = COLD_AISLES.flatMap(({ zs: [a, b] }, i): RowDef[] => [
  { index: 2 * i, id: String.fromCharCode(65 + 2 * i), z: a - 2, facing: 1, inletZ: a, outletZ: a - 3 },
  { index: 2 * i + 1, id: String.fromCharCode(66 + 2 * i), z: b + 1, facing: -1, inletZ: b, outletZ: b + 3 },
])

export interface RackDef {
  index: number
  id: string
  row: RowDef
  x: number
}

export const RACKS: RackDef[] = ROWS.flatMap((row) =>
  Array.from({ length: RACKS_PER_ROW }, (_, i) => ({
    index: row.index * RACKS_PER_ROW + i,
    id: `${row.id}${String(i + 1).padStart(2, '0')}`,
    row,
    x: rackX(i),
  })),
)
export const NR = RACKS.length

export interface CracDef {
  index: number
  id: string
  /** 차지하는 2x2칸의 시작 좌표 */
  x: number
  z: number
  maxFlow: number // m3/s
  capacityKw: number
  maxFanKw: number
}

/** 양쪽 벽을 따라, 열복도와 가장자리에 맞춰 선다 */
const CRAC_Z = [1, 9, 17, 25, 33, 41]
export const CRACS: CracDef[] = [0, NX - 2].flatMap((x, side) =>
  CRAC_Z.map((z, i) => ({
    index: side * CRAC_Z.length + i,
    id: `CRAC-${String(side * CRAC_Z.length + i + 1).padStart(2, '0')}`,
    x,
    z,
    maxFlow: 10,
    capacityKw: 130,
    maxFanKw: 12,
  })),
)

export interface TileDef {
  x: number
  z: number
}
export const TILES: TileDef[] = COLD_AISLES.flatMap((a) =>
  a.zs.flatMap((z) => Array.from({ length: RACKS_PER_ROW }, (_, i) => ({ x: rackX(i), z }))),
)

/** 분전반. 열마다 횡단 통로에 1대씩, 앞 블록 끝 랙과 한 칸(0.6m) 띄워 선다. */
export interface PanelDef {
  index: number
  id: string
  row: RowDef
  /** 차지하는 격자 x (한 칸) */
  x: number
}
/** 분전반 크기(m): 폭(열 깊이 방향), 깊이(열 방향), 높이 */
export const PANEL_SIZE = { w: 0.6, d: 0.4, h: 2.0 }
/** 분전반 한 대가 내는 열(kW). 차단기·부스바 손실 */
export const PANEL_KW = 0.5
export const PANELS: PanelDef[] = ROWS.map((row) => ({ index: row.index, id: `분전반 ${row.id}`, row, x: BLOCK_X0[0] + BLOCK + 1 }))

/** ASHRAE TC9.9 기준 흡기 온습도 범위 */
export const LIMITS = {
  recLow: 18,
  recHigh: 27,
  allowHigh: 32,
  rhHigh: 70,
  dewLow: -9,
  dewHigh: 15,
}
