import { CRACS } from '../model/layout'
import { ThermalEngine } from '../sim/engine'
import type { Layout } from '../model/equipment'
import { toHistory, type Command, type HistoryPoint, type Snapshot } from './source'

/** 전산홀 몇 개를 맡는 워커. 시간은 simSource가 전 홀에 같은 폭으로 흘려보낸다. */
const engines = new Map<number, ThermalEngine>()
/** 마지막으로 보낸 실장. 장비가 수천 대라 바뀌었을 때만 다시 보낸다. */
const sent = new Map<number, Layout>()

/** layout이 없으면 직전과 같다는 뜻이다 */
export type WireSnapshot = Omit<Snapshot, 'layout'> & { layout?: Layout }

function snapshot(hall: number): WireSnapshot {
  const engine = engines.get(hall)!
  const { s } = engine
  const layout = sent.get(hall) === s.layout ? undefined : s.layout
  sent.set(hall, s.layout)
  return {
    t: s.t,
    inletT: Float32Array.from(engine.inletT),
    rackMax: Float32Array.from(engine.rackMaxInlet()),
    rackKw: Float32Array.from(engine.rackPower()),
    deviceT: Float32Array.from(s.serverT),
    deviceKw: Float32Array.from(engine.serverP),
    deviceUtil: Float32Array.from(s.util),
    air: Float32Array.from(s.T),
    velocity: engine.velocity(),
    dew: s.dew,
    outdoor: engine.outdoorT(),
    cracs: CRACS.map((_, c) => ({ supply: s.supplyT[c], goal: engine.supplyGoal[c], fan: s.fan[c], ret: engine.returnT[c], heat: engine.cracHeat(c) })),
    controls: s.controls,
    layout,
    energy: engine.energy(),
    compliance: engine.compliance(),
    surging: s.surges.length > 0,
  }
}

function init(hall: number) {
  const engine = new ThermalEngine(hall)
  engines.set(hall, engine)
  // 빈 그래프로 시작하지 않도록 새벽 4시~오전 10시를 미리 계산한다. 최근 1시간은 촘촘하게.
  engine.s.t = 4 * 3600
  const history: HistoryPoint[] = []
  for (let i = 0; i < 120; i++) {
    engine.step(i < 60 ? 300 : 60)
    history.push(toHistory({ t: engine.s.t, rackMax: Float32Array.from(engine.rackMaxInlet()), energy: engine.energy() }))
  }
  postMessage({ type: 'ready', hall, history, snap: snapshot(hall) })
}

type Message = { hall: number } & (Command | { type: 'init' } | { type: 'tick'; adv: number } | { type: 'state'; id: number })

onmessage = ({ data }: MessageEvent<Message>) => {
  const { hall } = data
  if (data.type === 'init') return init(hall)
  const engine = engines.get(hall)!
  const { s } = engine
  switch (data.type) {
    case 'tick': {
      const n = Math.ceil(data.adv / 30)
      for (let i = 0; i < n; i++) engine.step(data.adv / n)
      postMessage({ type: 'tick', hall, snap: snapshot(hall) })
      return
    }
    case 'state':
      postMessage({ type: 'state', hall, id: data.id, value: s })
      return
    case 'controls':
      s.controls = data.value
      // 밀폐 여부는 바로 기류에 반영하고, 풍량과 온도는 시간이 흐르면서 따라온다
      engine.solveFlow()
      break
    case 'layout':
      engine.setLayout(data.value)
      break
    case 'surge':
      s.surges.push({ racks: data.racks, util: data.util, ramp: data.ramp, start: s.t, end: s.t + data.duration })
      break
    case 'clearSurge':
      s.surges = []
  }
  postMessage({ type: 'update', hall, snap: snapshot(hall) })
}
