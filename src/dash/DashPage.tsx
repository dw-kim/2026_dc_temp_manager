/** 에너지·지속가능성 대시보드. 벽면 화면에 띄울 수 있게 전체 화면을 지원한다. */
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { CRACS, HALLS } from '../model/layout'
import { useApp } from '../store'
import { LineChart } from '../ui/LineChart'
import { clock, day } from '../ui/format'
import { StatusIcon } from '../ui/parts'
import { ASSUME, GRID_CO2, mergeHistory, rules, summarize, type Rule } from './data'
import { Dial } from './Dial'

const HOUR = 3600
/** 어두운 바탕에서 색약이어도 이웃끼리 구분되는지 검사한 순서다 */
const COLORS = ['#3987e5', '#199e70', '#9085e9']
const CYAN = '#35c3ff'
const pct = (v: number) => `${(v * 100).toFixed(0)}%`
const mw = (kw: number, d = 2) => (kw / 1000).toFixed(d)

const Assumed = () => <em className="assumed" title="시뮬레이션에 없어 정해 둔 값으로 계산했습니다">가정</em>

function Panel({ title, en, area, children }: { title: string; en: string; area: string; children: ReactNode }) {
  return (
    <section className="hud-panel" style={{ gridArea: area }}>
      <header><h2>{title}</h2><span aria-hidden>{en}</span></header>
      {children}
    </section>
  )
}

/** 패널에 남는 높이를 재서 차트에 넘긴다 */
function Fill({ children }: { children(height: number): ReactNode }) {
  const ref = useRef<HTMLDivElement>(null)
  const [h, setH] = useState(120)
  useEffect(() => {
    const o = new ResizeObserver(([e]) => setH(Math.max(80, Math.floor(e.contentRect.height))))
    o.observe(ref.current!)
    return () => o.disconnect()
  }, [])
  return <div ref={ref} className="fill"><div>{children(h)}</div></div>
}

/** 눈금이 나뉜 막대. 1을 넘으면 용량 초과다. */
function Bar({ label, value, note }: { label: string; value: number; note: string }) {
  return (
    <div className="seg-bar">
      <span>{label}</span>
      <b>{value > 1 && <StatusIcon s="critical" />} {pct(value)}</b>
      <i role="meter" aria-label={label} aria-valuenow={Math.round(value * 100)} aria-valuemin={0} aria-valuemax={100}><i style={{ width: pct(Math.min(1, value)) }} /></i>
      <small>{note}</small>
    </div>
  )
}

/** 계기판 네 귀퉁이의 작은 지표. fill은 고리를 채우는 비율이고 비율이 아닌 지표에는 없다. */
function Satellite({ code, name, value, unit, fill }: { code: string; name: string; value: string; unit: string; fill?: number }) {
  const L = 2 * Math.PI * 44
  return (
    <div className="sat">
      <div>
        <svg viewBox="0 0 100 100" aria-hidden>
          <circle cx="50" cy="50" r="44" className={fill === undefined ? 'plain' : 'track'} />
          {fill !== undefined && fill > 0 && <circle cx="50" cy="50" r="44" className="value" strokeDasharray={`${L * fill} ${L}`} transform="rotate(-90 50 50)" />}
        </svg>
        <b>{value}</b>
        <small>{unit}</small>
      </div>
      <p><b>{code}</b> <Assumed /><br />{name}</p>
    </div>
  )
}

/** 전산홀마다 한 줄로 세운 항온항습기. 밝을수록 풍량이 크다. */
function UnitMatrix({ onHall }: { onHall(hall: number): void }) {
  const halls = useApp((s) => s.halls)
  const { showCrac } = useApp.getState()
  return (
    <div className="matrix">
      {HALLS.map((h) => {
        const { cracs, controls } = halls[h.index].snap
        const off = controls.cracs.filter((c) => !c.on).length
        return (
          <div key={h.id}>
            {cracs.map((c, i) => {
              const on = controls.cracs[i].on
              const name = `${h.id} ${CRACS[i].id} ${on ? `풍량 ${pct(c.fan)}` : '정지'}`
              // 192칸을 탭 키로 모두 거치지 않게, 키보드로는 아래 홀 번호로 들어가서 고른다
              return <button key={i} tabIndex={-1} aria-label={name} title={name} onClick={() => showCrac(h.index, i)}><i className={on ? '' : 'off'} style={on ? { opacity: 0.2 + 0.8 * c.fan } : undefined} /></button>
            })}
            <button className="no" aria-label={`${h.id} 항온항습기 ${CRACS.length}대 중 ${off}대 정지`} onClick={() => onHall(h.index)}>{h.index + 1}</button>
          </div>
        )
      })}
    </div>
  )
}

/** RE100이 권고하는 중간 목표 */
const ROAD = [{ year: 2030, v: 0.6 }, { year: 2040, v: 0.9 }, { year: 2050, v: 1 }]

const STATE: Record<Rule['state'], ReactNode> = {
  scope: <><i className="mark" />적용 규모</>,
  out: '규모 미만',
  good: <><StatusIcon s="good" /> 충족</>,
  warning: <><StatusIcon s="warning" /> 미달</>,
}

export default function DashPage() {
  const halls = useApp((s) => s.halls)
  const { setTab, setHall } = useApp.getState()
  const root = useRef<HTMLDivElement>(null)
  const [full, setFull] = useState(false)
  useEffect(() => {
    const on = () => setFull(document.fullscreenElement !== null)
    document.addEventListener('fullscreenchange', on)
    return () => document.removeEventListener('fullscreenchange', on)
  }, [])

  const now = halls[0].snap.t
  const s = summarize(halls)
  // 기록은 1분마다 늘어나므로 그때만 다시 합친다
  const stamp = halls[0].history[halls[0].history.length - 1].t
  const recent = useMemo(() => mergeHistory(halls.map((h) => h.history)).filter((p) => p.t >= stamp - 6 * HOUR), [stamp])
  const parts = [{ name: 'IT 장비', kw: s.it, color: COLORS[0] }, { name: '냉각', kw: s.cooling, color: COLORS[1] }, { name: 'UPS·배전 손실과 조명', kw: s.losses, color: COLORS[2] }]
  const { transformer, ups, generator } = ASSUME
  const openHall = (hall: number) => {
    setHall(hall)
    setTab('monitor')
  }

  return (
    <div className="dash" ref={root}>
      <header className="hud-top">
        <dl>
          <div><dt>총 수전 전력</dt><dd>{mw(s.total)}<small>MW</small></dd></div>
          <div><dt>IT 전력</dt><dd>{mw(s.it)}<small>MW</small></dd></div>
        </dl>
        <div className="hud-title">
          <h1>에너지·지속가능성 현황</h1>
          <p>가상 {day(now)}일차 {clock(now)}</p>
        </div>
        <div className="hud-right">
          <dl>
            <div><dt>외기 온도</dt><dd>{s.outdoor.toFixed(1)}<small>°C</small></dd></div>
            <div><dt>시간당 탄소 배출</dt><dd>{s.co2PerHour.toFixed(1)}<small>tCO₂</small></dd></div>
          </dl>
          <button aria-label={full ? '전체 화면 끝내기' : '전체 화면'} title={full ? '전체 화면 끝내기' : '전체 화면'} onClick={() => void (full ? document.exitFullscreen() : root.current!.requestFullscreen())}>
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" /></svg>
          </button>
        </div>
      </header>

      <div className="hud-body">
        <Panel title="전력 공급·배전" en="POWER" area="power">
          <ol className="chain" aria-label="전력이 지나는 순서">
            <li><b>154kV</b>수전</li><li><b>{transformer.n}대</b>주변압기</li><li><b>{ups.n}대</b>UPS</li><li><b>{mw(s.it, 1)}MW</b>IT 장비</li>
          </ol>
          <div className="split-bar">
            <div>{parts.map((p) => <i key={p.name} style={{ flexGrow: p.kw, background: p.color }} title={`${p.name} ${mw(p.kw)}MW`} />)}</div>
            <ul>{parts.map((p) => <li key={p.name}><i style={{ background: p.color }} />{p.name}<b>{mw(p.kw)}MW</b></li>)}</ul>
          </div>
          <h3>설비 대수와 부하율 <Assumed /></h3>
          <div className="bars">
            <Bar label="주변압기" value={s.transformerLoad} note={`${transformer.mva}MVA ${transformer.n}대, 1대 정지 시 ${pct(s.transformerN1)}`} />
            <Bar label="UPS" value={s.upsLoad} note={`${ups.mw}MW ${ups.n}대`} />
            <Bar label="정전 시 비상발전기" value={s.generatorLoad} note={`${generator.mw}MW ${generator.n}대, ${s.generatorSpare >= 0 ? `여유 ${s.generatorSpare}대` : `부족 ${-s.generatorSpare}대`}`} />
          </div>
        </Panel>

        <Panel title="냉각·공조" en="COOLING" area="cooling">
          <dl className="cells">
            <div><dt>냉동기</dt><dd>{mw(s.chiller)}<small>MW</small></dd></div>
            <div><dt>송풍기</dt><dd>{mw(s.fans)}<small>MW</small></dd></div>
            <div><dt>냉동기 효율(COP)</dt><dd>{Number.isNaN(s.cop) ? '–' : s.cop.toFixed(1)}</dd></div>
            <div><dt>평균 급기</dt><dd>{s.on ? s.supply.toFixed(1) : '–'}<small>°C</small></dd></div>
            <div><dt>평균 환기</dt><dd>{s.on ? s.ret.toFixed(1) : '–'}<small>°C</small></dd></div>
            <div><dt>냉각 용량 사용</dt><dd>{s.capacity ? pct(s.heat / s.capacity) : '–'}</dd></div>
          </dl>
          <h3>항온항습기 {s.on} / {s.units}대 가동 <span className="matrix-key">풍량 <i style={{ opacity: 0.2 }} /><i style={{ opacity: 0.6 }} /><i /> 정지 <i className="off" /></span></h3>
          <UnitMatrix onHall={openHall} />
        </Panel>

        <section className="hud-center" aria-label="에너지 효율·지속가능성 지표">
          <Dial pue={s.pue} parts={parts} onHall={openHall} />
          <Satellite code="CUE" name="탄소 사용 효율" value={s.cue.toFixed(2)} unit="kg/kWh" />
          <Satellite code="WUE" name="물 사용 효율" value={s.wue.toFixed(2)} unit="L/kWh" />
          <Satellite code="REF" name="재생에너지 비율" value={pct(s.ref)} unit="전체 대비" fill={s.ref} />
          <Satellite code="ERF" name="폐열 재이용" value={pct(s.erf)} unit={s.erf ? '전체 대비' : '회수 없음'} fill={s.erf} />
        </section>

        <Panel title="PUE, 최근 6시간" en="EFFICIENCY" area="pue">
          <Fill>{(h) => <LineChart height={h} label="PUE 추이" unit="" digits={3} minSpan={0.04} area series={[{ name: 'PUE', color: CYAN, points: recent.map((p) => [p.t, p.pue]) }]} />}</Fill>
        </Panel>
        <Panel title="총 수전 전력(MW), 최근 6시간" en="LOAD" area="load">
          <Fill>{(h) => <LineChart height={h} label="총 수전 전력 추이" unit="MW" digits={2} minSpan={1} area series={[{ name: '총 수전 전력', color: CYAN, points: recent.map((p) => [p.t, p.total / 1000]) }]} />}</Fill>
        </Panel>

        <Panel title="재생에너지·탄소중립" en="GREEN ENERGY" area="green">
          <h3>조달 방식별 비율 <Assumed /></h3>
          <div className="split-bar">
            <div>
              {ASSUME.green.map((g, i) => <i key={g.name} style={{ flexGrow: g.share, background: COLORS[i] }} title={`${g.name} ${pct(g.share)}`} />)}
              <i className="grid-power" style={{ flexGrow: 1 - s.ref }} title={`일반 계통 전력 ${pct(1 - s.ref)}`} />
            </div>
            <ul>
              {ASSUME.green.map((g, i) => <li key={g.name}><i style={{ background: COLORS[i] }} />{g.name}<b>{pct(g.share)}</b></li>)}
              <li><i className="grid-power" />일반 계통 전력<b>{pct(1 - s.ref)}</b></li>
            </ul>
          </div>
          <h3>RE100 중간 목표까지</h3>
          <ul className="road">
            {ROAD.map((r) => (
              <li key={r.year}>
                <span>{r.year}년 {pct(r.v)}</span>
                <i><i style={{ width: pct(s.ref) }} /><u style={{ left: pct(r.v) }} /></i>
                <b>{s.ref >= r.v ? '달성' : `${((r.v - s.ref) * 100).toFixed(0)}%p 부족`}</b>
              </li>
            ))}
          </ul>
          <dl className="cells two">
            <div><dt>연간 환산 배출</dt><dd>{(s.co2Year / 10000).toFixed(1)}<small>만t</small></dd></div>
            <div><dt>재생에너지 차감 후 <Assumed /></dt><dd>{((s.co2Year * (1 - s.ref)) / 10000).toFixed(1)}<small>만t</small></dd></div>
          </dl>
        </Panel>

        <Panel title="국내외 규제·정책" en="REGULATIONS" area="rules">
          <table className="rules">
            <thead><tr><th>항목과 기준</th><th>현재</th><th>판정</th></tr></thead>
            <tbody>
              {rules(s).map((r) => (
                <tr key={r.name}>
                  <td><b>{r.name}</b><small>{r.region}, {r.rule}</small></td>
                  <td>{r.ours}</td>
                  <td className={r.state}>{STATE[r.state]}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Panel>
      </div>
      <p className="basis">
        연간 값은 현재 부하가 1년 이어진다고 보고, 탄소는 국가 전력배출계수 {GRID_CO2}tCO₂eq/MWh로 계산했습니다. 규제 기준은 2026년 12월 확인 내용이며 해외 항목은 비교용입니다. 독일 EnEfG는 완화 개정이 진행 중입니다.
      </p>
    </div>
  )
}
