import { useEffect, useRef, type KeyboardEvent } from 'react'
import { CATALOG, RACK_U, uLabel, type Device, type Layout } from '../model/equipment'
import { BLOCK, BLOCK_X0, COLD_AISLES, CRACS, NX, NZ, RACKS, RACKS_PER_ROW, ROWS, TILES, idx, rackX } from '../model/layout'
import { EQUIP, divergingRGB, inkOn, thermal, thermalRGB, toF, type Scale } from './format'

const press = (f?: () => void) =>
  f
    ? {
        onClick: f,
        tabIndex: 0,
        role: 'button',
        onKeyDown: (e: KeyboardEvent) => {
          if (e.key !== 'Enter' && e.key !== ' ') return
          e.preventDefault()
          f()
        },
      }
    : {}

// ── 평면도 ───────────────────────────────────────────────────
interface FloorProps {
  values: ArrayLike<number>
  scale: Scale
  selected?: number
  onSelect?(r: number): void
  /** 랙 위에 표시할 배지 (추천 순위 등) */
  badges?: Map<number, string>
  describe?(r: number): string
  cracOn?: boolean[]
  selectedCrac?: number
  onCrac?(i: number): void
  containment?: boolean
}
export function FloorMap({ values, scale, selected, onSelect, badges, describe, cracOn, selectedCrac, onCrac, containment }: FloorProps) {
  const S = 40
  const Z = 25
  return (
    <svg className="floor" preserveAspectRatio="xMidYMin meet" viewBox={`0 0 ${NX * S} ${NZ * Z}`} role="group" aria-label="전산홀 평면도">
      <rect width={NX * S} height={NZ * Z} rx="6" className="room" />
      {TILES.map((t) => (
        <g key={`${t.x}-${t.z}`} transform={`translate(${t.x * S} ${t.z * Z})`}>
          <rect x="1" y="1" width={S - 2} height={Z - 2} className="tile" />
          <path d={`M7 8h${S - 14}M7 13h${S - 14}M7 18h${S - 14}`} className="perf" />
        </g>
      ))}
      {containment &&
        COLD_AISLES.flatMap(({ zs }) =>
          BLOCK_X0.map((x) => <rect key={`${x}-${zs[0]}`} x={x * S} y={zs[0] * Z} width={BLOCK * S} height={2 * Z} className="containment" />),
        )}
      {ROWS.map((r) => (
        <text key={r.id} x={3.5 * S} y={(r.z + 1) * Z} className="axis" textAnchor="middle" dominantBaseline="central">{r.id}</text>
      ))}
      {Array.from({ length: RACKS_PER_ROW }, (_, i) => (
        <text key={i} x={(rackX(i) + 0.5) * S} y={2.4 * Z} className="axis" textAnchor="middle" dominantBaseline="central">{i + 1}</text>
      ))}
      {CRACS.map((c, i) => {
        const on = cracOn?.[i] ?? true
        const cx = (c.x + 1) * S
        const cy = (c.z + 1) * Z
        return (
          <g
            key={c.id}
            className={`crac ${on ? '' : 'off'} ${selectedCrac === i ? 'sel' : ''}`}
            {...press(onCrac && (() => onCrac(i)))}
            aria-label={`${c.id}${on ? '' : ' 정지'}`}
          >
            {onCrac && <title>{`${c.id} 조절`}</title>}
            <rect x={c.x * S + 3} y={c.z * Z + 2} width={2 * S - 6} height={2 * Z - 4} rx="3" />
            <text x={cx} y={on ? cy : cy - 8} textAnchor="middle" dominantBaseline="central">{c.id}</text>
            {!on && <text x={cx} y={cy + 10} textAnchor="middle" dominantBaseline="central">정지</text>}
          </g>
        )
      })}
      {RACKS.map((r) => {
        const v = values[r.index]
        const ok = Number.isFinite(v)
        const ink = ok ? inkOn(v, scale) : 'var(--ink-2)'
        return (
          <g
            key={r.id}
            transform={`translate(${r.x * S} ${r.row.z * Z})`}
            className={`rack ${selected === r.index ? 'sel' : ''}`}
            {...press(onSelect && (() => onSelect(r.index)))}
            aria-label={`${r.id} ${ok ? `${v.toFixed(1)}도` : '해당 없음'}`}
          >
            <title>{describe?.(r.index) ?? `${r.id} ${ok ? `${v.toFixed(1)}°C` : ''}`}</title>
            <rect x="1" y="1" width={S - 2} height={2 * Z - 2} rx="2" fill={ok ? thermal(v, scale) : 'var(--surface-3)'} />
            <rect x="5" y={r.row.facing === 1 ? 2 * Z - 6 : 3} width={S - 10} height="3" fill={ink} opacity="0.45" />
            <text x={S / 2} y={Z} style={{ fill: ink }} className="rval" textAnchor="middle" dominantBaseline="central">{ok ? v.toFixed(1) : '–'}</text>
          </g>
        )
      })}
      {badges &&
        [...badges].map(([r, text]) => (
          <g key={r} transform={`translate(${(RACKS[r].x + 1) * S - 4} ${RACKS[r].row.z * Z + 3})`} pointerEvents="none">
            <circle r="11" className="badge" />
            <text textAnchor="middle" dominantBaseline="central" className="badge-text">{text}</text>
          </g>
        ))}
    </svg>
  )
}

// ── 랙 실장도 ─────────────────────────────────────────────────
interface ElevationProps {
  layout: Layout
  rack: number
  deviceT?: Float32Array
  selected?: string | string[] | null
  /** 앞으로 빼낸 장비. 이 값을 주면 장비가 켜고 끄는 버튼이 된다. */
  pulled?: string | null
  onSelect?(d: Device): void
  onSlot?(u: number): void
}
export function RackElevation({ layout, rack, deviceT, selected, pulled, onSelect, onSlot }: ElevationProps) {
  const H = 13
  const W = 250
  const y = (u: number, h: number) => (RACK_U - (u + h - 1)) * H
  return (
    <svg className="elevation" preserveAspectRatio="xMidYMin meet" viewBox={`-26 -4 ${W + 32} ${RACK_U * H + 8}`} role="group" aria-label={`${RACKS[rack].id} 실장도`}>
      <rect x="-2" y="-2" width={W + 4} height={RACK_U * H + 4} rx="3" className="frame" />
      {Array.from({ length: RACK_U }, (_, i) => i + 1).map((u) => (
        <g key={u}>
          <rect
            x="0" y={y(u, 1) + 0.5} width={W} height={H - 1}
            className={`slot ${layout.blanking[rack] ? 'blank' : ''} ${onSlot ? 'can' : ''}`}
            {...press(onSlot && (() => onSlot(u)))}
            aria-label={onSlot ? `U${u} 빈 자리` : undefined}
          />
          {(u === 1 || u % 6 === 0) && <text x="-6" y={y(u, 1) + H / 2} className="u" textAnchor="end" dominantBaseline="central">{u}</text>}
        </g>
      ))}
      {layout.devices.map((d, i) => {
        if (d.rack !== rack) return null
        const s = CATALOG[d.type]
        const t = deviceT?.[i]
        const has = t !== undefined
        const ink = has ? inkOn(t, EQUIP) : 'var(--ink-1)'
        return (
          <g
            key={d.id}
            transform={`translate(0 ${y(d.u, s.u)})`}
            className={`dev ${selected === d.id || (Array.isArray(selected) && selected.includes(d.id)) ? 'sel' : ''} ${pulled === d.id ? 'out' : ''}`}
            aria-pressed={pulled === undefined ? undefined : pulled === d.id}
            {...press(onSelect && (() => onSelect(d)))}
            aria-label={`${d.id} ${s.name} ${uLabel(d.u, s.u)}`}
          >
            <title>{`${d.id} · ${s.name} · ${uLabel(d.u, s.u)} · 정격 ${s.kw}kW${has ? ` · ${t.toFixed(1)}°C` : ''}`}</title>
            <rect x="1" y="1" width={W - 2} height={s.u * H - 2} rx="2" fill={has ? thermal(t, EQUIP) : 'var(--surface-3)'} />
            <text x="7" y={(s.u * H) / 2} fill={ink} dominantBaseline="central">{s.name}</text>
            {has && <text x={W - 7} y={(s.u * H) / 2} fill={ink} textAnchor="end" dominantBaseline="central">{t.toFixed(1)}°</text>}
          </g>
        )
      })}
    </svg>
  )
}

// ── 공기 온도 단면 ────────────────────────────────────────────
/** 높이 level의 수평 단면. base를 주면 두 온도장의 차이를 그린다. */
export function AirSlice({ air, base, level, span = 6, solid }: { air: Float32Array; base?: Float32Array; level: number; span?: number; solid: Uint8Array }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const P = 16
    const ctx = ref.current!.getContext('2d')!
    const img = ctx.createImageData(NX * P, NZ * P)
    // 공기 칸끼리만 보간해 랙 경계에서 값이 번지지 않게 한다
    const sample = (f: Float32Array, px: number, pz: number) => {
      const gx = (px + 0.5) / P - 0.5
      const gz = (pz + 0.5) / P - 0.5
      const x0 = Math.floor(gx)
      const z0 = Math.floor(gz)
      let sum = 0
      let w = 0
      for (let a = 0; a < 2; a++)
        for (let b = 0; b < 2; b++) {
          const x = x0 + a
          const z = z0 + b
          if (x < 0 || z < 0 || x >= NX || z >= NZ) continue
          const i = idx(x, level, z)
          if (solid[i]) continue
          const k = (a ? gx - x0 : 1 - gx + x0) * (b ? gz - z0 : 1 - gz + z0) + 1e-6
          sum += k * f[i]
          w += k
        }
      return sum / w
    }
    for (let pz = 0; pz < NZ * P; pz++)
      for (let px = 0; px < NX * P; px++) {
        const o = (pz * NX * P + px) * 4
        let rgb: number[] = [36, 36, 36]
        if (!solid[idx((px / P) | 0, level, (pz / P) | 0)]) {
          const v = sample(air, px, pz)
          rgb = base ? divergingRGB((v - sample(base, px, pz)) / span) : thermalRGB(toF(v, EQUIP))
        }
        img.data.set([...rgb, 255], o)
      }
    ctx.putImageData(img, 0, 0)
    if (level < 5) {
      ctx.fillStyle = '#9c9c9c'
      ctx.font = '14px system-ui'
      ctx.textAlign = 'center'
      for (const r of ROWS) for (const x of BLOCK_X0) ctx.fillText(`${r.id}열`, (x + BLOCK / 2) * P, (r.z + 1) * P + 5)
    }
  }, [air, base, level, span, solid])
  return <canvas ref={ref} width={NX * 16} height={NZ * 16} className="slice" role="img" aria-label={base ? '공기 온도 변화 단면' : '공기 온도 단면'} />
}
