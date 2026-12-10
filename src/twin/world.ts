/**
 * 부지·건물 좌표계(m). 원점은 건물 중심의 지면, +z가 건물 정면이다.
 * 전산홀 안쪽은 열 해석 격자의 좌표를 그대로 쓰고, 90도 돌려 건물 안에 놓는다.
 * 그러면 랙 열은 구역을 가로질러 놓이고 CRAC은 구역의 긴 벽 양쪽에 선다. 두 좌표는 toWorld와 toLocal로 오간다.
 */
import { BLOCK, DX, DZ, HALLS, HALLS_PER_AREA, HALL_LEVELS, RACKS, ROOM } from '../model/layout'

export type V3 = [number, number, number]

export const FLOOR_H = 5.4
/** 슬래브 윗면에서 이중마루 윗면까지 */
export const PLENUM_H = 0.6
/** 홀 층의 부속실과 옥상은 같은 구획 넷(앞줄 둘, 뒷줄 둘)이 맞붙은 모양이다. 구획 안 좌표는 구획 중심이 원점이다. */
export const ZONE = { x0: -28, x1: 28, z0: -19.2, z1: 19.2 }
export const ZONES = [ZONE.z1, ZONE.z0].flatMap((z) => [ZONE.x0, ZONE.x1].map((x) => ({ x, z })))
export const BUILDING = { x0: 2 * ZONE.x0, x1: 2 * ZONE.x1, z0: 2 * ZONE.z0, z1: 2 * ZONE.z1 }
/** 층 슬래브 윗면 높이. 0은 지하 1층, -1은 지하 2층 */
export const levelY = (level: number) => 0.25 + (level - 1) * FLOOR_H
export const ROOF = HALL_LEVELS[0] + 1
export const levelName = (level: number) => (level > 0 ? `${level}층` : `지하 ${1 - level}층`)

/** 한 구역은 홀 4개가 벽 없이 x 방향으로 이어진 방이다. 길이와 홀마다 시작하는 x */
export const AREA_L = HALLS_PER_AREA * ROOM.d
export const HALL_X = Array.from({ length: HALLS_PER_AREA }, (_, i) => -AREA_L / 2 + i * ROOM.d)
/** 방의 앞뒤 끝. 구역 중심 기준 */
// 홀이 넓어진 만큼 앞(출입문 쪽)·뒤 복도에 나눠 줄인다
export const ROOM_Z = [-14.8, -14.8 + ROOM.w]
export const AREA_Z = [ZONE.z1, ZONE.z0]
export const hallLevel = (hall: number) => HALLS[hall].level
export const HALL_TURN = Math.PI / 2
/** 홀 안의 방향을 부지 방향으로 */
export const turn = ([x, y, z]: V3): V3 => [z, y, -x]
export const unturn = ([x, y, z]: V3): V3 => [-z, y, x]
const origin = (hall: number): V3 => [HALL_X[hall % HALLS_PER_AREA], levelY(hallLevel(hall)) + PLENUM_H, AREA_Z[HALLS[hall].area] + ROOM_Z[1]]
export const toWorld = (hall: number, p: V3): V3 => {
  const [o, q] = [origin(hall), turn(p)]
  return [o[0] + q[0], o[1] + q[1], o[2] + q[2]]
}
export const toLocal = (hall: number, p: V3): V3 => {
  const o = origin(hall)
  return unturn([p[0] - o[0], p[1] - o[1], p[2] - o[2]])
}

/** 외관 → 층 → 구역 → 홀 → 통로. 층과 구역은 고른 홀이 있는 곳이다. */
export type Place = 'site' | 'office' | 'plant' | 'power' | 'floor' | 'area' | 'hall' | 'aisle' | 'hot'
export type Angle = 'near' | 'iso' | 'top' | 'front' | 'side'
export const isInside = (p: Place) => p === 'aisle' || p === 'hot'
/** 전산홀이 아닌 층. 형상만 있고 시뮬레이션 값과는 연결되지 않는다. */
export const SERVICE = [
  { level: 1, place: 'office', name: '직원 사무실' },
  { level: 0, place: 'plant', name: '기계·전기실' },
  { level: -1, place: 'power', name: '비상발전기실' },
] as const
export type Service = (typeof SERVICE)[number]
export const serviceAt = (p: Place) => SERVICE.find((s) => s.place === p)
/** 이 장소를 볼 때 지붕을 걷어낼 층. 외관이면 걷어내지 않는다. */
export const openLevel = (p: Place, hall: number) => (p === 'site' ? ROOF : (serviceAt(p)?.level ?? hallLevel(hall)))

export interface Pose {
  p: V3
  t: V3
  fov: number
}

/** 바깥에서 볼 때의 중심과 거리 */
function frame(place: Place, hall: number): { c: V3; dist: number } {
  if (place === 'site') return { c: [0, 2, 8], dist: 330 }
  if (place === 'office') return { c: [0, levelY(1), 0], dist: 152 }
  if (place === 'plant' || place === 'power') return { c: [0, levelY(serviceAt(place)!.level), 0], dist: 84 }
  if (place === 'floor') return { c: [0, levelY(hallLevel(hall)), 0], dist: 158 }
  if (place === 'area') return { c: [0, levelY(hallLevel(hall)), AREA_Z[HALLS[hall].area] - 4], dist: 120 }
  return { c: toWorld(hall, [ROOM.w / 2, 0, ROOM.d / 2]), dist: 42 }
}

const DIR: Record<Angle, V3> = { near: [0.62, 0.62, 0.8], iso: [0.62, 0.62, 0.8], top: [0, 1, 0.001], front: [0, 0.22, 1], side: [1, 0.22, 0] }
/** 전산홀을 볼 때는 랙 열이 화면 가로로, CRAC이 좌우로 놓이는 쪽에서 본다. 2D 평면도와 같은 방향이다. */
const DIR_IN: Record<Angle, V3> = { near: [0.9, 0.72, 0.3], iso: [0.9, 0.72, 0.3], top: [0.001, 1, 0], front: [1, 0.5, 0], side: [0, 0.3, 1] }

/** 고른 랙이 화면 가운데 오는 시점. 문 경첩의 반대쪽으로 조금 비켜서 열린 문이 장비를 가리지 않게 한다. */
export function rackPose(place: Place, hall: number, rack: number): Pose {
  const r = RACKS[rack]
  const f = place === 'hot' ? -r.row.facing : r.row.facing
  const [x, z] = [(r.x + 0.5) * DX, (r.row.z + 1) * DZ + f * DZ]
  const at = (p: V3, y: number, fov: number): Pose => ({ p: toWorld(hall, p), t: toWorld(hall, [x, y, z]), fov })
  // 통로 안에서는 폭 1.2m를 벗어나지 않게 서고 넓은 화각으로 본다
  if (isInside(place)) return at([x + f * 1.0, 1.4, z + f * 1.02], 1.08, 78)
  // 랙 위 이름표가 화면 위쪽 제목에 가리지 않게 조금 위를 본다
  return at([x + f * 1.75, 2.1, z + f * 4.9], 1.24, 36)
}

export function poseFor(place: Place, angle: Angle, hall: number, rack: number): Pose {
  if (isInside(place)) {
    // 통로 시점은 고른 랙의 앞(냉복도)이나 뒤(열복도)에 눈높이로 선다
    const r = RACKS[rack]
    const f = place === 'aisle' ? r.row.facing : -r.row.facing
    const z = (r.row.z + 1) * DZ + f * 2 * DZ
    // 블록의 가까운 끝을 바라보게 서면 늘 열 안쪽에 있게 된다
    const dir = r.index % BLOCK < BLOCK / 2 ? -1 : 1
    const x = (r.x + 0.5) * DX - dir * 1.75
    return { p: toWorld(hall, [x, 1.6, z + f * 0.3]), t: toWorld(hall, [x + dir * 4.45, 1.3, z - f * 0.45]), fov: 66 }
  }
  // 근접: 가운데 횡단 통로 바닥과 건너편 CRAC이 함께 보이게 비스듬히 선다
  if (place === 'hall' && angle === 'near') return { p: toWorld(hall, [7.6, 7.4, ROOM.d * 0.5 + 12.6]), t: toWorld(hall, [ROOM.w * 0.57, 0.3, ROOM.d * 0.5]), fov: 48 }
  const { c, dist } = frame(place, hall)
  const inner = place === 'floor' || place === 'area' || place === 'hall'
  const d: V3 = [...(inner ? DIR_IN : DIR)[angle]]
  // 옆에서 볼 때는 다른 구역이 가리지 않는 외벽 쪽에서 본다
  if (place !== 'floor' && inner && angle === 'side' && HALLS[hall].area === 1) d[2] = -d[2]
  // 위에서 보면 건물의 긴 쪽이 화면 세로가 된다
  const k = (dist * (angle === 'top' && (place === 'floor' || place === 'area') ? 1.3 : 1)) / Math.hypot(...d)
  return { p: [c[0] + d[0] * k, c[1] + d[1] * k, c[2] + d[2] * k], t: c, fov: 36 }
}
