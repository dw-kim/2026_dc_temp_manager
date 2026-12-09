import { Suspense, lazy } from 'react'
import { AREAS, HALLS, HALL_LEVELS, hallsIn, sameSpot } from './model/layout'
import { useApp, type Tab } from './store'
import { GuidePage } from './ui/GuidePage'
import { MonitorPage } from './ui/MonitorPage'
import { PredictPage } from './ui/PredictPage'
import { SitePage } from './ui/SitePage'
import { WhatIfPage } from './ui/WhatIfPage'
import { clock, day } from './ui/format'
import { Segmented, StatusIcon } from './ui/parts'

const DashPage = lazy(() => import('./dash/DashPage'))
const TwinPage = lazy(() => import('./twin/TwinPage'))

const TABS: [Tab, string][] = [
  ['dash', '대시보드'],
  ['site', '전체 현황'],
  ['monitor', '모니터링'],
  ['twin', '3D 트윈'],
  ['guide', '실장 가이드'],
  ['predict', '예측·최적화'],
  ['whatif', '열 해석'],
]

export function App() {
  const tab = useApp((s) => s.tab)
  const setTab = useApp((s) => s.setTab)
  const speed = useApp((s) => s.speed)
  const setSpeed = useApp((s) => s.setSpeed)
  const t = useApp((s) => s.halls[0]?.snap.t)
  const hall = useApp((s) => s.hall)
  const loaded = useApp((s) => s.loaded)
  const setHall = useApp((s) => s.setHall)
  const critical = useApp((s) => s.halls.reduce((n, h) => n + h.alarms.filter((a) => a.cleared === undefined && a.severity === 'critical').length, 0))
  const warning = useApp((s) => s.halls.reduce((n, h) => n + h.alarms.filter((a) => a.cleared === undefined && a.severity === 'warning').length, 0))
  return (
    <>
      <header className="top">
        <h1>DC 열 관리</h1>
        <nav>
          {TABS.map(([id, name]) => (
            <button key={id} aria-current={tab === id ? 'page' : undefined} onClick={() => setTab(id)}>{name}</button>
          ))}
        </nav>
        <div className="top-right">
          {t !== undefined && tab !== 'site' && tab !== 'dash' && (
            <div className="where">
              <select aria-label="층" value={HALLS[hall].level} onChange={(e) => setHall(sameSpot(hall, +e.target.value))}>
                {HALL_LEVELS.map((l) => <option key={l} value={l}>{l}층</option>)}
              </select>
              <select aria-label="전산홀" value={hall} onChange={(e) => setHall(+e.target.value)}>
                {AREAS.map((name, a) => (
                  <optgroup key={name} label={name}>
                    {hallsIn(HALLS[hall].level, a).map((h) => <option key={h.id} value={h.index}>{h.id} {h.name}</option>)}
                  </optgroup>
                ))}
              </select>
            </div>
          )}
          <button className="alarm-count" onClick={() => setTab('site')} aria-label={`위험 ${critical}건, 경고 ${warning}건`}>
            <StatusIcon s="critical" /> {critical} <StatusIcon s="warning" /> {warning}
          </button>
          {t !== undefined && <span className="clock">가상 {day(t)}일차 <b>{clock(t)}{speed > 0 && speed <= 10 && `:${String(Math.floor(t % 60)).padStart(2, '0')}`}</b></span>}
          <Segmented label="재생 속도" value={speed} onChange={setSpeed} options={[[0, '정지'], [1, '1×'], [10, '10×'], [60, '60×'], [300, '300×']]} />
        </div>
      </header>
      <main>
        {t === undefined ? (
          <p className="empty loading" role="status">전산홀 {HALLS.length}개의 지난 6시간을 계산하고 있습니다. {loaded}개 완료</p>
        ) : (
          <Suspense fallback={<p className="empty loading">3D 화면을 불러오고 있습니다.</p>}>
            {tab === 'dash' && <DashPage />}
            {tab === 'site' && <SitePage />}
            {tab === 'monitor' && <MonitorPage />}
            {tab === 'twin' && <TwinPage />}
            {tab === 'guide' && <GuidePage key={hall} />}
            {tab === 'predict' && <PredictPage key={hall} />}
            {tab === 'whatif' && <WhatIfPage key={hall} />}
          </Suspense>
        )}
      </main>
    </>
  )
}
