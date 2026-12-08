import type { Progress } from '../sim/analysis'
import type { EngineState } from '../sim/engine'
import type { JobArgs, JobResult, Jobs } from './analysis.worker'

const make = () => new Worker(new URL('./analysis.worker.ts', import.meta.url), { type: 'module' })
interface Pending {
  resolve(v: unknown): void
  reject(e: Error): void
  progress?: Progress
}
const pending = new Map<number, Pending>()
let next = 1
// 홀마다, 그리고 짧은 작업과 긴 작업을 나눠 서로 기다리지 않게 한다. 워커는 처음 쓸 때 만든다.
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
    workerFor(`${hall}-${job === 'forecast' || job === 'evaluate' ? 'fast' : 'heavy'}`).postMessage({ id, job, state, args })
  })
}
