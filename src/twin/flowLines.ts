/**
 * 계산된 풍속장을 따라 바람길(유선)을 긋는다. 타공 타일 위와 실내 곳곳에서 출발해
 * 바람이 멎거나, 벽에 닿거나, 항온항습기로 빨려 들어갈 때까지 따라간다.
 * 이중마루 안은 격자로 풀지 않으므로 긋지 않는다.
 */
import type { Snapshot } from '../data/source'
import { DX, DY, DZ, RACK_LEVELS, ROOM, TILES, idx } from '../model/layout'
import { cracAt, sampleVelocity } from './particles'

type Air = Pick<Snapshot, 'air' | 'velocity'>

/** 한 걸음(m) */
export const STEP = 0.1
/**
 * 유선 한 토막의 길이(m). 긴 유선은 이 길이로 잘라 낸다.
 * 점선 간격은 토막 길이에 대한 비율이라, 길이가 같아야 모든 선의 점선 간격이 같다.
 */
export const PIECE = 6
/** 한 유선을 따라가는 최대 길이(m) */
const MAX = 3 * PIECE
/** 이보다 느리면(m/s) 멎은 것으로 본다 */
const SLOW = 0.015
const RACK_H = RACK_LEVELS * DY
/** 출발점 가운데 타공 타일 위에서 나오는 비율 */
const FROM_TILES = 0.6

export interface Streamline {
  /** [x, y, z, x, y, z, ...] 홀 안쪽 좌표 */
  points: number[]
  /** 점마다 그 자리의 공기 온도(°C) */
  temps: number[]
}

/** 같은 출발점을 다시 고르도록 씨앗을 정해 둔 난수. 풍속장이 바뀌어도 선이 통째로 뛰지 않는다. */
export function seeded(seed: number) {
  let s = seed >>> 0
  return () => {
    s = (s + 0x6d2b79f5) >>> 0
    let t = s
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const inside = (x: number, y: number, z: number) => x > 0.02 && x < ROOM.w - 0.02 && y > 0.01 && y < ROOM.h - 0.03 && z > 0.02 && z < ROOM.d - 0.02
const tempAt = (air: ArrayLike<number>, x: number, y: number, z: number) => air[idx((x / DX) | 0, (y / DY) | 0, (z / DZ) | 0)]

/** 한 점에서 출발해 바람을 따라간 점들. 한 걸음은 STEP으로 같고, 중간점 방식으로 방향을 잡는다. */
export function trace(air: Air, x: number, y: number, z: number): Streamline {
  const points = [x, y, z]
  const temps = [tempAt(air.air, x, y, z)]
  const v = [0, 0, 0]
  for (let s = 0; s < MAX / STEP; s++) {
    sampleVelocity(air.velocity, x, y, z, v)
    let l = Math.hypot(v[0], v[1], v[2])
    if (l < SLOW) break
    const mx = x + (v[0] / l) * STEP * 0.5
    const my = y + (v[1] / l) * STEP * 0.5
    const mz = z + (v[2] / l) * STEP * 0.5
    sampleVelocity(air.velocity, mx, my, mz, v)
    l = Math.hypot(v[0], v[1], v[2])
    if (l < SLOW) break
    x += (v[0] / l) * STEP
    y += (v[1] / l) * STEP
    z += (v[2] / l) * STEP
    if (!inside(x, y, z)) break
    points.push(x, y, z)
    temps.push(tempAt(air.air, x, y, z))
    if (y < RACK_H && cracAt(x, z) >= 0) break
  }
  return { points, temps }
}

/** 유선을 PIECE 길이 토막으로 자른다. 모자라는 꼬리는 버린다. 토막끼리 끝점을 나눠 가진다. */
export function split(line: Streamline): Streamline[] {
  const per = Math.round(PIECE / STEP)
  const n = line.temps.length
  const out: Streamline[] = []
  for (let a = 0; a + per < n; a += per) {
    out.push({ points: line.points.slice(a * 3, (a + per + 1) * 3), temps: line.temps.slice(a, a + per + 1) })
  }
  return out
}

/** 토막 count개를 모은다. 출발점이 랙 안이거나 바람이 약하면 다른 출발점을 고른다. */
export function streamlines(air: Air, count: number, random = seeded(7)): Streamline[] {
  const out: Streamline[] = []
  for (let tries = 0; out.length < count && tries < count * 6; tries++) {
    let x: number, y: number, z: number
    if (random() < FROM_TILES) {
      const t = TILES[(random() * TILES.length) | 0]
      x = (t.x + 0.1 + 0.8 * random()) * DX
      y = 0.05
      z = (t.z + 0.1 + 0.8 * random()) * DZ
    } else {
      x = (0.5 + (ROOM.w / DX - 1) * random()) * DX
      y = (0.1 + 0.85 * random()) * ROOM.h
      z = (0.5 + (ROOM.d / DZ - 1) * random()) * DZ
    }
    for (const piece of split(trace(air, x, y, z))) {
      if (out.length < count) out.push(piece)
    }
  }
  return out
}
