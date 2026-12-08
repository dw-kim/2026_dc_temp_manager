import { CRACS } from '../model/layout'
import { ThermalEngine } from '../sim/engine'
import { toHistory, type Command, type HistoryPoint, type Snapshot } from './source'

/** 전산홀 하나를 맡는 워커. 시간은 simSource가 전 홀에 같은 폭으로 흘려보낸다. */
let engine: ThermalEngine

function snapshot(): Snapshot {
  const { s } = engine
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
    cracs: CRACS.map((_, c) => ({ supply: s.supplyT[c], ret: engine.returnT[c], heat: engine.cracHeat(c) })),
    controls: s.controls,
    layout: s.layout,
    energy: engine.energy(),
    compliance: engine.compliance(),
    surging: s.surges.length > 0,
  }
}

function init(hall: number) {
  engine = new ThermalEngine(hall)
  // 빈 그래프로 시작하지 않도록 새벽 4시~오전 10시를 미리 계산한다. 최근 1시간은 촘촘하게.
  engine.s.t = 4 * 3600
  const history: HistoryPoint[] = []
  for (let i = 0; i < 120; i++) {
    engine.step(i < 60 ? 300 : 60)
    history.push(toHistory({ t: engine.s.t, rackMax: Float32Array.from(engine.rackMaxInlet()), energy: engine.energy() }))
  }
  postMessage({ type: 'ready', history, snap: snapshot() })
}

type Message = Command | { type: 'init'; hall: number } | { type: 'tick'; adv: number } | { type: 'state'; id: number }

onmessage = ({ data }: MessageEvent<Message>) => {
  if (data.type === 'init') return init(data.hall)
  const { s } = engine
  switch (data.type) {
    case 'tick': {
      const n = Math.ceil(data.adv / 30)
      for (let i = 0; i < n; i++) engine.step(data.adv / n)
      postMessage({ type: 'tick', snap: snapshot() })
      return
    }
    case 'state':
      postMessage({ type: 'state', id: data.id, value: s })
      return
    case 'controls':
      s.controls = data.value
      // 시간이 멈춰 있어도 기류는 바로 바뀐다. 온도는 시간이 흐르면서 따라온다.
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
  postMessage({ type: 'update', snap: snapshot() })
}
