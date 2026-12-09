import { useEffect, useRef, useState } from 'react'
import { clock } from './format'

export interface Series {
  name: string
  color: string
  points: [t: number, v: number][]
  dashed?: boolean
}
interface ChartProps {
  series: Series[]
  unit: string
  digits?: number
  height?: number
  limits?: { value: number; label: string }[]
  /** 잔물결이 크게 보이지 않도록 하는 세로축 최소 폭 */
  minSpan?: number
  label: string
  /** 선 아래를 옅게 채운다 */
  area?: boolean
}

const M = { l: 40, r: 14, t: 12, b: 22 }

export function LineChart({ series, unit, digits = 1, height = 180, limits = [], minSpan = 4, label, area }: ChartProps) {
  const ref = useRef<HTMLDivElement>(null)
  const [W, setW] = useState(600)
  const [hover, setHover] = useState<number | null>(null)
  useEffect(() => {
    const o = new ResizeObserver(([e]) => setW(Math.max(200, e.contentRect.width)))
    o.observe(ref.current!)
    return () => o.disconnect()
  }, [])

  let x0 = Infinity
  let x1 = -Infinity
  let lo = Infinity
  let hi = -Infinity
  for (const s of series)
    for (const [t, v] of s.points) {
      x0 = Math.min(x0, t)
      x1 = Math.max(x1, t)
      lo = Math.min(lo, v)
      hi = Math.max(hi, v)
    }
  if (!Number.isFinite(x0)) return <div ref={ref} style={{ height }} />
  if (x1 === x0) x1 = x0 + 60
  if (hi - lo < minSpan) {
    const c = (hi + lo) / 2
    lo = c - minSpan / 2
    hi = c + minSpan / 2
  }
  // 한계선은 데이터와 가까울 때만 축에 포함한다
  for (const l of limits) if (l.value > hi && l.value < hi + (hi - lo) * 0.8) hi = l.value
  const raw = (hi - lo) / 4
  const mag = 10 ** Math.floor(Math.log10(raw))
  const step = [1, 2, 5, 10].map((k) => k * mag).find((k) => k >= raw * 0.999)!
  lo = Math.floor(lo / step) * step
  hi = Math.ceil((hi + step * 0.05) / step) * step

  const X = (t: number) => M.l + ((t - x0) / (x1 - x0)) * (W - M.l - M.r)
  const Y = (v: number) => height - M.b - ((v - lo) / (hi - lo)) * (height - M.t - M.b)
  const ticks = Array.from({ length: Math.round((hi - lo) / step) + 1 }, (_, i) => lo + i * step)
  const xStep = [300, 600, 1800, 3600, 7200, 14400].find((s) => (x1 - x0) / s <= Math.max(3, W / 90)) ?? 14400
  const xt: number[] = []
  for (let t = Math.ceil(x0 / xStep) * xStep; t <= x1; t += xStep) xt.push(t)

  const near = (s: Series) => {
    if (hover === null || !s.points.length) return null
    let b = s.points[0]
    for (const p of s.points) if (Math.abs(p[0] - hover) < Math.abs(b[0] - hover)) b = p
    return Math.abs(b[0] - hover) <= Math.max(160, (x1 - x0) / 60) ? b : null
  }
  const hits = series.flatMap((s) => {
    const p = near(s)
    return p ? [{ s, p }] : []
  })
  const hx = hits.length ? X(hits[0].p[0]) : 0
  const tickDigits = step < 0.1 ? 2 : step < 1 ? 1 : 0

  return (
    <div className="chart" ref={ref}>
      {series.length > 1 && (
        <div className="keys">
          {series.map((s) => (
            <span key={s.name}>
              <svg width="18" height="4">
                <line x1="0" x2="18" y1="2" y2="2" stroke={s.color} strokeWidth="2" strokeDasharray={s.dashed ? '4 3' : undefined} />
              </svg>
              {s.name}
            </span>
          ))}
        </div>
      )}
      <div className="plot">
        <svg
          width={W}
          height={height}
          role="img"
          aria-label={label}
          onPointerMove={(e) => {
            const px = e.clientX - e.currentTarget.getBoundingClientRect().left
            setHover(x0 + ((Math.min(W - M.r, Math.max(M.l, px)) - M.l) / (W - M.l - M.r)) * (x1 - x0))
          }}
          onPointerLeave={() => setHover(null)}
        >
          {ticks.map((v) => (
            <g key={v}>
              <line x1={M.l} x2={W - M.r} y1={Y(v)} y2={Y(v)} className="grid" />
              <text x={M.l - 7} y={Y(v)} textAnchor="end" dominantBaseline="central">{v.toFixed(tickDigits)}</text>
            </g>
          ))}
          {xt.map((t) => (
            <text key={t} x={Math.min(W - 18, X(t))} y={height - 6} textAnchor="middle">{clock(t)}</text>
          ))}
          {limits
            .filter((l) => l.value <= hi && l.value >= lo)
            .map((l) => (
              <g key={l.value}>
                <line x1={M.l} x2={W - M.r} y1={Y(l.value)} y2={Y(l.value)} className="limit" />
                <text x={M.l + 5} y={Y(l.value) - 5}>{l.label} {l.value}{unit}</text>
              </g>
            ))}
          {area && series.map((s) => s.points.length > 1 && (
            <path
              key={s.name} fill={s.color} opacity="0.12"
              d={`M${X(s.points[0][0])} ${Y(lo)}${s.points.map(([t, v]) => `L${X(t).toFixed(1)} ${Y(v).toFixed(1)}`).join('')}L${X(s.points[s.points.length - 1][0])} ${Y(lo)}Z`}
            />
          ))}
          {series.map((s) => (
            <path
              key={s.name}
              d={s.points.map(([t, v], i) => `${i ? 'L' : 'M'}${X(t).toFixed(1)} ${Y(v).toFixed(1)}`).join('')}
              fill="none" stroke={s.color} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round"
              strokeDasharray={s.dashed ? '5 4' : undefined}
            />
          ))}
          {hits.length > 0 && <line x1={hx} x2={hx} y1={M.t} y2={height - M.b} className="cross" />}
          {hits.map(({ s, p }) => (
            <circle key={s.name} cx={X(p[0])} cy={Y(p[1])} r="4" fill={s.color} className="dot" />
          ))}
        </svg>
        {hits.length > 0 && (
          <div className="tip" style={hx > W / 2 ? { right: W - hx + 10 } : { left: hx + 10 }}>
            <small>{clock(hits[0].p[0])}</small>
            {hits.map(({ s, p }) => (
              <div key={s.name}>
                <i style={{ background: s.color }} />
                <b>{p[1].toFixed(digits)}{unit}</b> {s.name}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
