import { create } from 'zustand'
import { updateAlarms, type Alarm } from './data/alarms'
import type { JobArgs, JobResult, Jobs } from './data/analysis.worker'
import { FAST, runJob } from './data/analysisClient'
import { DEFAULT_SPEED, createSimSource } from './data/simSource'
import { toHistory, type Command, type HistoryPoint, type Snapshot } from './data/source'
import type { Device, EquipType, Layout } from './model/equipment'
import { HALLS } from './model/layout'
import { addDevices, type FieldResult, type Forecast, type PlacementOption, type PlacementPlan, type Progress } from './sim/analysis'
import type { Controls } from './sim/engine'

export type Tab = 'dash' | 'site' | 'monitor' | 'twin' | 'guide' | 'predict' | 'whatif'
const HISTORY_MAX = 1440
const FORECAST_EVERY = 300 // 가상 초
export const SCORE_AT = 15 // 예측 정확도를 채점하는 시점(분)

export interface Score {
  t: number
  model: number
  persistence: number
}
export interface HallState {
  snap: Snapshot
  history: HistoryPoint[]
  alarms: Alarm[]
  forecast: Forecast | null
  scores: Score[]
}
interface AppState {
  tab: Tab
  /** 홀별 상태. 준비되기 전에는 비어 있다. */
  halls: HallState[]
  /** 시작할 때 이력 계산을 마친 홀 수 */
  loaded: number
  hall: number
  rack: number
  speed: number
  /** 3D 트윈을 열자마자 고른 랙 앞으로 갈지 */
  toRack: boolean
  /** 모니터링을 열자마자 고를 항온항습기. 없으면 -1 */
  toCrac: number
  /** 실장 가이드에서 반영해 추가한 장비. 반영 전이면 null이고, 3D에서 강조한다. */
  added: (Device & { hall: number })[] | null
  setTab(t: Tab): void
  /** 홀을 고른다. 랙을 지정하지 않으면 그 홀에서 가장 뜨거운 랙을 고른다. */
  setHall(h: number, rack?: number): void
  selectRack(r: number): void
  /** 3D 트윈에서 이 랙을 보여준다 */
  showRack(hall: number, rack: number): void
  /** 모니터링에서 이 항온항습기를 보여준다 */
  showCrac(hall: number, crac: number): void
  setSpeed(v: number): void
  /** 알람 확인. id가 없으면 해당 홀 전체 */
  ack(hall: number, id?: number): void
}

const source = createSimSource()
/** 홀마다 아직 응답이 오지 않은 명령 수와, 그동안 쌓인 마지막 설정 */
const inflight = HALLS.map(() => 0)
const queued: (Controls | null)[] = HALLS.map(() => null)
export function send(hall: number, c: Command) {
  inflight[hall]++
  source.send(hall, c)
}
/** 슬라이더를 끄는 동안 명령이 밀리지 않도록, 직전 것이 끝난 뒤 마지막 값만 보낸다 */
function sendControls(hall: number, value: Controls) {
  if (inflight[hall]) queued[hall] = value
  else send(hall, { type: 'controls', value })
}
/** 조작이 반영되기 전에 계산된 측정값이 화면의 설정을 되돌리지 않게 한다 */
const keepControls = (hall: number, snap: Snapshot): Snapshot =>
  inflight[hall] || queued[hall] ? { ...snap, controls: useApp.getState().halls[hall].snap.controls } : snap

export const hottestRack = (s: Snapshot) => s.rackMax.indexOf(Math.max(...s.rackMax))

const patch = (halls: HallState[], h: number, p: Partial<HallState>) => halls.map((x, i) => (i === h ? { ...x, ...p } : x))

export const useApp = create<AppState>((set) => ({
  tab: 'site',
  halls: [],
  loaded: 0,
  hall: 0,
  rack: 0,
  speed: DEFAULT_SPEED,
  toRack: false,
  toCrac: -1,
  added: null,
  setTab: (tab) => set({ tab }),
  setHall: (hall, rack) => set((s) => ({ hall, rack: rack ?? hottestRack(s.halls[hall].snap) })),
  selectRack: (rack) => set({ rack }),
  showRack: (hall, rack) => set({ hall, rack, tab: 'twin', toRack: true }),
  showCrac: (hall, crac) => set((s) => ({ hall, rack: hottestRack(s.halls[hall].snap), tab: 'monitor', toCrac: crac })),
  setSpeed: (speed) => {
    source.setSpeed(speed)
    set({ speed })
  },
  ack: (hall, id) =>
    set((s) => ({
      halls: patch(s.halls, hall, {
        alarms: s.halls[hall].alarms.map((a) => (id === undefined || a.id === id ? { ...a, acked: true } : a)),
      }),
    })),
}))

/** 지금 보고 있는 홀의 상태 */
export const useHall = <T,>(pick: (h: HallState) => T) => useApp((s) => pick(s.halls[s.hall]))
export const currentHall = () => {
  const s = useApp.getState()
  return s.halls[s.hall]
}

export function changeControls(edit: (c: Controls) => void) {
  const { halls, hall } = useApp.getState()
  const { snap } = halls[hall]
  const controls = structuredClone(snap.controls)
  edit(controls)
  // 연속 조작이 서로를 덮어쓰지 않도록 화면 상태에 즉시 반영한다
  useApp.setState({ halls: patch(halls, hall, { snap: { ...snap, controls } }) })
  sendControls(hall, controls)
  invalidateForecast(hall)
}

export function changeLayout(hall: number, layout: Layout) {
  send(hall, { type: 'layout', value: layout })
  invalidateForecast(hall)
}

export async function analyze<K extends keyof Jobs>(hall: number, job: K, args: JobArgs<K>, progress?: Progress): Promise<JobResult<K>> {
  return runJob(hall, job, await source.state(hall), args, progress)
}

// ── 신규 장비 배치: 여러 홀을 동시에 계산해 합친다 ────────────────
export interface SitePick extends PlacementOption {
  hall: number
}
export interface SitePlan {
  type: EquipType
  halls: { hall: number; plan: PlacementPlan; after: FieldResult; count: number }[]
  picks: SitePick[]
  ranking: SitePick[]
  worst: SitePick | null
  unplaced: number
  evaluated: number
}

export async function planPlacement(halls: number[], type: EquipType, qty: number, util: number, useEmpty: boolean, progress: Progress,
  /** 한 홀 안에서 이 랙들만 후보로 삼는다 */
  only: number[] | null = null,
): Promise<SitePlan> {
  const done = halls.map(() => 0)
  const plans = await Promise.all(
    halls.map((h, i) =>
      analyze(h, 'placement', [type, qty, util, useEmpty, only], (d, label) => {
        done[i] = d
        progress(done.reduce((a, b) => a + b, 0) / halls.length, halls.length > 1 ? `${halls.length}개 홀 동시 비교` : label)
      }),
    ),
  )
  // 홀끼리는 열적으로 독립이므로, 홀별 순차 배치안에서 비용이 작은 것부터 하나씩 가져오면 된다
  const count = halls.map(() => 0)
  const picks: SitePick[] = []
  while (picks.length < qty) {
    let best = -1
    plans.forEach((p, i) => {
      const o = p.picks[count[i]]
      if (o && (best < 0 || o.cost < plans[best].picks[count[best]].cost)) best = i
    })
    if (best < 0) break
    picks.push({ ...plans[best].picks[count[best]++], hall: halls[best] })
  }
  const tagged = (f: (p: PlacementPlan) => PlacementOption[]) => plans.flatMap((p, i) => f(p).map((o) => ({ ...o, hall: halls[i] }))).sort((a, b) => a.cost - b.cost)
  const after = await Promise.all(
    plans.map((p, i) =>
      count[i]
        ? analyze(halls[i], 'evaluate', [{ planUtil: util, layout: addDevices(p.before.layout, type, p.picks.slice(0, count[i])) }])
        : p.before,
    ),
  )
  return {
    type,
    halls: plans.map((plan, i) => ({ hall: halls[i], plan, after: after[i], count: count[i] })),
    picks,
    ranking: tagged((p) => p.ranking).slice(0, 5),
    worst: tagged((p) => (p.worst ? [p.worst] : [])).pop() ?? null,
    unplaced: qty - picks.length,
    evaluated: plans.reduce((a, p) => a + p.evaluated, 0),
  }
}

// ── 예측: 홀마다 주기적으로 실행하고, 시간이 지나면 실측과 비교해 채점 ──
const jobs = HALLS.map(() => ({ running: false, stale: false, toScore: [] as Forecast[] }))
const mae = (a: Float32Array, b: Float32Array) => a.reduce((s, v, i) => s + Math.abs(v - b[i]), 0) / a.length

/** 운전 조건이 바뀌면 이전 예측은 채점 대상에서 빼고 새로 계산한다 */
function invalidateForecast(hall: number) {
  jobs[hall].stale = true
  jobs[hall].toScore = []
}

async function refreshForecast(hall: number) {
  const j = jobs[hall]
  j.running = true
  j.stale = false
  try {
    const f = await analyze(hall, 'forecast', [30])
    if (!j.stale) {
      j.toScore.push(f)
      useApp.setState((s) => ({ halls: patch(s.halls, hall, { forecast: f }) }))
    }
  } catch (e) {
    console.error('예측 실패', e)
  } finally {
    j.running = false
  }
}

function advance(h: HallState, snap: Snapshot, hall: number): HallState {
  const last = h.history[h.history.length - 1]
  let { history, scores } = h
  if (snap.t - last.t >= 60) {
    history = [...history.slice(-HISTORY_MAX + 1), toHistory(snap)]
    const { toScore } = jobs[hall]
    while (toScore.length && snap.t >= toScore[0].from + SCORE_AT * 60) {
      const f = toScore.shift()!
      // 배속이 높으면 채점 시점을 조금 지나칠 수 있으므로 실제 경과 시간에 맞는 예측값을 쓴다
      const k = Math.round((snap.t - f.from) / 60)
      if (k > SCORE_AT + 3) continue
      const score = { t: snap.t, model: mae(f.rackMax[k], snap.rackMax), persistence: mae(f.rackMax[0], snap.rackMax) }
      scores = [...scores.slice(-200), score]
    }
  }
  return { ...h, snap, history, scores, alarms: updateAlarms(h.alarms, snap) }
}

source.start({
  progress: (loaded) => useApp.setState({ loaded }),
  ready: (list) => {
    const halls = list.map(({ history, snap }) => ({ snap, history, alarms: updateAlarms([], snap), forecast: null, scores: [] }))
    useApp.setState({ halls, rack: hottestRack(halls[0].snap) })
  },
  tick: (snaps) => {
    const { halls, hall } = useApp.getState()
    useApp.setState({ halls: halls.map((h, i) => advance(h, keepControls(i, snaps[i]), i)) })
    // 화면이 끊기지 않게 한 번에 몇 개씩, 보고 있는 홀과 예측이 오래된 홀부터 새로 구한다
    const age = (i: number) => (i === hall ? Infinity : snaps[i].t - (halls[i].forecast?.from ?? -Infinity))
    const due = HALLS.map((h) => h.index).filter((i) => !jobs[i].running && (jobs[i].stale || snaps[i].t - (halls[i].forecast?.from ?? -Infinity) >= FORECAST_EVERY))
    const free = FAST - jobs.filter((j) => j.running).length
    for (const i of due.sort((a, b) => (age(a) === age(b) ? a - b : age(b) - age(a))).slice(0, Math.max(0, free))) void refreshForecast(i)
  },
  update: (hall, snap) => {
    inflight[hall]--
    const { halls } = useApp.getState()
    snap = keepControls(hall, snap)
    const next = queued[hall]
    if (next && !inflight[hall]) {
      queued[hall] = null
      send(hall, { type: 'controls', value: next })
    }
    useApp.setState({ halls: patch(halls, hall, { snap, alarms: updateAlarms(halls[hall].alarms, snap) }) })
  },
})
