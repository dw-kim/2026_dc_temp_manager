/** 엔진 상태를 복제해 수행하는 분석: 예측, 냉각 최적화, 실장 가이드. 실시간 상태는 건드리지 않는다. */
import { CATALOG, RACK_U, checkFit, freeSlots, occupancy, spec, uLabel, type Device, type EquipType, type Layout } from '../model/equipment'
import { CRACS, NR, RACKS, RACK_LEVELS } from '../model/layout'
import { ThermalEngine, clamp, type Controls, type Energy, type EngineState } from './engine'

export type Progress = (done: number, label: string) => void

export interface FieldResult {
  T: Float32Array
  inletT: Float32Array
  rackMax: Float32Array
  deviceT: Float32Array
  rackKw: Float32Array
  layout: Layout
  maxInlet: number
  hottest: number
  compliance: number
  energy: Energy
}

const argmax = (a: ArrayLike<number>) => {
  let m = 0
  for (let i = 1; i < a.length; i++) if (a[i] > a[m]) m = i
  return m
}

function collect(e: ThermalEngine): FieldResult {
  const rackMax = e.rackMaxInlet()
  const hottest = argmax(rackMax)
  return {
    T: Float32Array.from(e.s.T),
    inletT: Float32Array.from(e.inletT),
    rackMax: Float32Array.from(rackMax),
    deviceT: Float32Array.from(e.s.serverT),
    rackKw: Float32Array.from(e.rackPower()),
    layout: structuredClone(e.s.layout),
    maxInlet: rackMax[hottest],
    hottest,
    compliance: e.compliance(),
    energy: e.energy(),
  }
}

export interface Scenario {
  controls?: Controls
  layout?: Layout
  /** 지정하면 모든 장비가 이 사용률로 돈다고 가정 */
  planUtil?: number
}

function prepare(state: EngineState, sc: Scenario) {
  const e = new ThermalEngine(state)
  if (sc.controls) e.s.controls = structuredClone(sc.controls)
  if (sc.layout) e.setLayout(sc.layout)
  if (sc.planUtil !== undefined) e.s.util.fill(sc.planUtil)
  return e
}

export function evaluate(state: EngineState, sc: Scenario): FieldResult {
  const e = prepare(state, sc)
  e.solveSteady(1e-4)
  return collect(e)
}

// ── 온도 예측 ────────────────────────────────────────────────
export interface Forecast {
  from: number
  stepMin: number
  /** [시점][랙] 최고 흡기온도. 0번은 현재. */
  rackMax: Float32Array[]
}

/** 최근 10분의 부하 추세를 감쇠 연장하고, 그 부하로 엔진을 앞으로 돌린다. */
export function forecast(state: EngineState, minutes = 30): Forecast {
  const e = new ThermalEngine(state)
  const hist = state.utilHist
  const slope = new Float64Array(NR)
  if (hist.length >= 4) {
    const span = hist.length - 1
    for (let r = 0; r < NR; r++) {
      const s = (hist[span][r] - hist[0][r]) / span
      // 평상시 잡음은 추세로 보지 않는다
      slope[r] = Math.abs(s * span) > 0.06 ? s : 0
    }
  }
  const base = e.s.util.slice()
  const TAU = 12
  const out = [Float32Array.from(e.rackMaxInlet())]
  for (let m = 1; m <= minutes; m++) {
    const g = TAU * (1 - Math.exp(-m / TAU))
    e.s.layout.devices.forEach((d, i) => (e.s.util[i] = clamp(base[i] + slope[d.rack] * g, 0.05, 1)))
    e.stepFixedLoad(60)
    out.push(Float32Array.from(e.rackMaxInlet()))
  }
  return { from: state.t, stepMin: 1, rackMax: out }
}

// ── 냉각 최적화 ──────────────────────────────────────────────
export interface CoolingPlan {
  limit: number
  current: FieldResult
  best: FieldResult
  controls: Controls
  feasible: boolean
  evaluated: number
}

export function optimizeCooling(state: EngineState, limit: number, progress?: Progress): CoolingPlan {
  const base = state.controls
  const e = new ThermalEngine(state)
  let evaluated = 0
  const run = (setpoint: number, fans: number[]) => {
    e.s.controls = { ...base, cracs: base.cracs.map((c, i) => ({ ...c, setpoint, fan: fans[i] })) }
    e.solveSteady(3e-4)
    evaluated++
    return { setpoint, fans, max: Math.max(...e.rackMaxInlet()), kw: e.energy().cooling }
  }
  type Cand = ReturnType<typeof run>
  // 제약을 만족하면 냉방전력이 작은 쪽, 아니면 온도가 낮은 쪽
  const better = (a: Cand, b: Cand | null) => {
    if (!b) return true
    const fa = a.max <= limit
    const fb = b.max <= limit
    if (fa !== fb) return fa
    return fa ? a.kw < b.kw - 0.02 : a.max < b.max - 0.01
  }
  // 급기온도를 올리면 실내 전체가 거의 같은 폭으로 오르므로, 한 번 풀어 허용 상승폭을 바로 얻는다
  const fit = (fans: number[], guess: number) => {
    const probe = run(guess, fans)
    const sp = clamp(Math.floor((guess + limit - probe.max) * 2) / 2, 18, 25)
    return sp === guess ? probe : run(sp, fans)
  }
  let best: Cand | null = null
  for (let f = 0.4; f <= 1.001; f += 0.05) {
    const c = fit(CRACS.map(() => +f.toFixed(2)), best?.setpoint ?? 20)
    if (better(c, best)) best = c
    progress?.((f - 0.4) / 1.2, '풍량·급기온도 탐색')
  }
  // 큰 폭으로 한 바퀴, 작은 폭으로 한 바퀴
  const rounds = [0.1, 0.05]
  rounds.forEach((size, round) => {
    for (let c = 0; c < CRACS.length; c++) {
      if (!base.cracs[c].on) continue
      for (const d of [-size, size]) {
        const fans = best!.fans.slice()
        fans[c] = +clamp(fans[c] + d, 0.3, 1).toFixed(2)
        if (fans[c] === best!.fans[c]) continue
        const cand = fit(fans, best!.setpoint)
        if (better(cand, best)) {
          best = cand
          break
        }
      }
      progress?.(0.5 + (round + (c + 1) / CRACS.length) / (2 * rounds.length), 'CRAC별 풍량 조정')
    }
  })
  const controls: Controls = {
    ...structuredClone(base),
    cracs: base.cracs.map((c, i) => ({ ...c, setpoint: best!.setpoint, fan: best!.fans[i] })),
  }
  const result = evaluate(state, { controls })
  return { limit, current: evaluate(state, {}), best: result, controls, feasible: result.maxInlet <= limit + 0.05, evaluated }
}

// ── 실장 가이드 ──────────────────────────────────────────────
/**
 * 낮을수록 좋다. 최고온도를 우선하되, 24°C를 넘는 랙이 여럿 생기는 배치와
 * 발열이 큰 장비가 더운 공기를 마시는 배치에도 벌점을 준다.
 */
const score = (rackMax: ArrayLike<number>, devices: Device[], inlet: ArrayLike<number>) => {
  let hotLoad = 0
  devices.forEach((d, i) => (hotLoad += spec(d).kw * Math.max(0, inlet[i] - 24)))
  let m = -Infinity
  let excess = 0
  for (let r = 0; r < rackMax.length; r++) {
    m = Math.max(m, rackMax[r])
    excess += Math.max(0, rackMax[r] - 24)
  }
  return m + 0.05 * excess + 0.02 * hotLoad
}

/** 여러 실장안을 같은 조건에서 빠르게 비교한다. 직전 해를 초기값으로 재사용. */
class LayoutEvaluator {
  private e: ThermalEngine
  private T: Float64Array
  private phi: Float64Array
  count = 0
  constructor(state: EngineState, private util: number) {
    this.e = prepare(state, { planUtil: util })
    this.e.solveSteady(1e-4)
    this.T = this.e.s.T.slice()
    this.phi = this.e.s.phi.slice()
  }
  run(layout: Layout) {
    const { e } = this
    e.s.T.set(this.T)
    e.s.phi.set(this.phi)
    e.setLayout(layout)
    e.s.util.fill(this.util)
    e.solveSteady(3e-4)
    this.count++
    const rackMax = e.rackMaxInlet()
    return {
      rackMax,
      score: score(rackMax, layout.devices, e.deviceInlet()),
      max: Math.max(...rackMax),
      deviceT: e.s.serverT.slice(),
    }
  }
}

export interface PlacementOption {
  rack: number
  u: number
  /** 배치 후 해당 랙 / 홀 최고 흡기온도 */
  rackInlet: number
  roomMax: number
  /** 이 장비를 넣어서 나빠지는 정도. 홀끼리도 비교할 수 있도록 배치 전과의 차이로 잰다. */
  cost: number
  reasons: string[]
}
export interface PlacementPlan {
  type: EquipType
  planUtil: number
  before: FieldResult
  /** 수량만큼의 순차 배치안 */
  picks: PlacementOption[]
  /** 첫 번째 장비에 대한 순위 */
  ranking: PlacementOption[]
  worst: PlacementOption | null
  /** 첫 장비를 각 랙에 넣었을 때 그 랙의 최고 흡기온도. 비교하지 않은 랙은 NaN. */
  rackIfPlaced: Float32Array
  evaluated: number
}

function reasonsFor(layout: Layout, type: EquipType, o: PlacementOption, beforeMax: ArrayLike<number>, roomBefore: number) {
  const r: string[] = []
  const kw = layout.devices.reduce((a, d) => a + (d.rack === o.rack ? spec(d).kw : 0), 0)
  r.push(`배치 후 랙 정격 ${(kw + CATALOG[type].kw).toFixed(1)}kW`)
  if (beforeMax[o.rack] < 23) r.push(`현재 흡기 ${beforeMax[o.rack].toFixed(1)}°C로 여유`)
  else if (beforeMax[o.rack] > 26) r.push(`이미 흡기 ${beforeMax[o.rack].toFixed(1)}°C로 높음`)
  if (o.u + CATALOG[type].u - 1 <= RACK_U / 2) r.push('냉기가 먼저 닿는 하단')
  else if (o.u > RACK_U * 0.6) r.push('더운 공기가 넘어오는 상단')
  const d = o.roomMax - roomBefore
  r.push(Math.abs(d) < 0.1 ? '홀 최고온도 영향 없음' : `홀 최고온도 ${d > 0 ? '+' : ''}${d.toFixed(1)}°C`)
  return r
}

/** 1차 비교에 올릴 랙 수: 첫 장비 / 그다음 장비 */
const SCREEN = [40, 14]

export function recommendPlacement(
  state: EngineState, type: EquipType, qty: number, planUtil: number,
  /** 장비가 하나도 없는 랙도 후보에 넣을지 */
  useEmpty = true,
  /** 이 랙들만 후보로 삼는다. 없으면 홀의 모든 랙 */
  only?: number[] | null,
  progress?: Progress,
): PlacementPlan {
  const ev = new LayoutEvaluator(state, planUtil)
  const start = structuredClone(state.layout)
  let layout = start
  const picks: PlacementOption[] = []
  let ranking: PlacementOption[] = []
  let worst: PlacementOption | null = null
  const rackIfPlaced = new Float32Array(NR).fill(NaN)

  for (let n = 0; n < qty; n++) {
    const base = ev.run(layout)
    // 홀 전체 영향에 더해, 장비가 들어갈 랙 자체의 흡기온도도 본다
    const tryAt = (rack: number, u: number): PlacementOption => {
      const res = ev.run({ ...layout, devices: [...layout.devices, { id: '__new', type, rack, u }] })
      return { rack, u, rackInlet: res.rackMax[rack], roomMax: res.max, cost: res.score - base.score + 0.3 * res.rackMax[rack], reasons: [] }
    }
    // 1차: 현재 흡기온도와 전력으로 추린 랙의 가장 낮은 빈자리, 2차: 상위 랙의 높이별 자리
    const kw = new Float64Array(NR)
    for (const d of layout.devices) kw[d.rack] += spec(d).kw
    const fits = RACKS.filter((r) => (!only || only.includes(r.index)) && (useEmpty || kw[r.index] > 0) && freeSlots(layout, type, r.index).length)
      .map((r) => r.index)
      .sort((a, b) => base.rackMax[a] + 0.15 * kw[a] - base.rackMax[b] - 0.15 * kw[b])
    const screened = fits.slice(0, SCREEN[Math.min(n, 1)])
    // 피해야 할 자리를 보여주기 위해 가장 불리한 랙도 하나 계산한다
    if (n === 0 && fits.length > screened.length) screened.push(fits[fits.length - 1])
    const first: PlacementOption[] = screened.map((rack, i) => {
      progress?.((n + (0.7 * i) / screened.length) / qty, `${n + 1}/${qty}번째 장비: 랙 비교`)
      return tryAt(rack, freeSlots(layout, type, rack)[0])
    })
    if (!first.length) break
    first.sort((a, b) => a.cost - b.cost)
    const all = [...first]
    for (const f of first.slice(0, 6)) {
      const slots = freeSlots(layout, type, f.rack)
      const seen = new Set([Math.floor(((f.u - 1) / RACK_U) * RACK_LEVELS)])
      for (const u of slots) {
        const level = Math.floor(((u - 1) / RACK_U) * RACK_LEVELS)
        if (seen.has(level)) continue
        seen.add(level)
        all.push(tryAt(f.rack, u))
      }
    }
    // 랙별 최선 위치만 남긴다. 차이가 0.02 미만이면 해당 랙 흡기온도가 낮은 쪽.
    const order = (a: PlacementOption, b: PlacementOption) =>
      Math.round(a.cost / 0.02) - Math.round(b.cost / 0.02) || a.rackInlet - b.rackInlet
    all.sort(order)
    const perRack = all.filter((o, i) => all.findIndex((p) => p.rack === o.rack) === i)
    for (const o of perRack) o.reasons = reasonsFor(layout, type, o, base.rackMax, base.max)
    if (n === 0) {
      ranking = perRack.slice(0, 5)
      worst = perRack.length > 5 ? perRack[perRack.length - 1] : null
      for (const o of perRack) rackIfPlaced[o.rack] = o.rackInlet
    }
    const pick = perRack[0]
    picks.push(pick)
    layout = addDevices(layout, type, [pick])
  }
  return {
    type, planUtil, picks, ranking, worst, rackIfPlaced,
    before: evaluate(state, { planUtil }),
    evaluated: ev.count,
  }
}

/** 빈자리에 차례로 추가한다. 그사이 실장이 바뀌어 들어갈 수 없는 자리는 건너뛴다. */
export function addDevices(layout: Layout, type: EquipType, at: { rack: number; u: number }[]): Layout {
  return at.reduce(
    (l, { rack, u }) => (checkFit(l, type, rack, u) ? l : { ...l, devices: [...l.devices, newDevice(l, type, rack, u)] }),
    layout,
  )
}

export function newDevice(layout: Layout, type: EquipType, rack: number, u: number): Device {
  const last = layout.devices.reduce((m, d) => Math.max(m, parseInt(d.id.slice(3), 10) || 0), 0)
  return { id: `EQ-${String(last + 1).padStart(4, '0')}`, type, rack, u }
}

export type LayoutAction =
  | { kind: 'blank'; rack: number }
  | { kind: 'move'; device: string; type: EquipType; fromRack: number; fromU: number; toRack: number; toU: number }

export interface LayoutStep {
  action: LayoutAction
  text: string
  roomMax: number
  gain: number
  /** 옮긴 장비의 온도 [전, 후] */
  deviceT?: [number, number]
}
export interface LayoutPlan {
  planUtil: number
  before: FieldResult
  after: FieldResult
  steps: LayoutStep[]
  evaluated: number
}

export function applyAction(layout: Layout, a: LayoutAction): Layout {
  if (a.kind === 'blank') return { ...layout, blanking: layout.blanking.map((b, r) => b || r === a.rack) }
  return {
    ...layout,
    devices: layout.devices.map((d) => (d.id === a.device ? { ...d, rack: a.toRack, u: a.toU } : d)),
  }
}

const describe = (a: LayoutAction) =>
  a.kind === 'blank'
    ? `${RACKS[a.rack].id} 빈 U에 블랭킹 패널 설치`
    : `${a.device} (${CATALOG[a.type].name}) ${RACKS[a.fromRack].id} ${uLabel(a.fromU, CATALOG[a.type].u)} → ${RACKS[a.toRack].id} ${uLabel(a.toU, CATALOG[a.type].u)} 이동`

/** 가장 뜨거운 랙부터, 효과가 큰 작업을 하나씩 고르는 탐욕적 탐색 */
export function optimizeLayout(state: EngineState, maxSteps: number, planUtil: number, progress?: Progress): LayoutPlan {
  const ev = new LayoutEvaluator(state, planUtil)
  let layout = structuredClone(state.layout)
  let cur = ev.run(layout)
  const steps: LayoutStep[] = []
  for (let n = 0; n < maxSteps; n++) {
    progress?.(n / maxSteps, `${n + 1}번째 작업 탐색`)
    const byHeat = RACKS.map((r) => r.index).sort((a, b) => cur.rackMax[b] - cur.rackMax[a])
    const actions: LayoutAction[] = byHeat
      .filter((r) => !layout.blanking[r] && occupancy(layout, r).includes(false))
      .slice(0, 4)
      .map((rack) => ({ kind: 'blank', rack }))
    const cool = byHeat.slice().reverse()
    for (const r of byHeat.slice(0, 2)) {
      const seen = new Set<EquipType>()
      const heavy = layout.devices
        .filter((d) => d.rack === r && d.type !== 'switch')
        .sort((a, b) => spec(b).kw - spec(a).kw || b.u - a.u)
        .filter((d) => !seen.has(d.type) && seen.add(d.type))
        .slice(0, 2)
      for (const d of heavy) {
        const move = (toRack: number) => {
          const u = freeSlots(layout, d.type, toRack, d.id)[0]
          if (u === undefined || (toRack === r && u >= d.u)) return false
          actions.push({ kind: 'move', device: d.id, type: d.type, fromRack: r, fromU: d.u, toRack, toU: u })
          return true
        }
        move(r)
        let k = 0
        for (const c of cool) {
          if (c !== r && move(c)) k++
          if (k >= 14) break
        }
      }
    }
    let best: { a: LayoutAction; res: typeof cur; value: number } | null = null
    for (let i = 0; i < actions.length; i++) {
      const a = actions[i]
      const res = ev.run(applyAction(layout, a))
      // 패널 설치는 무중단 작업이므로 효과가 이동의 절반만 돼도 먼저 권한다
      const value = (cur.score - res.score) * (a.kind === 'blank' ? 2 : 1)
      if (!best || value > best.value) best = { a, res, value }
      if (i % 5 === 0) progress?.((n + i / actions.length) / maxSteps, `${n + 1}번째 작업 탐색`)
    }
    if (!best || cur.score - best.res.score < 0.1) break
    const { a, res } = best
    const i = a.kind === 'move' ? layout.devices.findIndex((d) => d.id === a.device) : -1
    layout = applyAction(layout, a)
    steps.push({
      action: a, text: describe(a), roomMax: res.max, gain: cur.max - res.max,
      deviceT: i >= 0 ? [cur.deviceT[i], res.deviceT[i]] : undefined,
    })
    cur = best.res
  }
  return {
    planUtil, steps, evaluated: ev.count,
    before: evaluate(state, { planUtil }),
    after: evaluate(state, { planUtil, layout }),
  }
}
