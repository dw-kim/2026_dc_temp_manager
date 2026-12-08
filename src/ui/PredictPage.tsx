import { useState } from 'react'
import { CRACS, LIMITS, RACKS } from '../model/layout'
import { SCORE_AT, analyze, changeControls, useApp, useHall } from '../store'
import { LineChart } from './LineChart'
import { Compare } from './GuidePage'
import { INLET, clock, signed, inletStatus } from './format'
import { FloorMap } from './maps'
import { JobStatus, Legend, Panel, Segmented, StatusIcon, useJob } from './parts'

export function PredictPage() {
  const [mode, setMode] = useState<'forecast' | 'cooling'>('forecast')
  return (
    <div className="page fit">
      <div className="row-filter">
        <Segmented label="작업" value={mode} onChange={setMode} options={[['forecast', '핫스팟 예측'], ['cooling', '냉각 최적화']]} />
      </div>
      {mode === 'forecast' && <ForecastSection />}
      {/* 예측을 보고 와도 최적화 결과가 남도록 숨기기만 한다 */}
      <div className="pane" hidden={mode !== 'cooling'}><CoolingSection /></div>
    </div>
  )
}

function ForecastSection() {
  const f = useHall((h) => h.forecast)
  const history = useHall((h) => h.history)
  const rack = useApp((s) => s.rack)
  const selectRack = useApp((s) => s.selectRack)
  const scores = useHall((h) => h.scores)
  const controls = useHall((h) => h.snap.controls)
  const [ahead, setAhead] = useState(15)
  if (!f) return <Panel title="핫스팟 예측"><p className="empty">첫 예측을 계산하고 있습니다.</p></Panel>

  const at = f.rackMax[ahead]
  // 현재는 정상이지만 30분 안에 권장 상한을 넘을 랙과, 이미 넘은 랙
  const risks = RACKS.map((r) => {
    const series = f.rackMax.map((m) => m[r.index])
    return { r, now: series[0], peak: Math.max(...series), cross: series.findIndex((v) => v > LIMITS.recHigh) }
  })
    .filter((x) => x.cross >= 0)
    .sort((a, b) => b.peak - a.peak)
  const past = history.filter((h) => h.t >= f.from - 3600 && h.t <= f.from)
  const since = history.filter((h) => h.t >= f.from)
  const avg = (k: 'model' | 'persistence') => scores.reduce((a, s) => a + s[k], 0) / scores.length

  return (
    <div className="grid-monitor">
      <Panel
        title={`${ahead}분 뒤 예상 흡기온도`}
        aside={
          <>
            <Legend scale={INLET} label="흡기" />
            <Segmented label="예측 시점" value={ahead} onChange={setAhead} options={[[5, '5분'], [15, '15분'], [30, '30분']]} />
          </>
        }
      >
        <div className="body">
        <div className="grow">
        <FloorMap values={at} scale={INLET} selected={rack} onSelect={selectRack}
          cracOn={controls.cracs.map((c) => c.on)} containment={controls.containment}
          describe={(r) => `${RACKS[r].id} ${f.rackMax[0][r].toFixed(1)} → ${at[r].toFixed(1)}°C`} />
        </div>
        <p className="muted">{clock(f.from)} 기준 예측. 최근 10분의 부하 추세를 이어 붙여 열 해석을 30분 앞으로 돌리며, 5분마다 또는 운전 조건이 바뀔 때 갱신합니다.</p>
        </div>
      </Panel>
      <Panel title={`${RACKS[rack].id} 예측`}>
        <div className="body">
          <LineChart
            label={`${RACKS[rack].id} 흡기온도 예측`} unit="°C" limits={[{ value: LIMITS.recHigh, label: '권장 상한' }, { value: LIMITS.allowHigh, label: '허용 상한' }]}
            series={[
              { name: '측정', color: 'var(--s1)', points: [...past, ...since].map((h) => [h.t, h.rackMax[rack]]) },
              { name: '예측', color: 'var(--s2)', dashed: true, points: f.rackMax.map((m, i) => [f.from + i * 60, m[rack]]) },
            ]}
          />
          <h2>30분 안의 핫스팟</h2>
          {risks.length === 0 ? (
            <p className="verdict"><StatusIcon s="good" />권장 상한을 넘을 것으로 보이는 랙이 없습니다.</p>
          ) : (
            <div className="scroll grow">
              <table>
                <thead><tr><th>랙</th><th>현재</th><th>30분 내 최고</th><th>상한 초과 시점</th></tr></thead>
                <tbody>
                  {risks.map(({ r, now, peak, cross }) => (
                    <tr key={r.id}>
                      <td><button className="link" onClick={() => selectRack(r.index)}>{r.id}</button></td>
                      <td>{now.toFixed(1)}°C</td>
                      <td><StatusIcon s={inletStatus(peak)} /> {peak.toFixed(1)}°C</td>
                      <td>{cross === 0 ? '이미 초과' : `${cross}분 뒤`}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <h2>예측 정확도</h2>
          {scores.length === 0 ? (
            <p className="muted">예측 후 {SCORE_AT}분(가상 시간)이 지나면 실제 값과 비교해 표시합니다.</p>
          ) : (
            <p>
              {SCORE_AT}분 뒤 예측의 평균 오차 <b>{avg('model').toFixed(2)}°C</b>, 현재값이 유지된다고 볼 때의 오차 {avg('persistence').toFixed(2)}°C ({scores.length}회 비교).
              <br />
              <span className="muted">가상 데이터와 예측이 같은 열 모델을 쓰므로 실제 현장보다 오차가 작게 나옵니다.</span>
            </p>
          )}
        </div>
      </Panel>
    </div>
  )
}

function CoolingSection() {
  const [limit, setLimit] = useState(26)
  const [applied, setApplied] = useState(false)
  const hall = useApp((s) => s.hall)
  const job = useJob((p, l: number) => analyze(hall, 'cooling', [l], p))
  const plan = job.result
  const save = plan ? plan.current.energy.cooling - plan.best.energy.cooling : 0
  return (
    <Panel title="냉각 최적화">
      <div className="body">
      <div className="row-filter">
        <label className="inline">
          최고 흡기온도 목표
          <select value={limit} onChange={(e) => setLimit(+e.target.value)}>
            {[24, 25, 26, 27].map((v) => <option key={v} value={v}>{v}°C 이하</option>)}
          </select>
        </label>
        <button className="primary" disabled={job.busy} onClick={() => { setApplied(false); void job.run(limit) }}>최적 운전점 찾기</button>
        <JobStatus job={job} />
      </div>
      {plan ? (
        <>
          <p className="verdict">
            <StatusIcon s={plan.feasible ? 'good' : 'warning'} />
            {!plan.feasible
              ? `현재 부하와 실장으로는 ${plan.limit}°C 이하를 만들 수 없습니다. 가장 낮출 수 있는 값은 ${plan.best.maxInlet.toFixed(1)}°C입니다. 실장 재배치나 냉복도 밀폐를 함께 검토하세요.`
              : save >= 0
                ? `목표 온도를 지키면서 냉방 전력을 ${save.toFixed(1)}kW (${((save / plan.current.energy.cooling) * 100).toFixed(0)}%) 줄일 수 있습니다.`
                : `현재 최고 흡기온도가 목표보다 높습니다. 목표를 맞추려면 냉방 전력이 ${(-save).toFixed(1)}kW 더 필요합니다.`}
          </p>
          <div className="grid-2">
            <Compare before={plan.current} after={plan.best} labels={['현재 설정', '추천 설정']} />
            <table>
              <thead><tr><th>설비</th><th>급기 설정</th><th>풍량</th></tr></thead>
              <tbody>
                {CRACS.map((c, i) => {
                  const k = plan.controls.cracs[i]
                  return k.on ? (
                    <tr key={c.id}><td>{c.id}</td><td>{k.setpoint}°C</td><td>{Math.round(k.fan * 100)}%</td></tr>
                  ) : (
                    <tr key={c.id}><td>{c.id}</td><td colSpan={2}>정지 중</td></tr>
                  )
                })}
              </tbody>
            </table>
          </div>
          <div className="row-filter">
            <button
              className="primary" disabled={applied}
              onClick={() => {
                // 계산 중에 바뀌었을 수 있는 가동 여부·밀폐 상태는 건드리지 않는다
                changeControls((x) => x.cracs.forEach((c, i) => {
                  c.setpoint = plan.controls.cracs[i].setpoint
                  c.fan = plan.controls.cracs[i].fan
                }))
                setApplied(true)
              }}
            >
              {applied ? '적용됨' : '추천 설정 적용'}
            </button>
            <span className="muted">현재 부하 기준의 정상상태 해석 {plan.evaluated}회 결과입니다. PUE {signed(plan.best.energy.pue - plan.current.energy.pue, 3)}</span>
          </div>
        </>
      ) : (
        <p className="empty">목표 온도를 지키면서 냉방 전력이 가장 적은 급기온도와 CRAC별 풍량을 찾습니다.</p>
      )}
      </div>
    </Panel>
  )
}
