/** 대시보드 가운데의 원형 계기판. 바깥은 전산홀, 밝은 고리는 전력이 쓰인 곳, 가운데는 PUE다. */
import { HALLS, LIMITS } from '../model/layout'
import { useApp } from '../store'
import { inletStatus } from '../ui/format'

const C = 350
/** 12시에서 시계 방향으로 잰 각도(도)의 점 */
const at = (r: number, deg: number) => {
  const a = ((deg - 90) * Math.PI) / 180
  return [C + r * Math.cos(a), C + r * Math.sin(a)].map((v) => v.toFixed(2)).join(' ')
}
const arc = (r: number, a: number, b: number) => `M${at(r, a)}A${r} ${r} 0 ${b - a > 180 ? 1 : 0} 1 ${at(r, b)}`
const sector = (r0: number, r1: number, a: number, b: number) => `M${at(r1, a)}A${r1} ${r1} 0 0 1 ${at(r1, b)}L${at(r0, b)}A${r0} ${r0} 0 0 0 ${at(r0, a)}Z`

export interface Part {
  name: string
  kw: number
  color: string
}

export function Dial({ pue, parts, onHall }: { pue: number; parts: Part[]; onHall(hall: number): void }) {
  const halls = useApp((s) => s.halls)
  const total = parts.reduce((a, p) => a + p.kw, 0)
  const step = 360 / HALLS.length
  let from = 0
  return (
    <svg className="dial" viewBox="0 0 700 700" role="group" aria-label={`PUE ${pue.toFixed(2)}, 전산홀별 최고 흡기온도`}>
      {/* 장식 고리 */}
      <g className="deco" aria-hidden>
        <circle cx={C} cy={C} r="342" strokeDasharray="1 7" strokeWidth="7" />
        {[20, 118, 200, 298].map((a) => <path key={a} d={arc(333, a, a + 44)} strokeWidth="3" />)}
        <circle cx={C} cy={C} r="212" strokeWidth="1" />
        <circle cx={C} cy={C} r="150" strokeWidth="1" strokeDasharray="2 6" />
        <g className="spin"><circle cx={C} cy={C} r="190" strokeWidth="15" strokeDasharray="13 7" /></g>
        <g className="spin back">{[0, 120, 240].map((a) => <path key={a} d={arc(168, a, a + 62)} strokeWidth="4" />)}</g>
      </g>

      {HALLS.map((h) => {
        const max = Math.max(...halls[h.index].snap.rackMax)
        const s = inletStatus(max)
        const a = h.index * step
        const [x, y] = at(291, a + step / 2).split(' ').map(Number)
        return (
          <g
            key={h.id} className={`hall ${s}`} role="button" tabIndex={0} aria-label={`${h.id} ${h.name}, 최고 흡기 ${max.toFixed(1)}도, ${{ good: '정상', warning: '권장 상한 초과', critical: '허용 상한 초과' }[s]}`}
            onClick={() => onHall(h.index)}
            onKeyDown={(e) => {
              if (e.key !== 'Enter' && e.key !== ' ') return
              e.preventDefault()
              onHall(h.index)
            }}
          >
            <title>{`${h.level}층 ${h.id} ${h.name}`}</title>
            <path d={sector(264, 318, a + 0.6, a + step - 0.6)} />
            <path className="edge" d={arc(321, a + 1.4, a + step - 1.4)} />
            <text x={x} y={s === 'good' ? y - 8 : y - 15}>{h.id}</text>
            <text x={x} y={s === 'good' ? y + 10 : y + 2} className="v">{max.toFixed(1)}°</text>
            {s !== 'good' && <text x={x} y={y + 17} className="flag">{s === 'critical' ? '●' : '▲'}</text>}
          </g>
        )
      })}

      <g className="split">
        {parts.map((p) => {
          const a = from
          from += (p.kw / total) * 360
          return (
            <path key={p.name} d={arc(238, a + 0.5, Math.max(a + 0.6, from - 0.5))} stroke={p.color} style={{ filter: `drop-shadow(0 0 9px ${p.color})` }}>
              <title>{`${p.name} ${(p.kw / 1000).toFixed(2)}MW (${((p.kw / total) * 100).toFixed(1)}%)`}</title>
            </path>
          )
        })}
      </g>

      <g className="core">
        <text x={C} y="268">PUE</text>
        <text x={C} y="322" className="big">{pue.toFixed(2)}</text>
        <text x={C} y="388">전체 {(total / 1000).toFixed(1)}MW</text>
        <text x={C} y="410">IT {(parts[0].kw / 1000).toFixed(1)}MW</text>
        <text x={C} y="444" className="note">바깥 고리: 홀별 최고 흡기온도</text>
        <text x={C} y="462" className="note">▲ 권장 상한 {LIMITS.recHigh}°C 초과</text>
      </g>
    </svg>
  )
}
