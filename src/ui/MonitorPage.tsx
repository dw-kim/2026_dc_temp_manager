import { useEffect, useState } from 'react'
import { relativeHumidity } from '../sim/engine'
import { AREAS, CRACS, HALLS, HALL_LEVELS, LIMITS, RACKS, RACKS_PER_ROW, RACK_LEVELS, ROWS, hallsIn, sameSpot, sameSpotIn } from '../model/layout'
import { rackKw } from '../model/equipment'
import { changeControls, hottestRack, send, useApp, useHall } from '../store'
import { LineChart } from './LineChart'
import { useCooling, ALL_CRACS } from './cooling'
import { INLET, EQUIP, clock, inletStatus } from './format'
import { FloorMap, RackElevation } from './maps'
import { Legend, Segmented, Stat, StatusIcon, TabPanel } from './parts'

const LIMIT_LINES = [
  { value: LIMITS.recHigh, label: '권장 상한' },
  { value: LIMITS.allowHigh, label: '허용 상한' },
]
const SURGE_RACKS = RACKS.filter((r) => r.row.id === 'E' || r.row.id === 'F').map((r) => r.index)
const ALARMS_SHOWN = 100

type Side = 'rack' | 'crac' | 'trend' | 'alarm'

/** 스크롤 없이 한 화면에 담는다. 왼쪽은 평면도, 오른쪽은 누른 대상에 따라 바뀌는 탭. */
export function MonitorPage() {
  const snap = useHall((h) => h.snap)
  const rack = useApp((s) => s.rack)
  const hall = useApp((s) => s.hall)
  const live = useHall((h) => h.alarms).filter((a) => a.cleared === undefined).length
  const [toCrac] = useState(() => useApp.getState().toCrac)
  useEffect(() => useApp.setState({ toCrac: -1 }), [])
  const [side, setSide] = useState<Side>(toCrac < 0 ? 'rack' : 'crac')
  const [picked, setPicked] = useState({ hall, crac: toCrac })
  const [view, setView] = useState<'map' | 'table'>('map')

  const hottest = hottestRack(snap)
  const max = snap.rackMax[hottest]
  const over = RACKS.filter((r) => snap.rackMax[r.index] > LIMITS.recHigh).length
  const meanInlet = snap.inletT.reduce((a, b) => a + b, 0) / snap.inletT.length
  // 다른 탭이나 다른 홀을 보면 항온항습기 선택 표시를 지운다
  const crac = side === 'crac' && picked.hall === hall ? picked.crac : -1
  const openRack = (r: number) => {
    useApp.getState().selectRack(r)
    setSide('rack')
  }
  const openCrac = (i: number) => {
    // 한 번 더 누르면 선택을 푼다
    setPicked({ hall, crac: i === crac ? -1 : i })
    setSide('crac')
  }

  return (
    <div className="page fit">
      <div className="stats">
        <Stat label="최고 흡기온도" value={max.toFixed(1)} unit="°C" status={inletStatus(max)} note={RACKS[hottest].id} />
        <Stat label="권장 상한 초과 랙" value={String(over)} unit={`/ ${RACKS.length}`} status={over ? 'warning' : 'good'} note={`권장 ${LIMITS.recLow}–${LIMITS.recHigh}°C`} />
        <Stat label="평균 흡기 온습도" value={meanInlet.toFixed(1)} unit="°C" note={`상대습도 ${relativeHumidity(meanInlet, snap.dew).toFixed(0)}%`} />
        <Stat label="IT 전력" value={snap.energy.it.toFixed(0)} unit="kW" note={`전체 ${snap.energy.total.toFixed(0)}kW`} />
        <Stat label="냉방 전력" value={snap.energy.cooling.toFixed(1)} unit="kW" note={`외기 ${snap.outdoor.toFixed(1)}°C`} />
        <Stat label="PUE" value={snap.energy.pue.toFixed(2)} note="전체 전력 ÷ IT 전력" />
      </div>

      <div className="grid-monitor">
        <section className="panel" aria-label="랙별 최고 흡기온도">
          <header>
            <Location onRack={openRack} />
            <div className="aside">
              <Legend scale={INLET} label="최고 흡기" />
              <Segmented label="보기" value={view} onChange={setView} options={[['map', '평면도'], ['table', '표']]} />
            </div>
          </header>
          {view === 'map' ? (
            <FloorMap
              values={snap.rackMax} scale={INLET} selected={side === 'crac' ? undefined : rack} onSelect={openRack} selectedCrac={crac} onCrac={openCrac}
              cracOn={snap.controls.cracs.map((c) => c.on)} containment={snap.controls.containment}
              describe={(r) => `${RACKS[r].id} · 최고 흡기 ${snap.rackMax[r].toFixed(1)}°C · ${snap.rackKw[r].toFixed(1)}kW`}
            />
          ) : (
            <RackTable onSelect={openRack} />
          )}
        </section>

        <TabPanel<Side> label="상세" value={side} onChange={setSide} options={[['rack', '랙 상세'], ['crac', '항온항습기'], ['trend', '추이'], ['alarm', `알람 ${live}`]]}>
          {side === 'rack' && <RackDetail />}
          {side === 'crac' && <CoolingPanel key={hall} selected={crac} onSelect={openCrac} />}
          {side === 'trend' && <Trends />}
          {side === 'alarm' && <AlarmPanel onRack={openRack} />}
        </TabPanel>
      </div>
    </div>
  )
}

/** 층 → 구역 → 홀 → 열 → 랙 순서로 볼 위치를 고른다 */
function Location({ onRack }: { onRack(r: number): void }) {
  const hall = useApp((s) => s.hall)
  const rack = useApp((s) => s.rack)
  const setHall = useApp((s) => s.setHall)
  const { level, area } = HALLS[hall]
  const { row } = RACKS[rack]
  const n = rack % RACKS_PER_ROW
  return (
    <div className="location" role="group" aria-label="위치 선택">
      <select aria-label="층" value={level} onChange={(e) => setHall(sameSpot(hall, +e.target.value))}>
        {HALL_LEVELS.map((l) => <option key={l} value={l}>{l}층</option>)}
      </select>
      <select aria-label="구역" value={area} onChange={(e) => setHall(sameSpotIn(hall, +e.target.value))}>
        {AREAS.map((name, a) => <option key={name} value={a}>{name}</option>)}
      </select>
      <select aria-label="홀" value={hall} onChange={(e) => setHall(+e.target.value)}>
        {hallsIn(level, area).map((h) => <option key={h.index} value={h.index}>{h.id} {h.name}</option>)}
      </select>
      <select aria-label="열" value={row.index} onChange={(e) => onRack(+e.target.value * RACKS_PER_ROW + n)}>
        {ROWS.map((r) => <option key={r.id} value={r.index}>{r.id}열</option>)}
      </select>
      <select aria-label="랙 번호" value={n} onChange={(e) => onRack(row.index * RACKS_PER_ROW + +e.target.value)}>
        {Array.from({ length: RACKS_PER_ROW }, (_, i) => <option key={i} value={i}>{RACKS[row.index * RACKS_PER_ROW + i].id}</option>)}
      </select>
    </div>
  )
}

function RackDetail() {
  const snap = useHall((h) => h.snap)
  const rack = useApp((s) => s.rack)
  const inlet = Array.from(snap.inletT.slice(rack * RACK_LEVELS, (rack + 1) * RACK_LEVELS))
  return (
    <>
      <div className="bar">
        <h2>{RACKS[rack].id}</h2>
        <Legend scale={EQUIP} label="장비" />
      </div>
      <div className="split grow">
        <RackElevation layout={snap.layout} rack={rack} deviceT={snap.deviceT} />
        <div className="facts">
          <dl>
            <dt>최고 흡기</dt>
            <dd><StatusIcon s={inletStatus(snap.rackMax[rack])} /> {snap.rackMax[rack].toFixed(1)}°C</dd>
            <dt>현재 전력</dt>
            <dd>{snap.rackKw[rack].toFixed(1)}kW</dd>
            <dt>정격 합계</dt>
            <dd>{rackKw(snap.layout, rack).toFixed(1)}kW</dd>
            <dt>블랭킹 패널</dt>
            <dd>{snap.layout.blanking[rack] ? '설치' : '없음'}</dd>
          </dl>
          <table>
            <thead><tr><th>높이</th><th>흡기</th><th>습도</th></tr></thead>
            <tbody>
              {inlet.map((t, l) => (
                <tr key={l}>
                  <td>{['하단', '중하', '중간', '중상', '상단'][l]}</td>
                  <td>{t.toFixed(1)}°C</td>
                  <td>{relativeHumidity(t, snap.dew).toFixed(0)}%</td>
                </tr>
              )).reverse()}
            </tbody>
          </table>
          <button onClick={() => useApp.getState().setTab('guide')}>실장 바꿔 보기</button>
        </div>
      </div>
    </>
  )
}

function Trends() {
  const now = useHall((h) => h.snap.t)
  const history = useHall((h) => h.history)
  const rack = useApp((s) => s.rack)
  const [hours, setHours] = useState(6)
  const pts = history.filter((h) => h.t >= now - hours * 3600)
  return (
    <>
      <div className="bar">
        <h3>흡기온도</h3>
        <Segmented label="기간" value={hours} onChange={setHours} options={[[1, '1시간'], [6, '6시간'], [24, '24시간']]} />
      </div>
      <LineChart
        label="흡기온도 추이" unit="°C" limits={LIMIT_LINES}
        series={[
          { name: '홀 최고', color: 'var(--s2)', points: pts.map((h) => [h.t, h.maxInlet]) },
          { name: RACKS[rack].id, color: 'var(--s1)', points: pts.map((h) => [h.t, h.rackMax[rack]]) },
          { name: '랙 평균', color: 'var(--s3)', points: pts.map((h) => [h.t, h.avgInlet]) },
        ]}
      />
      <h3>PUE</h3>
      <LineChart label="PUE 추이" unit="" digits={3} minSpan={0.08} height={126} series={[{ name: 'PUE', color: 'var(--s1)', points: pts.map((h) => [h.t, h.pue]) }]} />
    </>
  )
}

function RackTable({ onSelect }: { onSelect(r: number): void }) {
  const snap = useHall((h) => h.snap)
  const rack = useApp((s) => s.rack)
  const rows = RACKS.map((r) => r.index).sort((a, b) => snap.rackMax[b] - snap.rackMax[a])
  return (
    <div className="scroll">
      <table>
        <thead><tr><th>랙</th><th>상태</th><th>최고 흡기</th><th>전력</th><th>정격</th><th /></tr></thead>
        <tbody>
          {rows.map((r) => {
            const st = inletStatus(snap.rackMax[r])
            return (
              <tr key={r} className={r === rack ? 'sel' : ''}>
                <td>{RACKS[r].id}</td>
                <td><StatusIcon s={st} /> {{ good: '정상', warning: '경고', critical: '위험' }[st]}</td>
                <td>{snap.rackMax[r].toFixed(1)}°C</td>
                <td>{snap.rackKw[r].toFixed(1)}kW</td>
                <td>{rackKw(snap.layout, r).toFixed(1)}kW</td>
                <td><button className="link" onClick={() => onSelect(r)}>상세</button></td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}

function AlarmPanel({ onRack }: { onRack(r: number): void }) {
  const alarms = useHall((h) => h.alarms)
  const hall = useApp((s) => s.hall)
  const { ack } = useApp.getState()
  const live = alarms.filter((a) => a.cleared === undefined)
  const shown = [...live.sort((a, b) => a.severity.localeCompare(b.severity) || b.since - a.since), ...alarms.filter((a) => a.cleared !== undefined)]
  return (
    <>
      <div className="bar">
        <span className="muted">발생 중 {live.length}건</span>
        {live.some((a) => !a.acked) && <button onClick={() => ack(hall)}>모두 확인</button>}
      </div>
      {shown.length === 0 ? (
        <p className="empty">발생한 알람이 없습니다.</p>
      ) : (
        <ul className="alarms scroll grow">
          {shown.slice(0, ALARMS_SHOWN).map((a) => (
            <li key={a.id} className={a.cleared !== undefined ? 'cleared' : ''}>
              <StatusIcon s={a.cleared !== undefined ? 'good' : a.severity} />
              <span className="what">
                {a.rack !== undefined ? <button className="link" onClick={() => onRack(a.rack!)}>{a.title}</button> : a.title}
              </span>
              <b>{a.value}</b>
              <time>{clock(a.since)}{a.cleared !== undefined && `–${clock(a.cleared)} 해제`}</time>
              {a.cleared === undefined && (a.acked ? <span className="muted">확인함</span> : <button onClick={() => ack(hall, a.id)}>확인</button>)}
            </li>
          ))}
          {shown.length > ALARMS_SHOWN && <li className="muted">외 {shown.length - ALARMS_SHOWN}건</li>}
        </ul>
      )}
    </>
  )
}

function CoolingPanel({ selected, onSelect }: { selected: number; onSelect(i: number): void }) {
  const hall = useApp((s) => s.hall)
  const snap = useHall((h) => h.snap)
  const { guide, settling, flow, temp } = useCooling()
  const allOn = snap.controls.cracs.every((c) => c.on)
  return (
    <>
      <div className="whole">
        <div className="bar">
          <h3>전체 {CRACS.length}대</h3>
          {guide((inlet, kw) => settling || <>권장 적용 시 {inlet}, {kw}</>)}
        </div>
        <div className="set"><span>급기 온도</span>{temp('전체', ALL_CRACS)}</div>
        <div className="set"><span>풍량</span>{flow('전체', ALL_CRACS)}</div>
      </div>
      <div className="scroll grow">
        <table className="cracs">
          <thead><tr><th>설비</th><th className="wide">급기</th><th>환기</th><th className="heat">제거 열량</th><th>급기 온도 설정 · 권장</th><th>풍량 · 권장</th><th>운전</th></tr></thead>
          <tbody>
            {CRACS.map((c, i) => {
              const k = snap.controls.cracs[i]
              const m = snap.cracs[i]
              return (
                <tr key={c.id} className={i === selected ? 'sel' : ''}>
                  <td><button className="link" aria-pressed={i === selected} onClick={() => onSelect(i)}>{c.id}</button></td>
                  <td className="wide">{k.on ? `${m.supply.toFixed(1)}°C` : '–'}</td>
                  <td>{m.ret.toFixed(1)}°C</td>
                  <td className="heat" title={`정격 ${c.capacityKw}kW`}>{m.heat.toFixed(0)}kW</td>
                  <td><div className="set">{temp(c.id, [i])}</div></td>
                  <td><div className="set">{flow(c.id, [i])}</div></td>
                  <td><button onClick={() => changeControls((x) => (x.cracs[i].on = !k.on))}>{k.on ? '정지' : '가동'}</button></td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      <div className="bar">
        <label className="check">
          <input type="checkbox" checked={snap.controls.containment} onChange={(e) => changeControls((x) => (x.containment = e.target.checked))} />
          냉복도 밀폐(컨테인먼트) 적용
        </label>
        <button className="push" onClick={() => changeControls((x) => x.cracs.forEach((c) => (c.on = !allOn)))}>{allOn ? '모두 정지' : '모두 가동'}</button>
        <button
          onClick={() => send(hall, snap.surging ? { type: 'clearSurge' } : { type: 'surge', racks: SURGE_RACKS, util: 0.98, ramp: 900, duration: 3600 * 3 })}
        >
          {snap.surging ? 'E·F열 부하 급증 해제' : 'E·F열 부하 급증 재현'}
        </button>
      </div>
    </>
  )
}
