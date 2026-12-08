import type { Progress } from '../sim/analysis'
import type { EngineState } from '../sim/engine'
import { HALLS } from '../model/layout'
import { poolSize } from './simSource'
import type { JobArgs, JobResult, Jobs } from './analysis.worker'

const make = () => new Worker(new URL('./analysis.worker.ts', import.meta.url), { type: 'module' })
interface Pending {
  resolve(v: unknown): void
  reject(e: Error): void
  progress?: Progress
}
const pending = new Map<number, Pending>()
let next = 1
// 짧은 작업이 긴 작업을 기다리지 않도록 따로 둔 두 묶음을 홀끼리 나눠 쓴다. 워커는 처음 쓸 때 만든다.
export const FAST = poolSize(4)
const HEAVY = poolSize(HALLS.length)
const workers = new Map<string, Worker>()
function workerFor(key: string) {
  let w = workers.get(key)
  if (w) return w
  w = make()
  w.onmessage = ({ data }) => {
    const p = pending.get(data.id)
    if (!p) return
    if (data.progress !== undefined) return p.progress?.(data.progress, data.label)
    pending.delete(data.id)
    if (data.error) p.reject(new Error(data.error))
    else p.resolve(data.result)
  }
  workers.set(key, w)
  return w
}

export function runJob<K extends keyof Jobs>(hall: number, job: K, state: EngineState, args: JobArgs<K>, progress?: Progress) {
  return new Promise<JobResult<K>>((resolve, reject) => {
    const id = next++
    pending.set(id, { resolve: resolve as (v: unknown) => void, reject, progress })
    workerFor(job === 'forecast' || job === 'evaluate' ? `fast-${hall % FAST}` : `heavy-${hall % HEAVY}`).postMessage({ id, job, state, args })
  })
}
