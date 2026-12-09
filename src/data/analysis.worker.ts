import type { EquipType } from '../model/equipment'
import * as A from '../sim/analysis'
import type { EngineState } from '../sim/engine'

const jobs = {
  evaluate: (s: EngineState, _p: A.Progress, sc: A.Scenario) => A.evaluate(s, sc),
  forecast: (s: EngineState, _p: A.Progress, minutes: number) => A.forecast(s, minutes),
  cooling: (s: EngineState, p: A.Progress, limit: number) => A.optimizeCooling(s, limit, p),
  placement: (s: EngineState, p: A.Progress, type: EquipType, qty: number, util: number, useEmpty: boolean, only: number[] | null) =>
    A.recommendPlacement(s, type, qty, util, useEmpty, only, p),
  layout: (s: EngineState, p: A.Progress, steps: number, util: number) => A.optimizeLayout(s, steps, util, p),
}
export type Jobs = typeof jobs
type Tail<T> = T extends [unknown, unknown, ...infer R] ? R : never
export type JobArgs<K extends keyof Jobs> = Tail<Parameters<Jobs[K]>>
export type JobResult<K extends keyof Jobs> = ReturnType<Jobs[K]>

self.onmessage = ({ data: { id, job, state, args } }) => {
  try {
    const progress: A.Progress = (done, label) => self.postMessage({ id, progress: done, label })
    const run = jobs[job as keyof Jobs] as unknown as (...a: unknown[]) => unknown
    self.postMessage({ id, result: run(state, progress, ...args) })
  } catch (e) {
    self.postMessage({ id, error: String(e) })
  }
}
