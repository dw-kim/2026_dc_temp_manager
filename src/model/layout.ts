/**
 * 데이터센터 배치. 같은 구조의 전산홀 여러 개로 이루어지며, 홀끼리는 공기가 섞이지 않는다.
 * 격자 단위는 바닥 타일 한 장(0.6m)이고, 열 해석·2D 평면도·3D 트윈이 모두 이 파일의 좌표를 공유한다.
 *
 *   x: 열(row) 방향, y: 높이, z: 통로를 가로지르는 방향
 */
export type HallProfile = 'general' | 'cloud' | 'ai' | 'storage'
export interface HallDef {
  index: number
  id: string
  name: string
  profile: HallProfile
}
export const HALLS: HallDef[] = [
  { index: 0, id: '1홀', name: '일반 업무', profile: 'general' },
  { index: 1, id: '2홀', name: '클라우드', profile: 'cloud' },
  { index: 2, id: '3홀', name: 'AI·고밀도', profile: 'ai' },
  { index: 3, id: '4홀', name: '스토리지', profile: 'storage' },
]

export const DX = 0.6
export const DY = 0.42
export const DZ = 0.6
export const NX = 34
export const NY = 8
export const NZ = 44
export const N = NX * NY * NZ
export const ROOM = { w: NX * DX, h: NY * DY, d: NZ * DZ }

/** 랙 높이(격자 칸). 2.1m = 42U급 */
export const RACK_LEVELS = 5
/** 한 열은 가운데 횡단 통로를 사이에 둔 두 블록이다 */
export const BLOCK = 12
export const BLOCK_X0 = [4, 18]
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

/** ASHRAE TC9.9 기준 흡기 온습도 범위 */
export const LIMITS = {
  recLow: 18,
  recHigh: 27,
  allowHigh: 32,
  rhHigh: 70,
  dewLow: -9,
  dewHigh: 15,
}
