/** 항온항습기 조절 게이지와 권장값. 모니터링과 3D 트윈이 함께 쓴다. */
import { useEffect, useState, type ReactNode } from 'react'
import { CRACS } from '../model/layout'
import { CRAC_TAU } from '../sim/engine'
import { analyze, changeControls, useApp, useHall } from '../store'
import { clock } from './format'
import { JobStatus, useJob } from './parts'

/** 권장값의 최고 흡기온도 목표. 부하가 흔들려도 권장 상한 27°C를 넘지 않게 여유를 둔다. */
const TARGET = 26
/** 화면을 오갈 때 다시 계산하지 않고 쓰는 시간(가상 초) */
const KEEP = 1800
export const ALL_CRACS = CRACS.map((c) => c.index)
const mean = (a: number[]) => a.reduce((s, v) => s + v, 0) / Math.max(1, a.length)

interface Advice {
  /** 계산할 때의 운전 대수와 밀폐 여부 */
  state: string
  t: number
  plan: Awaited<ReturnType<typeof analyze<'cooling'>>>
}
const cache = new Map<number, Advice>()

interface GaugeProps {
  label: string
  unit: string
  min: number
  max: number
  step: number
  /** null이면 정지 */
  value: number | null
  best?: number
  onChange(v: number): void
  onBest(): void
}
/** 현재값 게이지. 세모 표시가 권장값이고, 권장 숫자를 누르면 그 값으로 맞춘다. */
function Gauge({ label, unit, min, max, step, value, best, onChange, onBest }: GaugeProps) {
  return (
    <>
      <span className="gauge">
        <input type="range" aria-label={label} min={min} max={max} step={step} value={value ?? min} disabled={value === null} onChange={(e) => onChange(+e.target.value)} />
        {best !== undefined && value !== null && <i style={{ left: `calc(8px + (100% - 16px) * ${(best - min) / (max - min)})` }} />}
      </span>
      <output>{value === null ? '정지' : `${value}${unit}`}</output>
      {best !== undefined && value !== null ? (
        <button className="best" title="권장값 적용" aria-label={`${label} 권장값 ${best}${unit} 적용`} disabled={best === value} onClick={onBest}>{best}{unit}</button>
      ) : (
        <span className="best">–</span>
      )}
    </>
  )
}

type Edit = Parameters<typeof changeControls>[0]
/** 고른 홀의 권장값을 구하고, 장비 묶음마다 쓸 게이지를 만든다. 홀이 바뀌면 key로 새로 만들어야 한다. */
export function useCooling(change: (edit: Edit) => void = changeControls) {
  const hall = useApp((s) => s.hall)
  const snap = useHall((h) => h.snap)
  const speed = useApp((s) => s.speed)
  const { cracs, containment } = snap.controls
  const running = cracs.map((c) => (c.on ? 1 : 0)).join('')
  const state = `${running}/${containment}`
  const [advice, setAdvice] = useState(() => {
    const a = cache.get(hall)
    return a && a.state === state && snap.t - a.t < KEEP ? a : null
  })
  const job = useJob(async (progress) => {
    const a: Advice = { state, t: snap.t, plan: await analyze(hall, 'cooling', [TARGET], progress) }
    cache.set(hall, a)
    setAdvice(a)
  })
  // 운전 대수나 밀폐 여부가 바뀌면 권장값이 달라지므로 다시 구한다
  const [asked, setAsked] = useState(advice?.state ?? '')
  useEffect(() => {
    if (job.busy || asked === state || !running.includes('1')) return
    setAsked(state)
    void job.run()
  }, [job, asked, state, running])
  const fresh = !job.busy && !job.error && advice?.state === state ? advice : null
  const best = fresh?.plan.controls.cracs

  const gauge = (key: 'fan' | 'setpoint', label: string, list: number[]) => {
    const on = list.filter((i) => cracs[i].on)
    const fan = key === 'fan'
    // 풍량은 % 단위, 온도는 0.5°C 단위로 보여준다
    const show = (c: typeof cracs) => {
      const v = mean(on.map((i) => c[i][key]))
      return fan ? Math.round(100 * v) : Math.round(2 * v) / 2
    }
    return (
      <Gauge
        label={`${label} ${fan ? '풍량' : '급기 온도'}`} {...(fan ? { unit: '%', min: 30, max: 100, step: 1 } : { unit: '°', min: 16, max: 27, step: 0.5 })}
        value={on.length ? show(cracs) : null}
        best={best && show(best)}
        onChange={(v) => change((x) => list.forEach((i) => (x.cracs[i][key] = fan ? v / 100 : v)))}
        onBest={() => change((x) => on.forEach((i) => (x.cracs[i][key] = best![i][key])))}
      />
    )
  }

  /** 권장값을 적용했을 때의 예상과 적용 단추 */
  const guide = (say: (inlet: ReactNode, kw: ReactNode) => ReactNode) =>
    fresh ? (
      <>
        <p>
          {say(<b>{fresh.plan.best.maxInlet.toFixed(1)}°C</b>, <b>{fresh.plan.best.energy.cooling.toFixed(0)}kW</b>)}
          {!fresh.plan.feasible && ` 설정만으로는 목표 ${TARGET}°C까지 낮출 수 없습니다.`}
        </p>
        <div className="actions">
          <button
            className="primary"
            onClick={() =>
              change((x) =>
                x.cracs.forEach((c, i) => {
                  c.fan = best![i].fan
                  c.setpoint = best![i].setpoint
                }),
              )
            }
          >
            권장값 모두 적용
          </button>
          <button title={`${clock(fresh.t)} 부하 기준`} onClick={() => void job.run()}>다시 계산</button>
        </div>
      </>
    ) : job.error ? (
      <>
        <JobStatus job={job} />
        <button onClick={() => void job.run()}>다시 계산</button>
      </>
    ) : running.includes('1') ? (
      <>
        <p>권장값 계산 중 (목표 {TARGET}°C 이하)</p>
        <JobStatus job={job} />
      </>
    ) : (
      <p>가동 중인 항온항습기가 없습니다.</p>
    )

  // 설정을 바꾼 뒤 급기온도가 따라가는 중인 장비
  const moving = snap.cracs.filter((c, i) => cracs[i].on && Math.abs(c.goal - c.supply) > 0.2)
  const left = Math.max(...moving.map((c) => (CRAC_TAU * Math.log(Math.abs(c.goal - c.supply) / 0.2)) / 60))
  const settling = moving.length > 0 && speed > 0 && (
    <span className="settling" role="status">
      급기 {mean(moving.map((c) => c.supply)).toFixed(1)}→{mean(moving.map((c) => c.goal)).toFixed(1)}°C 변경 중, 약 {Math.ceil(left)}분
    </span>
  )

  return { guide, settling, flow: (label: string, list: number[]) => gauge('fan', label, list), temp: (label: string, list: number[]) => gauge('setpoint', label, list) }
}
