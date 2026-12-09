import { useEffect, useRef, useState } from 'react'
import { CATALOG, GAP_U, RACK_LIMIT_KW, RACK_U, checkFit, freeSlots, rackKw, uLabel, type EquipType, type Layout } from '../model/equipment'
import { AREAS, HALLS, HALL_LEVELS, LIMITS, RACKS, ROWS } from '../model/layout'
import { addDevices, newDevice, type FieldResult } from '../sim/analysis'
import { analyze, changeLayout, currentHall, planPlacement, useApp, type SitePick } from '../store'
import { EQUIP, INLET, signed, inletStatus } from './format'
import { FloorMap, RackElevation } from './maps'
import { JobStatus, Legend, Panel, Segmented, StatusIcon, TabPanel, forget, useJob, useKept } from './parts'

type Mode = 'new' | 'layout' | 'manual'
const TYPES = Object.values(CATALOG)

export function GuidePage() {
  const [mode, setMode] = useKept<Mode>('guide/mode', 'new')
  const [util, setUtil] = useKept('guide/util', 80)
  return (
    <div className="page fit">
      <div className="row-filter">
        <Segmented label="작업" value={mode} onChange={setMode} options={[['new', '신규 장비 위치 추천'], ['layout', '기존 장비 재배치'], ['manual', '직접 실장해 보기']]} />
        <label className="inline">
          계획 부하
          <select value={util} onChange={(e) => { forget('new/', 're/'); setUtil(+e.target.value) }}>
            {[50, 65, 80, 100].map((u) => <option key={u} value={u}>{u}%</option>)}
          </select>
        </label>
        <span className="muted">모든 장비가 이 사용률로 돌 때의 정상상태 온도로 비교합니다.</span>
      </div>
      {mode === 'new' && <NewEquipment key={util} util={util / 100} />}
      {mode === 'layout' && <Rearrange key={util} util={util / 100} />}
      {mode === 'manual' && <Manual util={util / 100} />}
    </div>
  )
}

export function Compare({ before, after, labels = ['현재', '적용 후'] }: { before: FieldResult; after: FieldResult; labels?: [string, string] }) {
  const over = (f: FieldResult) => Array.from(f.rackMax).filter((v) => v > LIMITS.recHigh).length
  const rows: [string, string, string, string][] = [
    ['최고 흡기온도', `${before.maxInlet.toFixed(1)}°C (${RACKS[before.hottest].id})`, `${after.maxInlet.toFixed(1)}°C (${RACKS[after.hottest].id})`, `${signed(after.maxInlet - before.maxInlet)}°C`],
    ['권장 상한 초과 랙', `${over(before)}개`, `${over(after)}개`, signed(over(after) - over(before), 0)],
    ['IT 전력', `${before.energy.it.toFixed(0)}kW`, `${after.energy.it.toFixed(0)}kW`, `${signed(after.energy.it - before.energy.it, 0)}kW`],
    ['냉방 전력', `${before.energy.cooling.toFixed(1)}kW`, `${after.energy.cooling.toFixed(1)}kW`, `${signed(after.energy.cooling - before.energy.cooling)}kW`],
    ['PUE', before.energy.pue.toFixed(3), after.energy.pue.toFixed(3), signed(after.energy.pue - before.energy.pue, 3)],
  ]
  return (
    <table className="compare">
      <thead><tr><th /><th>{labels[0]}</th><th>{labels[1]}</th><th>차이</th></tr></thead>
      <tbody>{rows.map((r) => <tr key={r[0]}>{r.map((c, i) => <td key={i}>{c}</td>)}</tr>)}</tbody>
    </table>
  )
}

/** 표를 열지 않아도 보이는 한 줄 요약 */
export function Change({ before, after }: { before: FieldResult; after: FieldResult }) {
  return (
    <p>
      최고 흡기 {before.maxInlet.toFixed(1)} → <StatusIcon s={inletStatus(after.maxInlet)} /> <b>{after.maxInlet.toFixed(1)}°C</b>, 냉방 전력 {before.energy.cooling.toFixed(0)} → <b>{after.energy.cooling.toFixed(0)}kW</b>
    </p>
  )
}

function Verdict({ before, after: f }: { before: FieldResult; after: FieldResult }) {
  const s = inletStatus(f.maxInlet)
  const already = before.maxInlet > LIMITS.recHigh
  return (
    <p className="verdict">
      <StatusIcon s={s} />
      {s === 'good'
        ? '적용 후 모든 랙이 권장 범위 안에 있습니다.'
        : `적용 후 ${RACKS[f.hottest].id}의 흡기온도가 ${f.maxInlet.toFixed(1)}°C로 권장 상한 ${LIMITS.recHigh}°C를 넘습니다. ${already ? '적용 전에도 넘던 상태이니' : '새로 넘게 되니'} 재배치와 함께 풍량 증가나 냉복도 밀폐를 검토하세요.`}
    </p>
  )
}

// ── 신규 장비 ────────────────────────────────────────────────
function NewEquipment({ util }: { util: number }) {
  const current = useApp((s) => s.hall)
  const showRack = useApp((s) => s.showRack)
  const [type, setType] = useKept<EquipType>('new/type', 'gpu')
  const [qty, setQty] = useKept('new/qty', 4)
  // 찾을 범위. 층·구역·홀·랙마다 여러 개를 고를 수 있고, 아무것도 고르지 않으면 전부다
  const [floors, setFloors] = useKept<number[]>('new/floors', [])
  const [areas, setAreas] = useKept<number[]>('new/areas', [])
  const [hallPick, setHallPick] = useKept<number[]>('new/halls', [])
  const [racks, setRacks] = useKept<number[]>('new/racks', [])
  /** 층·구역 조건에 맞는 홀 */
  const pool = HALLS.filter((h) => (!floors.length || floors.includes(h.level)) && (!areas.length || areas.includes(h.area)))
  const within = hallPick.length ? pool.filter((h) => hallPick.includes(h.index)) : pool
  const one = within.length === 1 ? within[0].index : null
  const oneLayout = useApp((st) => (one === null ? null : st.halls[one].snap.layout))
  /** 층·구역을 바꾸면 그 밖의 홀은 선택에서 뺀다 */
  const narrow = (f: number[], a: number[]) => {
    setFloors(f)
    setAreas(a)
    setHallPick(hallPick.filter((i) => (!f.length || f.includes(HALLS[i].level)) && (!a.length || a.includes(HALLS[i].area))))
  }
  const here = () => {
    setFloors([HALLS[current].level])
    setAreas([])
    setHallPick([current])
    setRacks([])
  }
  const [useEmpty, setUseEmpty] = useKept('new/empty', true)
  const [shown, setShown] = useKept('new/shown', 0)
  const [view, setView] = useKept<'map' | 'rank' | 'after'>('new/view', 'map')
  const applied = useApp((s) => s.added)
  const setApplied = (added: typeof applied) => useApp.setState({ added })
  const job = useJob(async (p, t: EquipType, n: number, halls: number[], empty: boolean, only: number[] | null) => {
    const r = { ...(await planPlacement(halls, t, n, util, empty, p, only)), useEmpty: empty, only }
    setShown(r.picks[0]?.hall ?? halls[0])
    return r
  }, 'new/plan')
  const plan = job.result
  const s = CATALOG[type]
  const at = plan?.halls.find((h) => h.hall === shown)
  const where = (o: SitePick) => `${HALLS[o.hall].id} ${RACKS[o.rack].id} ${uLabel(o.u, CATALOG[plan!.type].u)}`
  /** 보고 있는 홀의 랙별 배치 순서 번호 */
  const orders = new Map<number, string>()
  plan?.picks.forEach((o, i) => {
    if (o.hall === shown) orders.set(o.rack, [orders.get(o.rack), i + 1].filter(Boolean).join('·'))
  })
  /** 랙을 직접 고르면 빈 랙인지와 상관없이 그 랙을 본다 */
  const emptyToo = racks.length > 0 || useEmpty
  const outside = (r: number) => plan?.only && !plan.only.includes(r)
  const apply = () => {
    setApplied(plan!.halls.filter((h) => h.count).flatMap(({ hall, count, plan: p }) => {
      const { layout } = useApp.getState().halls[hall].snap
      const next = addDevices(layout, plan!.type, p.picks.slice(0, count))
      changeLayout(hall, next)
      return next.devices.slice(layout.devices.length).map((d) => ({ ...d, hall }))
    }))
    // 실장이 달라졌으니 전에 만든 재배치안은 쓸 수 없다
    forget('re/')
  }
  const undo = () => {
    for (const hall of new Set(applied!.map((d) => d.hall))) {
      const ids = new Set(applied!.filter((d) => d.hall === hall).map((d) => d.id))
      const { layout } = useApp.getState().halls[hall].snap
      changeLayout(hall, { ...layout, devices: layout.devices.filter((d) => !ids.has(d.id)) })
    }
    setApplied(null)
    forget('re/')
  }
  return (
    <div className="grid-guide">
      <Panel title="추가할 장비">
        <div className="body">
        <div className="form">
          <label>
            장비
            <select value={type} onChange={(e) => setType(e.target.value as EquipType)}>
              {TYPES.map((t) => <option key={t.type} value={t.type}>{t.name} ({t.kw}kW)</option>)}
            </select>
          </label>
          <label>
            수량
            <select value={qty} onChange={(e) => setQty(+e.target.value)}>
              {[1, 2, 4, 8, 16].map((n) => <option key={n}>{n}</option>)}
            </select>
          </label>
          <fieldset className="scope">
            <legend>
              찾을 범위 <span className="muted">{within.length}개 홀{racks.length ? `, 홀마다 랙 ${racks.length}개` : ''}</span>
              <button className="link" onClick={here}>지금 보는 홀</button>
            </legend>
            <Chips label="층" value={floors} onChange={(f) => narrow(f, areas)} items={HALL_LEVELS.map((l) => [l, `${l}층`])} />
            <Chips label="구역" value={areas} onChange={(a) => narrow(floors, a)} items={AREAS.map((a, i) => [i, a])} />
            <Chips label="홀" value={hallPick} onChange={setHallPick} items={pool.map((h) => [h.index, h.id, `${h.level}층 ${AREAS[h.area]} ${h.id} ${h.name}`])} />
            <Chips
              label="랙" value={racks} onChange={setRacks} rows
              items={RACKS.map((r) => {
                if (!oneLayout) return [r.index, r.id]
                const kw = rackKw(oneLayout, r.index)
                const room = freeSlots(oneLayout, type, r.index).length > 0
                return [r.index, r.id, `${r.id} ${kw ? `${kw.toFixed(1)}kW` : '빈 랙'}${room ? '' : `, ${s.name} 들어갈 자리 없음`}`, !room]
              })}
            />
            {racks.length > 0 && within.length > 1 && <p className="muted">고른 랙 번호를 고른 홀 모두에서 찾습니다.</p>}
            {racks.length === 0 && (
              <label className="check">
                <input type="checkbox" checked={useEmpty} onChange={(e) => setUseEmpty(e.target.checked)} />
                빈 랙도 포함
              </label>
            )}
          </fieldset>
          <p className="muted">
            다른 장비와 위아래로 {GAP_U}U씩 띄운 {s.u}U 공간과 랙 정격 {RACK_LIMIT_KW}kW 한도를 지키는 자리 중{!useEmpty && ' 장비가 이미 있는 랙만 골라'}, 흡기온도와 전력에 여유가 있는 랙을 추려 비교합니다.
          </p>
          <button
            className="primary" disabled={job.busy || !within.length}
            onClick={() => { setApplied(null); void job.run(type, qty, within.map((h) => h.index), emptyToo, racks.length ? racks : null) }}
          >
            최적 위치 찾기
          </button>
          <JobStatus job={job} />
        </div>
        {plan && (
          <>
            <div className="bar">
              <h3>배치 순서</h3>
              {applied ? (
                <div className="actions">
                  <span role="status"><StatusIcon s="good" /> 반영됨</span>
                  <button onClick={undo}>반영 취소</button>
                </div>
              ) : (
                <button className="primary" disabled={job.busy || !plan.picks.length} onClick={apply}>가상 데이터센터에 반영</button>
              )}
            </div>
            {applied && applied.length < plan.picks.length && <p className="error">{plan.picks.length - applied.length}대는 그사이 실장이 바뀌어 넣지 못했습니다.</p>}
            {plan.unplaced > 0 && <p className="error">{plan.unplaced}대는 들어갈 자리가 없습니다.</p>}
            <ol className="steps">
              {plan.picks.map((o, i) => (
                <li key={i}>
                  <div className="at"><b>{where(o)}</b><button className="link" aria-label={`${where(o)} 3D에서 보기`} onClick={() => showRack(o.hall, o.rack)}>3D에서 보기</button></div>
                  <span>랙 흡기 {o.rackInlet.toFixed(1)}°C, {o.reasons.join(', ')}</span>
                </li>
              ))}
            </ol>
          </>
        )}
        </div>
      </Panel>
      {plan && at ? (
        <TabPanel label="추천 결과" value={view} onChange={setView} options={[['map', '평면도'], ['rank', '순위와 근거'], ['after', '배치 후 효과']]}>
          <div className="bar">
            {plan.halls.length > 1 && view !== 'rank' && (
              <select aria-label="홀" value={shown} onChange={(e) => setShown(+e.target.value)}>
                {plan.halls.map((h) => <option key={h.hall} value={h.hall}>{HALLS[h.hall].level}층 {HALLS[h.hall].id} {HALLS[h.hall].name}{h.count > 0 && ` (${h.count}대 배치)`}</option>)}
              </select>
            )}
            {view === 'map' && <Legend scale={INLET} label="흡기" />}
            {view === 'rank' && <p className="muted">열 해석 {plan.evaluated}회로 비교한 결과입니다.</p>}
          </div>
          {view === 'map' && (
            <>
              <div className="grow">
                <FloorMap
                  values={at.plan.rackIfPlaced} scale={INLET} onSelect={(r) => showRack(shown, r)}
                  badges={orders} selected={plan.only?.length === 1 ? plan.only[0] : undefined}
                  describe={(r) => (Number.isFinite(at.plan.rackIfPlaced[r]) ? `${RACKS[r].id}에 배치 시 랙 흡기 ${at.plan.rackIfPlaced[r].toFixed(1)}°C` : outside(r) ? `${RACKS[r].id}: 찾을 범위 밖` : `${RACKS[r].id}: ${plan.useEmpty ? '' : '빈 랙이거나 '}공간·전력이 부족하거나 여유가 적어 비교에서 제외`)}
                />
              </div>
              <p className="muted">동그라미 번호가 배치 순서이고, 숫자는 장비 한 대를 넣었을 때 그 랙의 흡기온도입니다. {plan.only ? `${plan.only.map((r) => RACKS[r].id).join(', ')}만 찾았으므로 나머지 랙은 –로 표시합니다.` : <>–로 표시한 랙은 {!plan.useEmpty && '빈 랙이거나 '}공간·전력이 부족하거나 여유가 적어 비교하지 않았습니다.</>} 랙을 누르면 3D에서 그 위치를 보여줍니다.</p>
            </>
          )}
          {view === 'rank' && (
            <table>
              <thead><tr><th>순위</th><th>위치</th><th>랙 흡기</th><th>홀 최고</th><th>근거</th></tr></thead>
              <tbody>
                {[...plan.ranking, ...(plan.worst ? [plan.worst] : [])].map((o, i) => (
                  <tr key={`${o.hall}-${o.rack}`}>
                    <td>{o === plan.worst ? '피할 곳' : i + 1}</td><td>{where(o)}</td><td>{o.rackInlet.toFixed(1)}°C</td><td>{o.roomMax.toFixed(1)}°C</td>
                    <td className="wrap">{o.reasons.join(', ')}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {view === 'after' && (at.count > 0 ? (
            <>
              <h3>{HALLS[shown].id}에 {at.count}대를 배치한 뒤</h3>
              <Compare before={at.plan.before} after={at.after} />
              <Verdict before={at.plan.before} after={at.after} />
            </>
          ) : (
            <p className="muted">{HALLS[shown].id}에는 배치하지 않습니다. 다른 홀이 더 유리합니다.</p>
          ))}
        </TabPanel>
      ) : (
        <Panel title="추천 결과"><p className="empty">장비와 수량을 고르고 최적 위치 찾기를 누르세요. 후보 랙마다 실제로 열 해석을 돌려 비교합니다.</p></Panel>
      )}
    </div>
  )
}

// ── 재배치 ───────────────────────────────────────────────────
function Rearrange({ util }: { util: number }) {
  const hall = useApp((s) => s.hall)
  const showRack = useApp((s) => s.showRack)
  const [steps, setSteps] = useKept(`re/${hall}/steps`, 5)
  const [view, setView] = useKept<'map' | 'table'>(`re/${hall}/view`, 'map')
  const [applied, setApplied] = useKept(`re/${hall}/applied`, false)
  const job = useJob((p, n: number) => analyze(hall, 'layout', [n, util], p), `re/${hall}/plan`)
  const plan = job.result
  return (
    <div className="grid-guide">
      <Panel title="재배치 제안">
        <div className="body">
        <div className="form">
          <label>
            최대 작업 수
            <select value={steps} onChange={(e) => setSteps(+e.target.value)}>
              {[3, 5, 8, 12].map((n) => <option key={n}>{n}</option>)}
            </select>
          </label>
          <p className="muted">{HALLS[hall].id}에서 가장 뜨거운 랙부터 장비 이동과 블랭킹 패널 설치를 비교해 효과가 큰 순서로 고릅니다.</p>
          <button className="primary" disabled={job.busy} onClick={() => { setApplied(false); void job.run(steps) }}>재배치안 만들기</button>
          <JobStatus job={job} />
        </div>
        {plan && (
          <>
            <div className="bar">
              <h3>작업 순서</h3>
              {plan.steps.length > 0 && (applied ? (
                <div className="actions">
                  <span role="status"><StatusIcon s="good" /> 반영됨</span>
                  <button onClick={() => { changeLayout(hall, plan.before.layout); setApplied(false); forget('new/') }}>반영 취소</button>
                </div>
              ) : (
                <button className="primary" disabled={job.busy} onClick={() => { changeLayout(hall, plan.after.layout); setApplied(true); forget('new/') }}>이 홀에 반영</button>
              ))}
            </div>
            {plan.steps.length === 0 && <p className="empty">온도를 눈에 띄게 낮추는 작업을 찾지 못했습니다.</p>}
            <ol className="steps">
              {plan.steps.map((s, i) => (
                <li key={i}>
                  <b>{s.text}</b>
                  <span>
                    작업 후 홀 최고 흡기 {s.roomMax.toFixed(1)}°C ({signed(-s.gain)}°C)
                    {s.deviceT && `, 옮긴 장비 ${s.deviceT[0].toFixed(1)} → ${s.deviceT[1].toFixed(1)}°C`}
                  </span>
                </li>
              ))}
            </ol>
          </>
        )}
        </div>
      </Panel>
      {plan ? (
        <TabPanel label="재배치 효과" value={view} onChange={setView} options={[['map', '평면도 비교'], ['table', '수치 비교']]}>
          {view === 'map' ? (
            <>
              <div className="bar"><Change before={plan.before} after={plan.after} /><Legend scale={INLET} label="흡기" /></div>
              <div className="pair grow">
                <figure><figcaption>현재</figcaption><FloorMap values={plan.before.rackMax} scale={INLET} onSelect={(r) => showRack(hall, r)} /></figure>
                <figure><figcaption>적용 후</figcaption><FloorMap values={plan.after.rackMax} scale={INLET} onSelect={(r) => showRack(hall, r)} /></figure>
              </div>
            </>
          ) : (
            <>
              <Compare before={plan.before} after={plan.after} />
              <Verdict before={plan.before} after={plan.after} />
              <p className="muted">열 해석 {plan.evaluated}회로 비교한 결과입니다. 작업을 하나씩 고르는 방식이라 이론적 최적해는 아닐 수 있습니다.</p>
            </>
          )}
        </TabPanel>
      ) : (
        <Panel title="재배치 효과"><p className="empty">재배치안 만들기를 누르면 작업 순서와 단계별 온도 변화를 계산합니다. 10초 정도 걸립니다.</p></Panel>
      )}
    </div>
  )
}

/** 추가·이동했거나 온도가 0.5°C 이상 달라진 장비 */
function DeviceChanges({ before, after }: { before: FieldResult; after: FieldResult }) {
  const old = new Map(before.layout.devices.map((d, i) => [d.id, { d, t: before.deviceT[i] }]))
  const rows = after.layout.devices
    .map((d, i) => {
      const o = old.get(d.id)
      const t = after.deviceT[i]
      const moved = !o || o.d.rack !== d.rack || o.d.u !== d.u
      return { d, t, o, moved, diff: o ? t - o.t : 0 }
    })
    .filter((r) => r.moved || Math.abs(r.diff) >= 0.5)
    .sort((a, b) => Number(b.moved) - Number(a.moved) || Math.abs(b.diff) - Math.abs(a.diff))
  if (!rows.length) return null
  const at = (d: { rack: number; u: number }, h: number) => `${RACKS[d.rack].id} ${uLabel(d.u, h)}`
  return (
    <>
      <h3>장비 온도 변화</h3>
      <div className="scroll grow">
        <table>
          <thead><tr><th>장비</th><th>위치</th><th>변경 전</th><th>변경 후</th><th>차이</th></tr></thead>
          <tbody>
            {rows.map(({ d, t, o, moved, diff }) => {
              const s = CATALOG[d.type]
              return (
                <tr key={d.id}>
                  <td>{d.id} {s.name}</td>
                  <td>{o && moved ? `${at(o.d, s.u)} → ` : ''}{at(d, s.u)}</td>
                  <td>{o ? `${o.t.toFixed(1)}°C` : '신규'}</td>
                  <td>{t.toFixed(1)}°C</td>
                  <td><b>{o ? `${signed(diff)}°C` : '–'}</b></td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </>
  )
}

// ── 직접 실장 ────────────────────────────────────────────────
function Manual({ util }: { util: number }) {
  const hall = useApp((s) => s.hall)
  const rack = useApp((s) => s.rack)
  const selectRack = useApp((s) => s.selectRack)
  const [base, setBase] = useState<Layout>(() => currentHall().snap.layout)
  const [draft, setDraft] = useState<Layout>(base)
  const [tool, setTool] = useState<EquipType>('gpu')
  const [sel, setSel] = useState<string | null>(null)
  const [msg, setMsg] = useState('')
  const [view, setView] = useState<'map' | 'table'>('map')
  const [res, setRes] = useState<{ before: FieldResult; after: FieldResult } | null>(null)
  const [error, setError] = useState('')
  const seq = useRef(0)

  useEffect(() => {
    const id = ++seq.current
    setError('')
    Promise.all([analyze(hall, 'evaluate', [{ layout: base, planUtil: util }]), analyze(hall, 'evaluate', [{ layout: draft, planUtil: util }])])
      .then(([before, after]) => id === seq.current && setRes({ before, after }))
      .catch((e) => id === seq.current && setError(String(e)))
  }, [hall, base, draft, util])

  const selected = draft.devices.find((d) => d.id === sel)
  const dirty = draft !== base
  // 결과가 도착하기 전에는 이전 배치의 장비 온도를 새 배치에 잘못 대응시키지 않는다
  const fresh = res && res.after.layout.devices.length === draft.devices.length && res.after.layout.devices.every((d, i) => d.id === draft.devices[i].id)

  /** 누른 U를 장비 안에 포함하면서 들어갈 수 있는 위치를 찾는다 */
  const place = (u: number) => {
    const type = selected?.type ?? tool
    const h = CATALOG[type].u
    const starts = Array.from({ length: h }, (_, k) => u - k).filter((v) => v >= 1 && v + h - 1 <= RACK_U)
    // 되도록 위아래를 띄우고, 그럴 자리가 없으면 붙여서라도 넣되 알려준다
    const roomy = freeSlots(draft, type, rack, selected?.id)
    const at = starts.find((v) => roomy.includes(v)) ?? starts.find((v) => !checkFit(draft, type, rack, v, selected?.id))
    if (at === undefined) {
      setMsg(`${CATALOG[type].name}: ${checkFit(draft, type, rack, starts[0] ?? u, selected?.id)}`)
      return
    }
    setMsg(roomy.includes(at) ? '' : `다른 장비와 붙어 있습니다. 위아래로 ${GAP_U}U씩 띄우는 것이 좋습니다.`)
    if (selected) {
      setDraft({ ...draft, devices: draft.devices.map((d) => (d.id === selected.id ? { ...d, rack, u: at } : d)) })
      setSel(null)
    } else setDraft({ ...draft, devices: [...draft.devices, newDevice(draft, type, rack, at)] })
  }

  return (
    <div className="grid-guide">
      <Panel title={`${RACKS[rack].id} 실장도`} aside={<Legend scale={EQUIP} label="장비" />}>
        <div className="split grow">
          <RackElevation
            layout={draft} rack={rack} deviceT={fresh ? res.after.deviceT : undefined}
            selected={sel} onSelect={(d) => { setSel(d.id === sel ? null : d.id); setMsg('') }} onSlot={place}
          />
          <div className="form">
            {selected ? (
              <>
                <p><b>{selected.id}</b><br />{CATALOG[selected.type].name}<br />{RACKS[selected.rack].id} {uLabel(selected.u, CATALOG[selected.type].u)}</p>
                <p className="muted">빈 자리를 누르면 옮깁니다. 평면도에서 다른 랙을 먼저 골라도 됩니다.</p>
                <button onClick={() => { setDraft({ ...draft, devices: draft.devices.filter((d) => d.id !== sel) }); setSel(null) }}>장비 빼기</button>
                <button onClick={() => setSel(null)}>선택 해제</button>
              </>
            ) : (
              <>
                <label>
                  추가할 장비
                  <select value={tool} onChange={(e) => setTool(e.target.value as EquipType)}>
                    {TYPES.map((t) => <option key={t.type} value={t.type}>{t.name} ({t.kw}kW)</option>)}
                  </select>
                </label>
                <p className="muted">빈 자리를 누르면 추가하고, 장비를 누르면 옮기거나 뺄 수 있습니다.</p>
              </>
            )}
            <label className="check">
              <input type="checkbox" checked={draft.blanking[rack]} onChange={(e) => setDraft({ ...draft, blanking: draft.blanking.map((b, r) => (r === rack ? e.target.checked : b)) })} />
              블랭킹 패널
            </label>
            <p className="muted">정격 {rackKw(draft, rack).toFixed(1)} / {RACK_LIMIT_KW}kW</p>
            {msg && <p className="error" role="alert">{msg}</p>}
            <button className="primary" disabled={!dirty} onClick={() => { changeLayout(hall, draft); setBase(draft); forget('new/', 're/') }}>이 홀에 반영</button>
            <button disabled={!dirty} onClick={() => { setDraft(base); setSel(null) }}>되돌리기</button>
          </div>
        </div>
      </Panel>
      <TabPanel label="예상 결과" value={view} onChange={setView} options={[['map', '예상 흡기온도'], ['table', '변경 전후 비교']]}>
        {error && <p className="error">계산에 실패했습니다. ({error})</p>}
        {!res ? (
          !error && <p className="empty">계산 중입니다.</p>
        ) : view === 'map' ? (
          <>
            <div className="bar">
              <p>
                {RACKS[rack].id} 최고 흡기 <b>{res.after.rackMax[rack].toFixed(1)}°C</b> (변경 전보다 {signed(res.after.rackMax[rack] - res.before.rackMax[rack])}°C)
              </p>
              <Legend scale={INLET} label="흡기" />
            </div>
            <div className="grow">
              <FloorMap values={res.after.rackMax} scale={INLET} selected={rack} onSelect={selectRack}
                describe={(r) => `${RACKS[r].id} ${res.before.rackMax[r].toFixed(1)} → ${res.after.rackMax[r].toFixed(1)}°C`} />
            </div>
          </>
        ) : (
          <>
            <Compare before={res.before} after={res.after} labels={['변경 전', '변경 후']} />
            <DeviceChanges before={res.before} after={res.after} />
          </>
        )}
      </TabPanel>
    </div>
  )
}

type Item = [value: number, text: string, title?: string, dim?: boolean]

/** 여러 개를 켜고 끄는 선택 칩. 아무것도 켜지 않으면 전부를 뜻한다. rows를 주면 랙을 열별로 나눠 보여준다. */
function Chips({ label, items, value, onChange, rows }: { label: string; items: Item[]; value: number[]; onChange(v: number[]): void; rows?: boolean }) {
  const toggle = (v: number) => onChange(value.includes(v) ? value.filter((x) => x !== v) : [...value, v].sort((a, b) => a - b))
  const chip = ([v, text, title, dim]: Item) => (
    <button key={v} className={`chip ${dim ? 'dim' : ''}`} aria-pressed={value.includes(v)} title={title} onClick={() => toggle(v)}>{text}</button>
  )
  const groups = rows ? ROWS.map((row) => items.filter(([v]) => RACKS[v].row === row)) : [items]
  return (
    <div className="chips" role="group" aria-label={label}>
      <span className="chips-label">{label}</span>
      <div className={rows ? 'chips-list scroll' : 'chips-list'}>
        <button className="chip" aria-pressed={!value.length} onClick={() => onChange([])}>전체</button>
        {groups.map((g, i) => (rows ? <div key={i} className="chips-row">{g.map(chip)}</div> : g.map(chip)))}
      </div>
    </div>
  )
}
