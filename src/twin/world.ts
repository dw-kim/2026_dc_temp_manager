/**
 * 부지·건물 좌표계(m). 원점은 건물 중심의 지면, +z가 건물 정면이다.
 * 전산홀 안쪽은 열 해석 격자의 좌표를 그대로 쓰고, hallOrigin만큼 옮겨 건물 안에 놓는다.
 */
import { BLOCK, DX, DZ, HALLS, RACKS, ROOM } from '../model/layout'

export type V3 = [number, number, number]

export const FLOOR_H = 5.4
/** 슬래브 윗면에서 이중마루 윗면까지 */
export const PLENUM_H = 0.6
export const BUILDING = { x0: -24.6, x1: 24.6, z0: -19.2, z1: 19.2 }
/** 층 슬래브 윗면 높이. 4는 옥상 */
export const levelY = (level: number) => 0.25 + (level - 1) * FLOOR_H
export const ROOF = 4

const HALL_X = [-22.2, 1.8]
export const HALL_Z = -16.2
export const hallLevel = (hall: number) => 2 + Math.floor(hall / 2)
export const hallsOn = (level: number) => HALLS.filter((h) => hallLevel(h.index) === level)
export const hallOrigin = (hall: number): V3 => [HALL_X[hall % 2], levelY(hallLevel(hall)) + PLENUM_H, HALL_Z]

/** 외관 → 층 → 홀 → 통로. floor는 고른 홀이 있는 층이다. */
export type Place = 'site' | 'plant' | 'floor' | 'hall' | 'aisle' | 'hot'
export type Angle = 'iso' | 'top' | 'front' | 'side'
export const isInside = (p: Place) => p === 'aisle' || p === 'hot'
/** 이 장소를 볼 때 지붕을 걷어낼 층. 외관이면 걷어내지 않는다. */
export const openLevel = (p: Place, hall: number) => (p === 'site' ? ROOF : p === 'plant' ? 1 : hallLevel(hall))

export interface Pose {
  p: V3
  t: V3
  fov: number
}

/** 바깥에서 볼 때의 중심과 거리 */
function frame(place: Place, hall: number): { c: V3; dist: number } {
  if (place === 'site') return { c: [0, 2, 5], dist: 190 }
  if (place === 'plant') return { c: [0, levelY(1), 1], dist: 72 }
  if (place === 'floor') return { c: [0, levelY(hallLevel(hall)), -0.5], dist: 72 }
  const [x, y, z] = hallOrigin(hall)
  return { c: [x + ROOM.w / 2, y, z + ROOM.d / 2], dist: 42 }
}

const DIR: Record<Angle, V3> = { iso: [0.62, 0.62, 0.8], top: [0, 1, 0.001], front: [0, 0.22, 1], side: [1, 0.22, 0] }

/** 고른 랙이 화면 가운데 오는 시점. 문 경첩의 반대쪽으로 조금 비켜서 열린 문이 장비를 가리지 않게 한다. */
export function rackPose(place: Place, hall: number, rack: number): Pose {
  const [ox, oy, oz] = hallOrigin(hall)
  const r = RACKS[rack]
  const f = place === 'hot' ? -r.row.facing : r.row.facing
  const t: V3 = [ox + (r.x + 0.5) * DX, oy + 1.08, oz + (r.row.z + 1) * DZ + f * DZ]
  // 통로 안에서는 폭 1.2m를 벗어나지 않게 서고 넓은 화각으로 본다
  if (isInside(place)) return { p: [t[0] + f * 1.0, oy + 1.4, t[2] + f * 1.02], t, fov: 78 }
  return { p: [t[0] + f * 1.7, oy + 1.95, t[2] + f * 4.6], t, fov: 36 }
}

export function poseFor(place: Place, angle: Angle, hall: number, rack: number): Pose {
  if (isInside(place)) {
    // 통로 시점은 고른 랙의 앞(냉복도)이나 뒤(열복도)에 눈높이로 선다
    const [ox, oy, oz] = hallOrigin(hall)
    const r = RACKS[rack]
    const f = place === 'aisle' ? r.row.facing : -r.row.facing
    const z = oz + (r.row.z + 1) * DZ + f * 2 * DZ
    // 블록의 가까운 끝을 바라보게 서면 늘 열 안쪽에 있게 된다
    const dir = r.index % BLOCK < BLOCK / 2 ? -1 : 1
    const x = ox + (r.x + 0.5) * DX - dir * 1.75
    return { p: [x, oy + 1.6, z + f * 0.3], t: [x + dir * 4.45, oy + 1.3, z - f * 0.45], fov: 66 }
  }
  const { c, dist } = frame(place, hall)
  const d: V3 = [...DIR[angle]]
  // 옆에서 볼 때는 이웃 홀이 가리지 않는 바깥쪽에서 본다
  if (place === 'hall' && angle === 'side' && hall % 2 === 0) d[0] = -d[0]
  const k = dist / Math.hypot(...d)
  return { p: [c[0] + d[0] * k, c[1] + d[1] * k, c[2] + d[2] * k], t: c, fov: 36 }
}
