import { CRACS, LIMITS, RACKS } from '../model/layout'
import { relativeHumidity } from '../sim/engine'
import type { Snapshot } from './source'

export type Severity = 'warning' | 'critical'
export interface Alarm {
  id: number
  key: string
  severity: Severity
  title: string
  rack?: number
  value: string
  since: number
  cleared?: number
  acked: boolean
}
type Condition = Omit<Alarm, 'id' | 'since' | 'acked'>

const HYSTERESIS = 0.5
const KEEP = 60
let serial = 1

/** 활성 조건을 계산해 알람 목록을 갱신한다. 최신 알람이 앞에 온다. */
export function updateAlarms(
  prev: Alarm[],
  s: Pick<Snapshot, 't' | 'rackMax' | 'inletT' | 'controls' | 'dew'>,
): Alarm[] {
  const active = new Map(prev.filter((a) => a.cleared === undefined).map((a) => [a.key, a]))
  const now = new Map<string, Condition>()
  const put = (a: Condition) => now.set(a.key, a)

  for (const r of RACKS) {
    const v = s.rackMax[r.index]
    const key = `inlet-${r.id}`
    const cur = active.get(key)?.severity
    const critical = v > LIMITS.allowHigh - (cur === 'critical' ? HYSTERESIS : 0)
    const warning = v > LIMITS.recHigh - (cur ? HYSTERESIS : 0)
    if (critical || warning)
      put({
        key,
        rack: r.index,
        severity: critical ? 'critical' : 'warning',
        title: `${r.id} 흡기온도 ${critical ? '허용' : '권장'} 상한 초과`,
        value: `${v.toFixed(1)}°C`,
      })
  }
  CRACS.forEach((c, i) => {
    if (!s.controls.cracs[i].on) put({ key: c.id, severity: 'critical', title: `${c.id} 정지`, value: '풍량 0%' })
  })
  const rh = relativeHumidity(Math.min(...s.inletT), s.dew)
  if (rh > LIMITS.rhHigh || s.dew > LIMITS.dewHigh)
    put({ key: 'humid', severity: 'warning', title: '습도 상한 초과', value: `${rh.toFixed(0)}%` })

  let changed = false
  const next = prev.map((a) => {
    if (a.cleared !== undefined) return a
    const n = now.get(a.key)
    now.delete(a.key)
    if (!n) {
      changed = true
      return { ...a, cleared: s.t }
    }
    if (n.severity === a.severity && n.value === a.value) return a
    changed = true
    // 경고 → 위험으로 커지면 다시 확인을 요구한다
    return { ...a, ...n, acked: a.acked && !(a.severity === 'warning' && n.severity === 'critical') }
  })
  if (!changed && !now.size) return prev
  const added = [...now.values()].map((a) => ({ ...a, id: serial++, since: s.t, acked: false }))
  const all: Alarm[] = [...added, ...next]
  const live = all.filter((a) => a.cleared === undefined)
  const done = all.filter((a) => a.cleared !== undefined).sort((a, b) => b.cleared! - a.cleared!)
  return [...live, ...done.slice(0, KEEP)]
}
