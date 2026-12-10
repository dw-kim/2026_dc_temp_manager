/**
 * 전산홀 하나의 열 해석 엔진.
 *
 * 1) 기류: 타일 토출·서버 흡배기·CRAC 환기를 소스/싱크로 둔 포텐셜 유동
 *    (압력 푸아송 방정식, 전처리 켤레기울기법). 질량 보존을 만족한다.
 * 2) 온도: 풍상차분 음해법으로 푸는 대류-확산 방정식.
 * 3) 서버·CRAC: 열용량을 가진 1차 지연 모델로 기류와 연성.
 *
 * 부력과 운동량(제트)은 풀지 않으므로 설계 검증용 CFD를 대체하지 않는다.
 */
import {
  BLOCK, BLOCK_X0, COLD_AISLES, CRACS, PANELS, PANEL_KW, DX, DY, DZ, HALLS, LIMITS, N, NR, NX, NY, NZ, RACKS,
  RACK_LEVELS, TILES, idx,
} from '../model/layout'
import type { HallProfile } from '../model/layout'
import { RACK_U, defaultLayout, hash, levelShares, occupancy, spec, type Layout } from '../model/equipment'

/** 공기의 부피 열용량, kW per (m3/s · K) */
export const RHO_CP = 1.2 * 1.006
const VOL = DX * DY * DZ
/**
 * 실내 공기와 함께 데워지고 식는 랙 철판·벽·천장까지 더한 열용량 배율(공기만이면 1).
 * 공기는 홀당 약 2MJ/K인데 랙 240대의 철판만 약 15MJ/K다. 정상상태에는 영향이 없다.
 */
const ROOM_MASS = 8
const MIX = 0.03 // 난류 확산계수 m2/s
const SERVER_TAU = 300 // s
/** 급기온도가 설정을 따라가는 시간. 냉수밸브는 온도가 출렁이지 않게 천천히 여닫는다. */
export const CRAC_TAU = 240 // s
/** 송풍기가 정지에서 최대 풍량까지 가속하는 시간 */
const FAN_RAMP = 60 // s
/** 이중마루를 지나는 급기와 열을 주고받는 슬래브·바닥판 (CRAC 한 대 몫). 열전달 kW/K, 열용량 kJ/K */
const FLOOR_AREA = (NX * DX * NZ * DZ) / CRACS.length
const FLOOR_UA = 2 * FLOOR_AREA * 0.008
const FLOOR_C = FLOOR_AREA * (0.05 * 2300 * 0.88 + 45 * 0.7)
const CONTAINMENT_LEAK = 0.02
const UTIL_HISTORY = 10 // 분

export interface CracControl {
  setpoint: number
  fan: number // 0.3..1
  on: boolean
}
export interface Controls {
  cracs: CracControl[]
  containment: boolean
  /** 외기 일평균 온도 */
  outdoorBase: number
  /** 급기 노점 설정 */
  dewpoint: number
  /** 랙별 부하 배율 (what-if용) */
  rackLoad: number[]
}
export interface SurgeEvent {
  racks: number[]
  start: number
  ramp: number
  end: number
  util: number
}
export interface EngineState {
  t: number // s, 가상 시각(0 = 자정)
  rng: number
  T: Float64Array
  phi: Float64Array
  layout: Layout
  /** 장비별 배기(=장비 대표) 온도, 사용률. 순서는 layout.devices와 같다. */
  serverT: Float64Array
  util: Float64Array
  noise: Float64Array
  supplyT: Float64Array
  /** CRAC별 실제 풍량(0..1)과 급기가 지나는 바닥 구조물 온도 */
  fan: Float64Array
  floorT: Float64Array
  dew: number
  controls: Controls
  surges: SurgeEvent[]
  /** 1분 간격 랙 평균 사용률 (예측의 추세 추정용) */
  utilHist: Float64Array[]
  lastHist: number
}
export interface Energy {
  it: number
  chiller: number
  fans: number
  losses: number
  cooling: number
  total: number
  pue: number
}

export const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))

/** 홀 성격별 초기 풍량. AI 홀은 냉복도를 밀폐해 운영한다. */
const FAN = { general: 0.74, cloud: 0.88, ai: 0.64, storage: 0.66 }

export function defaultControls(profile: HallProfile): Controls {
  return {
    cracs: CRACS.map(() => ({ setpoint: 20, fan: FAN[profile], on: true })),
    containment: profile === 'ai',
    outdoorBase: 22,
    dewpoint: 10,
    rackLoad: new Array(NR).fill(1),
  }
}

// ── 격자 정적 정보 ───────────────────────────────────────────
export const solid = new Uint8Array(N)
for (const r of RACKS)
  for (let y = 0; y < RACK_LEVELS; y++) for (let d = 0; d < 2; d++) solid[idx(r.x, y, r.row.z + d)] = 1
for (const c of CRACS)
  for (let y = 0; y < RACK_LEVELS; y++)
    for (let a = 0; a < 2; a++) for (let b = 0; b < 2; b++) solid[idx(c.x + a, y, c.z + b)] = 1
for (const p of PANELS)
  for (let y = 0; y < RACK_LEVELS; y++) for (let d = 0; d < 2; d++) solid[idx(p.x, y, p.row.z + d)] = 1
/** 분전반 발열이 들어가는 칸: 앞면(횡단 통로 쪽)에 닿은 공기 */
const panelCells = PANELS.flatMap((p) => Array.from({ length: RACK_LEVELS * 2 }, (_, k) => idx(p.x + 1, k >> 1, p.row.z + (k & 1))))
/** 분전반 전체 발열(kW) */
export const PANEL_HEAT = PANELS.length * PANEL_KW

const inletCell = new Int32Array(NR * RACK_LEVELS)
const outletCell = new Int32Array(NR * RACK_LEVELS)
for (const r of RACKS)
  for (let y = 0; y < RACK_LEVELS; y++) {
    inletCell[r.index * RACK_LEVELS + y] = idx(r.x, y, r.row.inletZ)
    outletCell[r.index * RACK_LEVELS + y] = idx(r.x, y, r.row.outletZ)
  }
const returnCells = CRACS.map((c) =>
  [0, 1].flatMap((a) => [0, 1].map((b) => idx(c.x + a, RACK_LEVELS, c.z + b))),
)
const tileCells = TILES.map((t) => idx(t.x, 0, t.z))
/**
 * 이중마루 내 CRAC→타일 급기 분배율. 가까운 타일일수록 많이 받되, 준공 시 풍량 조정(TAB)으로
 * 전 설비 가동 시에는 타일 풍량이 고르다고 본다. CRAC이 멈추면 그 주변 타일부터 풍량이 준다.
 */
export const plenum = (() => {
  const w = CRACS.map((c) =>
    TILES.map((t) => Math.exp(-Math.hypot((t.x - c.x - 0.5) * DX, (t.z - c.z - 0.5) * DZ) / 9)),
  )
  for (let it = 0; it < 60; it++) {
    for (let t = 0; t < TILES.length; t++) {
      const s = w.reduce((a, r) => a + r[t], 0)
      for (const r of w) r[t] *= CRACS.length / TILES.length / s
    }
    for (const r of w) {
      const s = r.reduce((a, b) => a + b, 0)
      for (let t = 0; t < r.length; t++) r[t] /= s
    }
  }
  return w
})()

/** 공기 칸만 모은 목록. 안쪽 반복문은 이 목록 위에서만 돈다. */
const open = Int32Array.from(Array.from(solid, (s, i) => (s ? -1 : i)).filter((i) => i >= 0))
const M = open.length
const toOpen = new Int32Array(N).fill(-1)
open.forEach((i, m) => (toOpen[i] = m))
const inletOpen = inletCell.map((i) => toOpen[i])

const STRIDE = [1, NX, NX * NY]
const CONDUCT = [(DY * DZ) / DX, (DX * DZ) / DY, (DX * DY) / DZ]

function buildFaces(containment: boolean) {
  const g = [new Float64Array(N), new Float64Array(N), new Float64Array(N)]
  for (let z = 0; z < NZ; z++)
    for (let y = 0; y < NY; y++)
      for (let x = 0; x < NX; x++) {
        const i = idx(x, y, z)
        const inside = [x < NX - 1, y < NY - 1, z < NZ - 1]
        for (let a = 0; a < 3; a++)
          if (inside[a] && !solid[i] && !solid[i + STRIDE[a]]) g[a][i] = CONDUCT[a]
      }
  if (containment)
    for (const aisle of COLD_AISLES)
      for (const z of aisle.zs)
        for (const x0 of BLOCK_X0) {
          for (let x = x0; x < x0 + BLOCK; x++) g[1][idx(x, RACK_LEVELS - 1, z)] *= CONTAINMENT_LEAK
          for (let y = 0; y < RACK_LEVELS; y++) {
            g[0][idx(x0 - 1, y, z)] *= CONTAINMENT_LEAK
            g[0][idx(x0 + BLOCK - 1, y, z)] *= CONTAINMENT_LEAK
          }
        }
  return g
}
const FACES = { open: buildFaces(false), contained: buildFaces(true) }
/** 공기 칸 m의 이웃(+x,-x,+y,-y,+z,-z)과 전도도. 막힌 면은 자기 자신을 가리키고 전도도 0. */
function buildStencil(g: Float64Array[]) {
  const adj = new Int32Array(M * 6)
  const w = new Float64Array(M * 6)
  const diag = new Float64Array(M)
  open.forEach((i, m) => {
    for (let a = 0; a < 3; a++) {
      const st = STRIDE[a]
      const hi = g[a][i]
      const lo = i >= st ? g[a][i - st] : 0
      const o = m * 6 + a * 2
      adj[o] = hi > 0 ? toOpen[i + st] : m
      adj[o + 1] = lo > 0 ? toOpen[i - st] : m
      w[o] = hi
      w[o + 1] = lo
      diag[m] += hi + lo
    }
  })
  return { adj, w, diag }
}
const STENCIL = { open: buildStencil(FACES.open), contained: buildStencil(FACES.contained) }

/** Magnus 식: 이슬점과 건구온도로 상대습도(%) 계산 */
export function relativeHumidity(t: number, dew: number) {
  const e = (x: number) => Math.exp((17.625 * x) / (243.04 + x))
  return clamp((100 * e(dew)) / e(t), 0, 100)
}

export class ThermalEngine {
  s: EngineState
  serverP = new Float64Array(0)
  serverQ = new Float64Array(0)
  /** 랙×층 흡기 온도 */
  inletT = new Float64Array(NR * RACK_LEVELS)
  returnT = new Float64Array(CRACS.length)
  /** 지금 용량과 설정으로 급기온도가 향하는 값 */
  supplyGoal = new Float64Array(CRACS.length)
  flux = [new Float64Array(N), new Float64Array(N), new Float64Array(N)]
  /** 장비가 걸쳐 있는 격자: 흡배기 위치(k)와 비율 */
  private spans: { k: number; f: number }[][] = []
  /** spans를 펼친 배열: 장비 i의 구간은 [spanAt[i], spanAt[i+1]) */
  private spanAt = new Int32Array(1)
  private spanK = new Int32Array(0)
  private spanF = new Float64Array(0)
  private deviceLeak = new Float64Array(0)
  /** 랙×층 내부 재순환율. 막지 않은 빈 U가 많을수록 커진다. */
  private leak = new Float64Array(NR * RACK_LEVELS)
  private levelQ = new Float64Array(NR * RACK_LEVELS)
  private src = new Float64Array(N)
  private sink = new Float64Array(N)
  private srcHeat = new Float64Array(N)
  /** 공기 칸마다 이웃 6개에서 들어오는 유량(+확산)과 그 합. 유동장이 바뀔 때만 다시 만든다. */
  private coef = new Float64Array(M * 6)
  private coefSum = new Float64Array(M)
  private solvedS: Float64Array | null = null
  private solvedContainment = false

  constructor(init: EngineState | number = 0) {
    if (typeof init !== 'number') this.s = structuredClone(init)
    else {
      const { profile } = HALLS[init]
      const layout = defaultLayout(init, profile)
      const n = layout.devices.length
      this.s = {
        t: 0,
        rng: 20240611 + init * 7919,
        T: new Float64Array(N).fill(24),
        phi: new Float64Array(N),
        layout,
        serverT: new Float64Array(n).fill(32),
        util: new Float64Array(n).fill(0.5),
        noise: new Float64Array(n),
        supplyT: new Float64Array(CRACS.length).fill(19),
        fan: new Float64Array(CRACS.length).fill(FAN[profile]),
        floorT: new Float64Array(CRACS.length).fill(20),
        dew: 10,
        controls: defaultControls(profile),
        surges: [],
        utilHist: [],
        lastHist: -Infinity,
      }
    }
    this.indexLayout()
    this.applyLoad()
    this.updateInlets()
    this.supplyGoal.set(this.s.supplyT)
  }

  /** 실장 변경. 남아 있는 장비의 열 상태는 id로 이어받는다. */
  setLayout(layout: Layout) {
    const s = this.s
    const old = new Map(s.layout.devices.map((d, i) => [d.id, i]))
    const carry = (a: Float64Array, init: number) =>
      Float64Array.from(layout.devices, (d) => {
        const i = old.get(d.id)
        return i === undefined ? init : a[i]
      })
    s.serverT = carry(s.serverT, 25)
    s.util = carry(s.util, 0.5)
    s.noise = carry(s.noise, 0)
    s.layout = structuredClone(layout)
    this.indexLayout()
    this.applyLoad()
    this.updateInlets()
  }

  private indexLayout() {
    const { layout } = this.s
    const n = layout.devices.length
    this.serverP = new Float64Array(n)
    this.serverQ = new Float64Array(n)
    this.spans = layout.devices.map((d) =>
      levelShares(d.u, spec(d).u).map(([l, f]) => ({ k: d.rack * RACK_LEVELS + l, f })),
    )
    const per = RACK_U / RACK_LEVELS
    for (let r = 0; r < NR; r++) {
      const open = new Float64Array(RACK_LEVELS)
      let total = 0
      occupancy(layout, r).forEach((used, u) => {
        if (used) return
        for (const [l, f] of levelShares(u + 1, 1)) open[l] += f / per
        total += 1 / RACK_U
      })
      for (let l = 0; l < RACK_LEVELS; l++)
        this.leak[r * RACK_LEVELS + l] = 0.02 + (layout.blanking[r] ? 0 : 0.1 * open[l] + 0.08 * total)
    }
    this.deviceLeak = Float64Array.from(this.spans, (sp) => sp.reduce((a, { k, f }) => a + f * this.leak[k], 0))
    this.spanAt = new Int32Array(n + 1)
    this.spans.forEach((sp, i) => (this.spanAt[i + 1] = this.spanAt[i] + sp.length))
    const flat = this.spans.flat()
    this.spanK = Int32Array.from(flat, (x) => x.k)
    // 랙 내부 재순환을 뺀, 실내와 실제로 주고받는 비율
    this.spanF = Float64Array.from(flat, (x) => x.f * (1 - this.leak[x.k]))
  }

  private rand() {
    // mulberry32: 상태를 저장할 수 있어 재현·복제가 가능하다
    this.s.rng = (this.s.rng + 0x6d2b79f5) | 0
    let t = Math.imul(this.s.rng ^ (this.s.rng >>> 15), 1 | this.s.rng)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }

  // ── 가상 워크로드 ─────────────────────────────────────────
  private updateWorkload(dt: number) {
    const s = this.s
    const hour = (s.t / 3600) % 24
    const diurnal = 0.14 * Math.cos(((hour - 14.5) / 24) * 2 * Math.PI)
    const k = Math.exp(-dt / 1500)
    const sd = 0.07 * Math.sqrt(1 - k * k)
    s.surges = s.surges.filter((e) => s.t < e.end + e.ramp)
    for (let i = 0; i < s.util.length; i++) {
      s.noise[i] = s.noise[i] * k + sd * (this.rand() + this.rand() + this.rand() - 1.5) * 2
      s.util[i] = clamp(0.42 + 0.2 * hash(i + 77) + diurnal + s.noise[i], 0.05, 1)
    }
    for (const e of s.surges) {
      const f = clamp(Math.min((s.t - e.start) / e.ramp, (e.end + e.ramp - s.t) / e.ramp), 0, 1)
      s.layout.devices.forEach((d, i) => {
        if (e.racks.includes(d.rack)) s.util[i] = Math.max(s.util[i], s.util[i] + (e.util - s.util[i]) * f)
      })
    }
    s.dew += (s.controls.dewpoint + 0.8 * Math.sin(s.t / 5200) - s.dew) * (1 - Math.exp(-dt / 900))
    if (s.t - s.lastHist >= 60) {
      s.utilHist.push(this.rackUtil())
      if (s.utilHist.length > UTIL_HISTORY) s.utilHist.shift()
      s.lastHist = s.t
    }
  }

  rackUtil() {
    const u = new Float64Array(NR)
    const n = new Float64Array(NR)
    this.s.layout.devices.forEach((d, i) => {
      u[d.rack] += this.s.util[i]
      n[d.rack]++
    })
    return u.map((v, r) => (n[r] ? v / n[r] : 0))
  }

  /** 사용률 → 서버 전력·풍량 */
  applyLoad() {
    const { util, controls, layout } = this.s
    this.levelQ.fill(0)
    layout.devices.forEach((d, i) => {
      const sp = spec(d)
      const load = controls.rackLoad[d.rack]
      this.serverP[i] = sp.kw * (0.35 + 0.65 * util[i]) * load
      this.serverQ[i] = (sp.kw / (RHO_CP * sp.designDt)) * (0.6 + 0.4 * util[i]) * Math.max(0.3, load)
      for (const { k, f } of this.spans[i]) this.levelQ[k] += this.serverQ[i] * f
    })
  }

  cracFlow(c: number) {
    return CRACS[c].maxFlow * this.s.fan[c]
  }
  /** 송풍기는 설정 풍량까지 일정한 빠르기로 가감속한다 */
  private rampFans(dt: number) {
    const { fan, controls } = this.s
    controls.cracs.forEach((k, c) => {
      const d = (k.on ? k.fan : 0) - fan[c]
      fan[c] = Math.abs(d) <= dt / FAN_RAMP ? (k.on ? k.fan : 0) : fan[c] + (Math.sign(d) * dt) / FAN_RAMP
    })
  }

  // ── 기류 ─────────────────────────────────────────────────
  private buildSources() {
    this.src.fill(0)
    this.sink.fill(0)
    for (let k = 0; k < this.levelQ.length; k++) {
      const q = this.levelQ[k] * (1 - this.leak[k])
      this.sink[inletCell[k]] += q
      this.src[outletCell[k]] += q
    }
    for (let c = 0; c < CRACS.length; c++) {
      const q = this.cracFlow(c)
      for (const i of returnCells[c]) this.sink[i] += q / returnCells[c].length
      for (let t = 0; t < tileCells.length; t++) this.src[tileCells[t]] += q * plenum[c][t]
    }
  }

  /**
   * 칸 중심의 풍속(m/s, 칸마다 x·y·z). 격자면 유량에 타일·랙·CRAC을 드나드는 유량을 더해 평균한다.
   * 랙과 CRAC 안쪽 칸에는 통과 풍속을 채워 기류 표시가 끊기지 않게 한다.
   */
  velocity() {
    const area = [DY * DZ, DX * DZ, DX * DY]
    const v = new Float32Array(N * 3)
    for (let a = 0; a < 3; a++)
      for (let i = 0; i < N; i++) {
        const lo = i >= STRIDE[a] ? this.flux[a][i - STRIDE[a]] : 0
        v[i * 3 + a] = (lo + this.flux[a][i]) / 2 / area[a]
      }
    for (const r of RACKS)
      for (let y = 0; y < RACK_LEVELS; y++) {
        const k = r.index * RACK_LEVELS + y
        const u = (-r.row.facing * this.levelQ[k] * (1 - this.leak[k])) / area[2]
        v[inletCell[k] * 3 + 2] += u / 2
        v[outletCell[k] * 3 + 2] += u / 2
        for (let d = 0; d < 2; d++) v[idx(r.x, y, r.row.z + d) * 3 + 2] = u
      }
    CRACS.forEach((_, n) => {
      const u = -this.cracFlow(n) / returnCells[n].length / area[1]
      for (const i of returnCells[n]) {
        v[i * 3 + 1] += u / 2
        for (let y = 1; y <= RACK_LEVELS; y++) v[(i - y * NX) * 3 + 1] = u
      }
      for (let t = 0; t < tileCells.length; t++) v[tileCells[t] * 3 + 1] += (this.cracFlow(n) * plenum[n][t]) / area[1] / 2
    })
    return v
  }

  solveFlow(force = false) {
    this.buildSources()
    const b = new Float64Array(N)
    let sum = 0
    for (let i = 0; i < N; i++)
      if (!solid[i]) {
        b[i] = this.src[i] - this.sink[i]
        sum += b[i]
      }
    const containment = this.s.controls.containment
    if (!force && this.solvedS && this.solvedContainment === containment) {
      // 풍량이 거의 그대로면 직전 유동장을 재사용한다
      let diff = 0
      for (let i = 0; i < N; i++) diff += Math.abs(b[i] - this.solvedS[i])
      if (diff < 0.004 * CRACS.length * CRACS[0].maxFlow) return
    }
    for (let i = 0; i < N; i++) if (!solid[i]) b[i] -= sum / M
    const g = containment ? FACES.contained : FACES.open
    const { adj, w, diag } = containment ? STENCIL.contained : STENCIL.open
    const phi = this.s.phi
    const x = Float64Array.from(open, (i) => phi[i])
    const r = new Float64Array(M)
    const p = new Float64Array(M)
    const ap = new Float64Array(M)
    const apply = (v: Float64Array) => {
      let dot = 0
      for (let m = 0, o = 0; m < M; m++, o += 6) {
        const q =
          diag[m] * v[m] -
          w[o] * v[adj[o]] - w[o + 1] * v[adj[o + 1]] - w[o + 2] * v[adj[o + 2]] -
          w[o + 3] * v[adj[o + 3]] - w[o + 4] * v[adj[o + 4]] - w[o + 5] * v[adj[o + 5]]
        ap[m] = q
        dot += q * v[m]
      }
      return dot
    }
    apply(x)
    let rz = 0
    for (let m = 0; m < M; m++) {
      r[m] = b[open[m]] - ap[m]
      p[m] = r[m] / diag[m]
      rz += r[m] * p[m]
    }
    for (let it = 0; it < 800 && rz > 0; it++) {
      const alpha = rz / apply(p)
      let next = 0
      let res = 0
      for (let m = 0; m < M; m++) {
        x[m] += alpha * p[m]
        const v = (r[m] -= alpha * ap[m])
        next += (v * v) / diag[m]
        if (v > res) res = v
        else if (-v > res) res = -v
      }
      if (res < 2e-5) break
      const beta = next / rz
      rz = next
      for (let m = 0; m < M; m++) p[m] = r[m] / diag[m] + beta * p[m]
    }
    for (let m = 0; m < M; m++) phi[open[m]] = x[m]
    for (let a = 0; a < 3; a++)
      for (let i = 0, n = N - STRIDE[a]; i < n; i++)
        this.flux[a][i] = g[a][i] * (phi[i] - phi[i + STRIDE[a]])
    for (let m = 0; m < M; m++) {
      const i = open[m]
      let sum = 0
      for (let a = 0; a < 3; a++) {
        const st = STRIDE[a]
        const hi = g[a][i] > 0 ? Math.max(0, -this.flux[a][i]) + MIX * g[a][i] : 0
        const gl = i >= st ? g[a][i - st] : 0
        const lo = gl > 0 ? Math.max(0, this.flux[a][i - st]) + MIX * gl : 0
        this.coef[m * 6 + a * 2] = hi
        this.coef[m * 6 + a * 2 + 1] = lo
        sum += hi + lo
      }
      this.coefSum[m] = sum
    }
    this.solvedS = new Float64Array(N)
    for (let i = 0; i < N; i++) if (!solid[i]) this.solvedS[i] = this.src[i] - this.sink[i]
    this.solvedContainment = containment
  }

  // ── 온도 ─────────────────────────────────────────────────
  /** dt = Infinity 이면 정상상태를 푼다. 반환값은 마지막 반복의 최대 변화량. */
  private solveTemperature(dt: number, sweeps: number, tol: number) {
    const s = this.s
    const T = s.T
    const server0 = s.serverT.slice()
    const supply0 = s.supplyT.slice()
    const floor0 = s.floorT.slice()
    const inertia = (ROOM_MASS * VOL) / dt
    const { adj } = s.controls.containment ? STENCIL.contained : STENCIL.open
    const { coef, coefSum, src, srcHeat, spanAt, spanK, spanF } = this
    // 랙 내부·막힌 칸을 뺀 배열에서 반복하고 끝에 되돌려 쓴다
    const x = Float64Array.from(open, (i) => T[i])
    const x0 = x.slice()
    const aS = dt / SERVER_TAU
    const aC = dt / CRAC_TAU
    const lag = (old: number, target: number, a: number) =>
      a === Infinity ? target : (old + a * target) / (1 + a)

    let delta = 0
    for (let sweep = 0; sweep < sweeps; sweep++) {
      this.srcHeat.fill(0)
      for (const i of panelCells) srcHeat[i] += PANEL_HEAT / RHO_CP / panelCells.length
      // 서버: 흡기 → 배기
      for (let i = 0, n = this.spans.length; i < n; i++) {
        const q = this.serverQ[i]
        let tin = 0
        for (let j = spanAt[i]; j < spanAt[i + 1]; j++) tin += spanF[j] * x[inletOpen[spanK[j]]]
        // 내부 재순환을 소거한 정상 배기온도
        const target = (tin + this.serverP[i] / (RHO_CP * q)) / (1 - this.deviceLeak[i])
        const ts = lag(server0[i], target, aS)
        s.serverT[i] = ts
        for (let j = spanAt[i]; j < spanAt[i + 1]; j++) srcHeat[outletCell[spanK[j]]] += q * spanF[j] * ts
      }
      // CRAC: 환기 → 급기
      for (let c = 0; c < CRACS.length; c++) {
        const q = this.cracFlow(c)
        const cells = returnCells[c]
        let ret = 0
        for (const i of cells) ret += x[toOpen[i]] / cells.length
        this.returnT[c] = ret
        if (q === 0) {
          this.supplyGoal[c] = ret
          s.supplyT[c] = lag(supply0[c], ret, aC)
          continue
        }
        const floor = ret - CRACS[c].capacityKw / (RHO_CP * q)
        this.supplyGoal[c] = Math.min(ret, Math.max(s.controls.cracs[c].setpoint, floor))
        s.supplyT[c] = lag(supply0[c], this.supplyGoal[c], aC)
        // 바닥 구조물이 급기의 변화를 일부 붙잡았다가 몇 시간에 걸쳐 따라온다
        const touch = 1 - Math.exp(-FLOOR_UA / (RHO_CP * q))
        s.floorT[c] = lag(floor0[c], s.supplyT[c], (dt * RHO_CP * q * touch) / FLOOR_C)
        const out = s.supplyT[c] + touch * (s.floorT[c] - s.supplyT[c])
        for (let t = 0; t < tileCells.length; t++) this.srcHeat[tileCells[t]] += q * plenum[c][t] * out
      }
      delta = 0
      const back = sweep % 2 === 1
      for (let n = 0; n < M; n++) {
        const m = back ? M - 1 - n : n
        const i = open[m]
        const o = m * 6
        const v =
          (inertia * x0[m] + srcHeat[i] +
            coef[o] * x[adj[o]] + coef[o + 1] * x[adj[o + 1]] + coef[o + 2] * x[adj[o + 2]] +
            coef[o + 3] * x[adj[o + 3]] + coef[o + 4] * x[adj[o + 4]] + coef[o + 5] * x[adj[o + 5]]) /
          (inertia + src[i] + coefSum[m])
        const d = Math.abs(v - x[m])
        if (d > delta) delta = d
        x[m] = v
      }
      if (delta < tol) break
    }
    for (let m = 0; m < M; m++) T[open[m]] = x[m]
    this.updateInlets()
    return delta
  }

  private updateInlets() {
    const { T, serverT } = this.s
    const ex = new Float64Array(this.inletT.length)
    this.spans.forEach((sp, i) => {
      for (const { k, f } of sp) ex[k] += serverT[i] * this.serverQ[i] * f
    })
    for (let k = 0; k < this.inletT.length; k++) {
      const air = T[inletCell[k]]
      // 장비가 없는 층은 랙 앞 공기 온도를 그대로 쓴다
      this.inletT[k] = this.levelQ[k] > 0 ? (1 - this.leak[k]) * air + this.leak[k] * (ex[k] / this.levelQ[k]) : air
    }
  }

  /** 장비별 흡기 온도 */
  deviceInlet() {
    return Float64Array.from(this.spans, (sp) => sp.reduce((a, { k, f }) => a + f * this.inletT[k], 0))
  }

  // ── 구동 ─────────────────────────────────────────────────
  /** 가상 워크로드를 진행시키며 dt초 전진 */
  step(dt: number) {
    this.s.t += dt
    this.updateWorkload(dt)
    this.applyLoad()
    this.rampFans(dt)
    this.solveFlow()
    this.solveTemperature(dt, 60, 2e-3)
  }

  /** 현재 부하를 고정한 채(또는 외부에서 정한 사용률로) 전진. 예측용. */
  stepFixedLoad(dt: number) {
    this.s.t += dt
    this.applyLoad()
    this.rampFans(dt)
    this.solveFlow()
    this.solveTemperature(dt, 60, 2e-3)
  }

  /** 현재 부하·설정에서의 정상상태 */
  solveSteady(tol = 1e-3) {
    this.applyLoad()
    this.rampFans(Infinity)
    this.solveFlow(true)
    return this.solveTemperature(Infinity, 4000, tol)
  }

  // ── 지표 ─────────────────────────────────────────────────
  rackPower() {
    const p = new Float64Array(NR)
    this.s.layout.devices.forEach((d, i) => (p[d.rack] += this.serverP[i]))
    return p
  }
  rackMaxInlet() {
    const m = new Float64Array(NR).fill(-Infinity)
    for (let k = 0; k < this.inletT.length; k++) {
      const r = (k / RACK_LEVELS) | 0
      if (this.inletT[k] > m[r]) m[r] = this.inletT[k]
    }
    return m
  }
  cracHeat(c: number) {
    return Math.max(0, this.cracFlow(c) * RHO_CP * (this.returnT[c] - this.s.supplyT[c]))
  }
  outdoorT() {
    const hour = (this.s.t / 3600) % 24
    return this.s.controls.outdoorBase + 5 * Math.cos(((hour - 15) / 24) * 2 * Math.PI)
  }
  energy(): Energy {
    let it = 0
    for (const p of this.serverP) it += p
    let fans = 0
    let chiller = 0
    const outdoor = this.outdoorT()
    for (let c = 0; c < CRACS.length; c++) {
      const fan = CRACS[c].maxFanKw * this.s.fan[c] ** 3
      const cop = clamp(4 * (1 + 0.03 * (this.s.supplyT[c] - 18)) * (1 - 0.012 * (outdoor - 20)), 2, 8)
      fans += fan
      chiller += (this.cracHeat(c) + fan) / cop
    }
    const losses = it * 0.05 + 3 // UPS·배전 손실 + 조명
    const cooling = fans + chiller
    const total = it + cooling + losses
    return { it, chiller, fans, losses, cooling, total, pue: total / it }
  }
  /** 흡기 측정점 중 ASHRAE 권장 범위 안에 있는 비율 */
  compliance() {
    let ok = 0
    for (const t of this.inletT) if (t >= LIMITS.recLow && t <= LIMITS.recHigh) ok++
    return ok / this.inletT.length
  }
}
