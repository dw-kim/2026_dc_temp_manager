import { HALLS } from '../model/layout'
import type { EngineState } from '../sim/engine'
import type { DataSource, HistoryPoint, Snapshot } from './source'

const TICK = 0.25 // 초

export function createSimSource(): DataSource {
  const workers = HALLS.map(() => new Worker(new URL('./sim.worker.ts', import.meta.url), { type: 'module' }))
  const pending = new Map<number, (s: EngineState) => void>()
  let next = 1
  let speed = 60 // 실제 1초 = 가상 60초

  return {
    start(on) {
      const ready: { history: HistoryPoint[]; snap: Snapshot }[] = []
      let snaps: Snapshot[] = []
      let waiting = HALLS.length // 아직 응답하지 않은 홀 수
      const arrived = (done: () => void) => {
        if (--waiting === 0) done()
      }
      workers.forEach((w, hall) => {
        w.onmessage = ({ data }) => {
          switch (data.type) {
            case 'ready':
              ready[hall] = data
              return arrived(() => on.ready(ready))
            case 'tick':
              snaps[hall] = data.snap
              return arrived(() => on.tick(snaps))
            case 'update':
              return on.update(hall, data.snap)
            case 'state':
              pending.get(data.id)?.(data.value)
              pending.delete(data.id)
          }
        }
        w.postMessage({ type: 'init', hall })
      })
      // 전 홀이 직전 구간을 끝냈을 때만 다음 구간을 보내므로 홀 사이의 시각이 어긋나지 않는다
      setInterval(() => {
        if (!speed || waiting) return
        waiting = HALLS.length
        snaps = []
        for (const w of workers) w.postMessage({ type: 'tick', adv: speed * TICK })
      }, TICK * 1000)
    },
    setSpeed: (v) => (speed = v),
    send: (hall, c) => workers[hall].postMessage(c),
    state: (hall) =>
      new Promise((resolve) => {
        pending.set(next, resolve)
        workers[hall].postMessage({ type: 'state', id: next++ })
      }),
  }
}
