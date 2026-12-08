import type { Layout } from '../model/equipment'
import type { Controls, Energy, EngineState } from '../sim/engine'

/** 전산홀 하나의 한 시점 측정값. 실제 센서로 바꿀 때도 이 형태만 맞추면 된다. */
export interface Snapshot {
  t: number
  /** 랙×층(아래→위) 흡기 온도 */
  inletT: Float32Array
  rackMax: Float32Array
  rackKw: Float32Array
  /** layout.devices 순서의 장비 온도, 전력, 사용률 */
  deviceT: Float32Array
  deviceKw: Float32Array
  deviceUtil: Float32Array
  /** 실내 공기 온도장 (NX×NY×NZ) */
  air: Float32Array
  /** 실내 풍속장 (m/s, 칸마다 x·y·z) */
  velocity: Float32Array
  dew: number
  outdoor: number
  /** fan은 실제 풍량(0..1), goal은 급기온도가 향하는 값. 설정을 바꾸면 시간을 두고 따라간다. */
  cracs: { supply: number; goal: number; fan: number; ret: number; heat: number }[]
  controls: Controls
  layout: Layout
  energy: Energy
  compliance: number
  /** 부하 급증 상황을 재현하는 중인지 */
  surging: boolean
}

export interface HistoryPoint {
  t: number
  rackMax: Float32Array
  maxInlet: number
  avgInlet: number
  it: number
  cooling: number
  pue: number
}

export function toHistory(s: Pick<Snapshot, 't' | 'rackMax' | 'energy'>): HistoryPoint {
  let max = -Infinity
  let sum = 0
  for (const v of s.rackMax) {
    max = Math.max(max, v)
    sum += v
  }
  return {
    t: s.t, rackMax: s.rackMax, maxInlet: max, avgInlet: sum / s.rackMax.length,
    it: s.energy.it, cooling: s.energy.cooling, pue: s.energy.pue,
  }
}

export type Command =
  | { type: 'controls'; value: Controls }
  | { type: 'layout'; value: Layout }
  | { type: 'surge'; racks: number[]; util: number; ramp: number; duration: number }
  | { type: 'clearSurge' }

/** 데이터 공급원. 지금은 가상 시뮬레이터가 구현하며, DCIM/BMS 연동 시 이 인터페이스를 새로 구현한다. */
export interface DataSource {
  /** 홀별 이력이 모두 준비되면 ready, 이후 시간이 흐를 때마다 전 홀의 같은 시각 측정값을 tick으로 준다 */
  start(on: {
    /** 이력 계산을 마친 홀 수 */
    progress(done: number): void
    ready(h: { history: HistoryPoint[]; snap: Snapshot }[]): void
    tick(snaps: Snapshot[]): void
    /** 조작 직후 한 홀만 갱신 */
    update(hall: number, snap: Snapshot): void
  }): void
  setSpeed(v: number): void
  send(hall: number, c: Command): void
  /** 분석(예측·최적화)의 출발점이 되는 트윈 상태 */
  state(hall: number): Promise<EngineState>
}
