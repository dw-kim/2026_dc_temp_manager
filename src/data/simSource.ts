import { HALLS } from '../model/layout'
import type { EngineState } from '../sim/engine'
import type { WireSnapshot } from './sim.worker'
import type { DataSource, HistoryPoint, Snapshot } from './source'

const TICK = 0.25 // 초

/** 홀을 나눠 맡을 워커 수. 화면을 그릴 코어 하나를 남긴다. */
export const poolSize = (max: number) => Math.max(2, Math.min(max, (navigator.hardwareConcurrency || 4) - 1))

/** 처음 재생 속도. 실제 1초에 흐르는 가상 시간(초) */
export const DEFAULT_SPEED = 10

export function createSimSource(): DataSource {
  const workers = Array.from({ length: poolSize(HALLS.length) }, () => new Worker(new URL('./sim.worker.ts', import.meta.url), { type: 'module' }))
  const post = (hall: number, m: object) => workers[hall % workers.length].postMessage({ ...m, hall })
  const pending = new Map<number, (s: EngineState) => void>()
  const layouts: Snapshot['layout'][] = []
  /** 워커가 생략한 실장을 채운다 */
  const full = (hall: number, s: WireSnapshot): Snapshot => ({ ...s, layout: (layouts[hall] = s.layout ?? layouts[hall]) })
  let next = 1
  let speed = DEFAULT_SPEED

  return {
    start(on) {
      const ready: { history: HistoryPoint[]; snap: Snapshot }[] = []
      let snaps: Snapshot[] = []
      let waiting = HALLS.length // 아직 응답하지 않은 홀 수
      for (const w of workers)
        w.onmessage = ({ data }) => {
          const { hall } = data
          switch (data.type) {
            case 'ready':
              ready[hall] = { history: data.history, snap: full(hall, data.snap) }
              on.progress(HALLS.length - --waiting)
              if (!waiting) on.ready(ready)
              return
            case 'tick':
              snaps[hall] = full(hall, data.snap)
              if (--waiting === 0) on.tick(snaps)
              return
            case 'update':
              return on.update(hall, full(hall, data.snap))
            case 'state':
              pending.get(data.id)?.(data.value)
              pending.delete(data.id)
          }
        }
      for (const h of HALLS) post(h.index, { type: 'init' })
      // 전 홀이 직전 구간을 끝냈을 때만 다음 구간을 보내므로 홀 사이의 시각이 어긋나지 않는다
      setInterval(() => {
        if (!speed || waiting) return
        waiting = HALLS.length
        snaps = []
        for (const h of HALLS) post(h.index, { type: 'tick', adv: speed * TICK })
      }, TICK * 1000)
    },
    setSpeed: (v) => (speed = v),
    send: post,
    state: (hall) =>
      new Promise((resolve) => {
        pending.set(next, resolve)
        post(hall, { type: 'state', id: next++ })
      }),
  }
}
