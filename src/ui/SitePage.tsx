import { Fragment, useEffect, useRef, useState } from 'react'
import { AREAS, HALLS, HALLS_PER_AREA, LIMITS, NR, NX, NZ, RACKS } from '../model/layout'
import { useApp, type HallState } from '../store'
import { LineChart } from './LineChart'
import { INLET, clock, thermal, inletStatus } from './format'
import { Legend, Panel, Segmented, Stat, StatusIcon, TabPanel } from './parts'

export function siteTotals(halls: HallState[]) {
  const sum = (f: (h: HallState) => number) => halls.reduce((a, h) => a + f(h), 0)
  const it = sum((h) => h.snap.energy.it)
  const total = sum((h) => h.snap.energy.total)
  return { it, total, cooling: sum((h) => h.snap.energy.cooling), pue: total / it }
}
export const overCount = (h: HallState) => h.snap.rackMax.reduce((n, v) => n + (v > LIMITS.recHigh ? 1 : 0), 0)

/** 글자 없이 색만 보는 축소 평면도. 랙이 수천 개라 요소로 만들지 않고 한 장에 그린다. */
function MiniMap({ values }: { values: Float32Array }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const g = ref.current!.getContext('2d')!
    g.clearRect(0, 0, NX * 8, NZ * 6)
    for (const r of RACKS) {
      g.fillStyle = thermal(values[r.index], INLET)
      g.fillRect(r.x * 8 + 0.5, r.row.z * 6, 7, 12)
    }
  }, [values])
  return <canvas ref={ref} className="mini" width={NX * 8} height={NZ * 6} aria-hidden="true" />
}

export function SitePage() {
  const halls = useApp((s) => s.halls)
  const { setHall, setTab } = useApp.getState()
  const [side, setSide] = useState<'hot' | 'alarm' | 'trend'>('hot')
  const [hours, setHours] = useState(6)
  const open = (hall: number, rack?: number) => {
    setHall(hall, rack)
    setTab('monitor')
  }
  const t = siteTotals(halls)
  const over = halls.reduce((a, h) => a + overCount(h), 0)
  const all = halls.flatMap((h, hall) => Array.from(h.snap.rackMax, (v, rack) => ({ hall, rack, v }))).sort((a, b) => b.v - a.v)
  const stopped = halls.reduce((a, h) => a + h.snap.controls.cracs.filter((c) => !c.on).length, 0)
  const cracs = halls.reduce((a, h) => a + h.snap.controls.cracs.length, 0)
  const devices = halls.reduce((a, h) => a + h.snap.layout.devices.length, 0)
  const alarms = halls
    .flatMap((h, hall) => h.alarms.filter((a) => a.cleared === undefined).map((a) => ({ ...a, hall })))
    .sort((a, b) => a.severity.localeCompare(b.severity) || b.since - a.since)
  // 전 홀은 같은 시각에 기록되므로 순번으로 합칠 수 있다
  const site = halls[0].history
    .map((p, i) => {
      const at = halls.map((h) => h.history[i])
      const it = at.reduce((a, h) => a + (h?.it ?? 0), 0)
      return { t: p.t, it, cooling: at.reduce((a, h) => a + (h?.cooling ?? 0), 0) }
    })
    .filter((p) => p.t >= halls[0].snap.t - hours * 3600)

  return (
    <div className="page fit">
      <div className="stats">
        <Stat label="최고 흡기온도" value={all[0].v.toFixed(1)} unit="°C" status={inletStatus(all[0].v)} note={`${HALLS[all[0].hall].id} ${RACKS[all[0].rack].id}`} />
        <Stat label="권장 상한 초과 랙" value={String(over)} unit={`/ ${(NR * halls.length).toLocaleString()}`} status={over ? 'warning' : 'good'} note={`권장 ${LIMITS.recLow}–${LIMITS.recHigh}°C`} />
        <Stat label="CRAC 가동" value={String(cracs - stopped)} unit={`/ ${cracs}`} status={stopped ? 'critical' : 'good'} note={stopped ? `${stopped}대 정지` : '모두 가동'} />
        <Stat label="IT 전력" value={(t.it / 1000).toFixed(2)} unit="MW" note={`장비 ${devices.toLocaleString()}대`} />
        <Stat label="냉방 전력" value={t.cooling.toFixed(0)} unit="kW" note={`전체 ${(t.total / 1000).toFixed(2)}MW`} />
        <Stat label="PUE" value={t.pue.toFixed(2)} note="전체 전력 ÷ IT 전력" />
      </div>

      <div className="grid-monitor">
      <Panel title="전산홀별 최고 흡기온도" aside={<Legend scale={INLET} label="흡기" />}>
        <div className="halls">
          {HALLS.map((def, i) => {
            const h = halls[i]
            const max = Math.max(...h.snap.rackMax)
            return (
              <Fragment key={def.id}>
              {i % HALLS_PER_AREA === 0 && <h3 className="area-name">{def.level}층<br />{AREAS[def.area]}</h3>}
              <button className="hall" onClick={() => open(i)}>
                <span className="hall-name"><b>{def.id}</b> {def.name}</span>
                <MiniMap values={h.snap.rackMax} />
                <span className="hall-facts">
                  <b><StatusIcon s={inletStatus(max)} /> {max.toFixed(1)}°C</b>
                  <span>초과 {overCount(h)}랙</span>
                  <span>IT {h.snap.energy.it.toFixed(0)}kW</span>
                </span>
              </button>
              </Fragment>
            )
          })}
        </div>
      </Panel>

      <TabPanel label="상세" value={side} onChange={setSide} options={[['hot', '가장 뜨거운 랙'], ['alarm', `알람 ${alarms.length}`], ['trend', '전력 추이']]}>
        {side === 'hot' && (
          <table>
            <thead><tr><th>위치</th><th>최고 흡기</th><th>30분 내 예상 최고</th><th>전력</th></tr></thead>
            <tbody>
              {all.slice(0, 12).map(({ hall, rack, v }) => {
                const f = halls[hall].forecast
                const peak = f && Math.max(...f.rackMax.map((m) => m[rack]))
                return (
                  <tr key={`${hall}-${rack}`}>
                    <td><button className="link" onClick={() => open(hall, rack)}>{HALLS[hall].id} {RACKS[rack].id}</button></td>
                    <td><StatusIcon s={inletStatus(v)} /> {v.toFixed(1)}°C</td>
                    <td>{peak ? `${peak.toFixed(1)}°C` : '계산 중'}</td>
                    <td>{halls[hall].snap.rackKw[rack].toFixed(1)}kW</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        )}
        {side === 'alarm' && (alarms.length === 0 ? (
          <p className="empty">발생 중인 알람이 없습니다.</p>
        ) : (
          <ul className="alarms scroll grow">
            {alarms.slice(0, 50).map((a) => (
              <li key={a.id}>
                <StatusIcon s={a.severity} />
                <span className="what"><button className="link" onClick={() => open(a.hall, a.rack)}>{HALLS[a.hall].id} {a.title}</button></span>
                <b>{a.value}</b>
                <time>{clock(a.since)}</time>
              </li>
            ))}
            {alarms.length > 50 && <li className="muted">외 {alarms.length - 50}건은 홀별 모니터링에서 확인하세요.</li>}
          </ul>
        ))}
        {side === 'trend' && (
          <>
            <div className="bar">
              <h3>IT 전력</h3>
              <Segmented label="기간" value={hours} onChange={setHours} options={[[1, '1시간'], [6, '6시간'], [24, '24시간']]} />
            </div>
            <LineChart height={160} label="데이터센터 IT 전력 추이" unit="kW" digits={0} minSpan={200} series={[{ name: 'IT 전력', color: 'var(--s1)', points: site.map((p) => [p.t, p.it]) }]} />
            <h3>냉방 전력</h3>
            <LineChart height={160} label="데이터센터 냉방 전력 추이" unit="kW" digits={0} minSpan={80} series={[{ name: '냉방 전력', color: 'var(--s1)', points: site.map((p) => [p.t, p.cooling]) }]} />
          </>
        )}
      </TabPanel>
      </div>
    </div>
  )
}
