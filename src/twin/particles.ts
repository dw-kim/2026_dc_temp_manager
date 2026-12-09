/** 계산된 풍속장을 따라 흐르는 공기 입자. CRAC → 이중마루 → 타공 타일 → 랙 → 열복도 → CRAC을 순환한다. */
import type { Snapshot } from '../data/source'
import { CRACS, DX, DY, DZ, NX, NY, NZ, RACK_LEVELS, ROOM, TILES, idx } from '../model/layout'
import { plenum } from '../sim/engine'

type Air = Pick<Snapshot, 'air' | 'velocity' | 'cracs'>

export const TRAIL = 14
/** 한 입자가 쓰는 텍셀 수: 궤적[x, y, z, 온도] × TRAIL + [진행 방향, 농도] */
export const STRIDE = TRAIL + 1
/** 궤적을 남기는 간격(s) */
const SAMPLE_DT = 0.11
/** 이중마루 안 풍속(m/s)과 지나가는 깊이. 이 구간은 격자로 풀지 않아 대표값을 쓴다. */
const PLENUM_V = 3.2
const DEPTH = 0.36
const MAX_AGE = 70
const RACK_H = RACK_LEVELS * DY

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))
const cdf = plenum.map((row) => {
  let s = 0
  return row.map((w) => (s += w))
})

/** 격자 칸 중심 사이를 이은 풍속을 v에 담는다 */
export function sampleVelocity(velocity: ArrayLike<number>, x: number, y: number, z: number, v: number[]) {
  const gx = clamp(x / DX - 0.5, 0, NX - 1.001)
  const gy = clamp(y / DY - 0.5, 0, NY - 1.001)
  const gz = clamp(z / DZ - 0.5, 0, NZ - 1.001)
  const ix = gx | 0
  const iy = gy | 0
  const iz = gz | 0
  v[0] = v[1] = v[2] = 0
  for (let k = 0; k < 8; k++) {
    const a = k & 1
    const b = (k >> 1) & 1
    const c = k >> 2
    const w = (a ? gx - ix : 1 - gx + ix) * (b ? gy - iy : 1 - gy + iy) * (c ? gz - iz : 1 - gz + iz)
    const i = idx(ix + a, iy + b, iz + c) * 3
    v[0] += w * velocity[i]
    v[1] += w * velocity[i + 1]
    v[2] += w * velocity[i + 2]
  }
}

/** 이 위치가 항온항습기 흡입구 위인지. 맞으면 그 번호, 아니면 -1 */
export function cracAt(x: number, z: number) {
  if (x > 2 * DX && x < ROOM.w - 2 * DX) return -1
  return CRACS.findIndex((c) => x >= c.x * DX && x < (c.x + 2) * DX && z >= c.z * DZ && z < (c.z + 2) * DZ)
}

export class Particles {
  readonly data: Float32Array<ArrayBuffer>
  private age: Float32Array
  private fade: Float32Array
  /** 이중마루 안에서 지나온 거리. 실내에 있으면 -1 */
  private under: Float32Array
  /** 이중마루 경로: 출발 x·z, 도착 타일 x·z, 수평 거리, 급기 온도 */
  private path: Float32Array
  private sampleT = 0
  private v = [0, 0, 0]

  constructor(readonly count: number, public snap: Air, private random = Math.random) {
    this.data = new Float32Array(count * STRIDE * 4)
    this.age = new Float32Array(count)
    this.fade = new Float32Array(count)
    this.under = new Float32Array(count)
    this.path = new Float32Array(count * 6)
    for (let p = 0; p < count; p++) this.spawn(p)
    // 처음부터 실내 전체에 퍼져 있도록 미리 흘려보낸다
    for (let i = 0; i < 400; i++) this.step(0.1 + 0.02 * random())
  }

  private flow(c: number) {
    return this.snap.cracs[c].fan * CRACS[c].maxFlow
  }

  /** 풍량에 비례해 고른 CRAC에서 다시 나온다. 모두 멈췄으면 실내에서 시작해 랙 팬이 만드는 재순환만 따라간다. */
  private spawn(p: number) {
    const total = CRACS.reduce((a, _, c) => a + this.flow(c), 0)
    this.age[p] = this.random() * MAX_AGE * 0.5
    this.fade[p] = 0
    const o = p * STRIDE * 4
    if (total > 0) {
      let r = this.random() * total
      let c = 0
      while (c < CRACS.length - 1 && (r -= this.flow(c)) > 0) c++
      this.enterPlenum(p, c, (CRACS[c].x + 0.2 + 1.6 * this.random()) * DX, (CRACS[c].z + 0.2 + 1.6 * this.random()) * DZ)
    } else {
      const x = (2 + (NX - 4) * this.random()) * DX
      const y = this.random() * (ROOM.h - 0.1)
      const z = this.random() * (ROOM.d - 0.1)
      this.under[p] = -1
      this.data.set([x, y, z, this.snap.air[idx((x / DX) | 0, (y / DY) | 0, (z / DZ) | 0)]], o)
    }
    for (let k = 1; k < TRAIL; k++) this.data.copyWithin(o + k * 4, o, o + 4)
  }

  private enterPlenum(p: number, c: number, x: number, z: number) {
    const r = this.random() * cdf[c][TILES.length - 1]
    let lo = 0
    let hi = TILES.length - 1
    while (lo < hi) {
      const m = (lo + hi) >> 1
      if (cdf[c][m] < r) lo = m + 1
      else hi = m
    }
    const tx = (TILES[lo].x + 0.1 + 0.8 * this.random()) * DX
    const tz = (TILES[lo].z + 0.1 + 0.8 * this.random()) * DZ
    const supply = this.snap.cracs[c].supply
    this.path.set([x, z, tx, tz, Math.hypot(tx - x, tz - z), supply], p * 6)
    this.under[p] = 0
    this.data.set([x, 0, z, supply], p * STRIDE * 4)
  }

  private sample(x: number, y: number, z: number) {
    sampleVelocity(this.snap.velocity, x, y, z, this.v)
  }

  step(dt: number) {
    this.sampleT += dt
    const shift = this.sampleT >= SAMPLE_DT
    if (shift) this.sampleT = 0
    const d = this.data
    for (let p = 0; p < this.count; p++) {
      const o = p * STRIDE * 4
      if (shift) d.copyWithin(o + 4, o, o + (TRAIL - 1) * 4)
      const px = d[o]
      const py = d[o + 1]
      const pz = d[o + 2]
      this.age[p] += dt
      let alive = this.age[p] < MAX_AGE
      if (this.under[p] >= 0) {
        // 내려가서(DEPTH) 바닥 아래를 지나(run) 타일로 올라온다(DEPTH)
        const path = this.path
        const q = p * 6
        const run = path[q + 4]
        const s = (this.under[p] += dt * PLENUM_V)
        const k = clamp((s - DEPTH) / run, 0, 1)
        d[o] = path[q] + (path[q + 2] - path[q]) * k
        d[o + 1] = Math.max(-DEPTH, Math.min(0.01, s < DEPTH ? -s : s - run - 2 * DEPTH))
        d[o + 2] = path[q + 1] + (path[q + 3] - path[q + 1]) * k
        d[o + 3] = path[q + 5]
        if (s >= run + 2 * DEPTH) this.under[p] = -1
      } else {
        this.sample(px, py, pz)
        const v = this.v
        const x = (d[o] = clamp(px + v[0] * dt, 0.02, ROOM.w - 0.02))
        const y = (d[o + 1] = clamp(py + v[1] * dt, 0.01, ROOM.h - 0.03))
        const z = (d[o + 2] = clamp(pz + v[2] * dt, 0.02, ROOM.d - 0.02))
        const c = y < RACK_H ? this.cracAt(x, z) : -1
        if (c < 0) d[o + 3] += (this.snap.air[idx((x / DX) | 0, (y / DY) | 0, (z / DZ) | 0)] - d[o + 3]) * Math.min(1, dt * 4)
        else if (!this.flow(c)) alive = false
        else if (y < 0.15) this.enterPlenum(p, c, x, z)
        if (Math.hypot(v[0], v[1], v[2]) < 0.015) alive = false
      }
      const e = o + TRAIL * 4
      const l = Math.hypot(d[o] - px, d[o + 1] - py, d[o + 2] - pz)
      if (l > 1e-6) {
        const m = Math.min(1, dt * 12)
        d[e] += ((d[o] - px) / l - d[e]) * m
        d[e + 1] += ((d[o + 1] - py) / l - d[e + 1]) * m
        d[e + 2] += ((d[o + 2] - pz) / l - d[e + 2]) * m
      }
      if (alive) this.fade[p] = Math.min(1, this.fade[p] + dt * 1.2)
      else if ((this.fade[p] -= dt * 1.5) <= 0) this.spawn(p)
      d[e + 3] = Math.max(0, this.fade[p])
    }
  }

  private cracAt(x: number, z: number) {
    return cracAt(x, z)
  }
}
