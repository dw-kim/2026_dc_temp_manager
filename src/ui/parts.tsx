import { useState, type ReactNode } from 'react'
import { thermalRGB, type Scale } from './format'

export function Panel({ title, aside, children, className = '' }: { title: string; aside?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`panel ${className}`}>
      <header>
        <h2>{title}</h2>
        {aside && <div className="aside">{aside}</div>}
      </header>
      {children}
    </section>
  )
}

type Status = 'good' | 'warning' | 'critical'

export function StatusIcon({ s }: { s: Status }) {
  return (
    <svg className={`status-icon ${s}`} viewBox="0 0 16 16" width="14" height="14" role="img" aria-label={{ warning: '경고', critical: '위험', good: '정상' }[s]}>
      {s === 'warning' && <path d="M8 1.5 15 14H1z" />}
      {s === 'critical' && <path d="M5 1h6l4 4v6l-4 4H5l-4-4V5z" />}
      {s === 'good' && <circle cx="8" cy="8" r="6.5" />}
    </svg>
  )
}

export function Stat({ label, value, unit, note, status }: { label: string; value: string; unit?: string; note?: ReactNode; status?: Status }) {
  return (
    <div className="stat">
      <span className="label">{label}</span>
      <span className="value">
        {value}
        {unit && <small>{unit}</small>}
      </span>
      <span className="note">
        {status && <StatusIcon s={status} />}
        {note}
      </span>
    </div>
  )
}

export function Segmented<T extends string | number>({ value, options, onChange, label }: { value: T; options: [NoInfer<T>, string][]; onChange(v: NoInfer<T>): void; label: string }) {
  return (
    <div className="segmented" role="group" aria-label={label}>
      {options.map(([v, text]) => (
        <button key={v} aria-pressed={v === value} onClick={() => onChange(v)}>
          {text}
        </button>
      ))}
    </div>
  )
}

/** 제목 대신 탭이 붙은 패널. 탭 안의 내용은 부르는 쪽이 value에 맞춰 넣는다. */
export function TabPanel<T extends string | number>({ label, value, options, onChange, children }: { label: string; value: T; options: [NoInfer<T>, string][]; onChange(v: NoInfer<T>): void; children: ReactNode }) {
  return (
    <section className="panel side">
      <div className="tabs"><Segmented label={label} value={value} options={options} onChange={onChange} /></div>
      <div className="body">{children}</div>
    </section>
  )
}

export function Slider({ label, value, min, max, step, unit, onChange, disabled }: { label: string; value: number; min: number; max: number; step: number; unit: string; onChange(v: number): void; disabled?: boolean }) {
  return (
    <label className="slider">
      <span>{label}</span>
      <input type="range" min={min} max={max} step={step} value={value} disabled={disabled} onChange={(e) => onChange(+e.target.value)} />
      <output>
        {value}
        {unit}
      </output>
    </label>
  )
}

export function Legend({ scale, label }: { scale: Scale; label: string }) {
  const stops = Array.from({ length: 21 }, (_, i) => `rgb(${thermalRGB(i / 20).join(',')})`).join(',')
  return (
    <div className="legend">
      <span>{label}</span>
      <div>
        <i style={{ background: `linear-gradient(90deg,${stops})` }} />
        <div className="ticks">
          <span>{scale.min}</span>
          <span>{(scale.min + scale.max) / 2}</span>
          <span>{scale.max}°C</span>
        </div>
      </div>
    </div>
  )
}

const kept = new Map<string, unknown>()
/** 다른 화면에 다녀와도 남는 상태 */
export function useKept<T>(key: string, init: T) {
  const [v, set] = useState(() => (kept.has(key) ? (kept.get(key) as T) : init))
  return [v, (next: T) => {
    kept.set(key, next)
    set(next)
  }] as const
}
/** 이 이름으로 시작하는 상태를 버린다 */
export function forget(...prefixes: string[]) {
  for (const k of [...kept.keys()]) if (prefixes.some((p) => k.startsWith(p))) kept.delete(k)
}

/** 오래 걸리는 분석 작업의 실행·진행률·오류 상태. keep을 주면 결과가 다른 화면에 다녀와도 남는다. */
export function useJob<A extends unknown[], R>(fn: (progress: (d: number, l: string) => void, ...a: A) => Promise<R>, keep?: string) {
  const [st, set] = useState({ busy: false, done: 0, label: '', result: ((keep && kept.get(keep)) ?? null) as R | null, error: null as string | null })
  const run = async (...a: A) => {
    set((s) => ({ ...s, busy: true, done: 0, label: '준비 중', error: null }))
    try {
      const result = await fn((done, label) => set((s) => ({ ...s, done, label })), ...a)
      if (keep) kept.set(keep, result)
      set({ busy: false, done: 1, label: '', result, error: null })
    } catch (e) {
      set((s) => ({ ...s, busy: false, error: String(e) }))
    }
  }
  return { ...st, run, clear: () => set((s) => ({ ...s, result: null })) }
}

export function JobStatus({ job }: { job: { busy: boolean; done: number; label: string; error: string | null } }) {
  if (job.error) return <p className="error">계산에 실패했습니다. 다시 실행해 보세요. ({job.error})</p>
  if (!job.busy) return null
  return (
    <div className="progress" role="status">
      <progress value={job.done} max={1} />
      <span>{job.label}</span>
    </div>
  )
}
