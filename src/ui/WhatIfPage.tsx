import { useState } from 'react'
import { COLD_AISLES, CRACS, DY, NY, RACKS, ROWS } from '../model/layout'
import { solid, type Controls } from '../sim/engine'
import { analyze, changeControls, currentHall, useApp } from '../store'
import { Change, Compare } from './GuidePage'
import { EQUIP } from './format'
import { AirSlice } from './maps'
import { JobStatus, Legend, Panel, Slider, TabPanel, useJob } from './parts'

const DIFF_SPAN = 6
const FULL = COLD_AISLES.map(() => 100)

export function WhatIfPage() {
  const [c, setC] = useState<Controls>(() => structuredClone(currentHall().snap.controls))
  const hall = useApp((s) => s.hall)
  /** 냉복도별(마주 보는 두 열) 부하 배율 */
  const [loads, setLoads] = useState(FULL)
  const [view, setView] = useState<'slice' | 'table'>('slice')
  const [level, setLevel] = useState(3)
  const edit = (f: (c: Controls) => void) => {
    const n = structuredClone(c)
    f(n)
    setC(n)
  }
  const job = useJob(async (_p, controls: Controls, load: number[]) => {
    const sc = { ...controls, rackLoad: RACKS.map((r) => load[r.row.index >> 1] / 100) }
    const [base, next] = await Promise.all([analyze(hall, 'evaluate', [{}]), analyze(hall, 'evaluate', [{ controls: sc }])])
    return { base, next }
  })
  const r = job.result
  const set = (k: 'setpoint' | 'fan', v: number) => edit((x) => x.cracs.forEach((u) => (u[k] = v)))

  return (
    <div className="page fit one">
    <div className="grid-guide">
      <Panel title="가정할 조건">
        <div className="body">
        <div className="form scroll grow">
          <h3>냉각 설비</h3>
          <Slider label="급기 설정" min={16} max={27} step={0.5} unit="°C" value={c.cracs[0].setpoint} onChange={(v) => set('setpoint', v)} />
          <Slider label="풍량" min={30} max={100} step={1} unit="%" value={Math.round(c.cracs[0].fan * 100)} onChange={(v) => set('fan', v / 100)} />
          <h3>가동할 CRAC</h3>
          <div className="checks">
            {CRACS.map((u, i) => (
              <label className="check" key={u.id}>
                <input type="checkbox" checked={c.cracs[i].on} onChange={(e) => edit((x) => (x.cracs[i].on = e.target.checked))} />
                {u.id}
              </label>
            ))}
          </div>
          <label className="check">
            <input type="checkbox" checked={c.containment} onChange={(e) => edit((x) => (x.containment = e.target.checked))} />
            냉복도 밀폐
          </label>
          <Slider label="외기 일평균" min={-5} max={35} step={1} unit="°C" value={c.outdoorBase} onChange={(v) => edit((x) => (x.outdoorBase = v))} />
          <h3>열별 IT 부하 (현재 대비)</h3>
          {loads.map((v, i) => (
            <Slider
              key={i} label={`${ROWS[2 * i].id}·${ROWS[2 * i + 1].id}열`} min={50} max={150} step={5} unit="%" value={v}
              onChange={(n) => setLoads(loads.map((o, k) => (k === i ? n : o)))}
            />
          ))}
        </div>
        <div className="bar">
          <button className="primary" disabled={job.busy} onClick={() => void job.run(c, loads)}>열 해석 실행</button>
          <button onClick={() => { setC(structuredClone(currentHall().snap.controls)); setLoads(FULL) }}>현재 조건으로 초기화</button>
          {r && (
            <button onClick={() => changeControls((x) => { x.cracs = structuredClone(c.cracs); x.containment = c.containment })}>
              냉각 조건만 이 홀에 반영
            </button>
          )}
        </div>
        <JobStatus job={job} />
        </div>
      </Panel>
      {r ? (
        <TabPanel label="해석 결과" value={view} onChange={setView} options={[['slice', '공기 온도 단면'], ['table', '수치 비교']]}>
          <Change before={r.base} after={r.next} />
          {view === 'slice' ? (
            <>
              <div className="bar">
                <Slider label="단면 높이" min={0} max={NY - 1} step={1} unit={`층 (${((level + 0.5) * DY).toFixed(1)}m)`} value={level} onChange={setLevel} />
                <Legend scale={EQUIP} label="공기" />
                <div className="diff-legend"><span>차이 −{DIFF_SPAN}°C</span><i /><span>+{DIFF_SPAN}°C</span></div>
              </div>
              <div className="triple grow">
                <figure><figcaption>현재 조건</figcaption><AirSlice air={r.base.T} level={level} solid={solid} /></figure>
                <figure><figcaption>가정 조건</figcaption><AirSlice air={r.next.T} level={level} solid={solid} /></figure>
                <figure><figcaption>차이</figcaption><AirSlice air={r.next.T} base={r.base.T} level={level} span={DIFF_SPAN} solid={solid} /></figure>
              </div>
            </>
          ) : (
            <>
              <Compare before={r.base} after={r.next} labels={['현재 조건', '가정 조건']} />
              <p className="muted">
                0.6 × 0.6 × 0.42m 격자의 정상상태 해석입니다. 부력과 토출 제트는 계산하지 않으므로 조건 간 비교에 쓰고, 설계 확정 전에는 전용 CFD로 확인하세요.
              </p>
            </>
          )}
        </TabPanel>
      ) : (
        <Panel title="해석 결과"><p className="empty">조건을 바꾸고 열 해석 실행을 누르면 현재 조건과 나란히 비교합니다.</p></Panel>
      )}
    </div>
    </div>
  )
}
