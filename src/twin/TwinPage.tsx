import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { CATALOG, rackKw, uLabel } from '../model/equipment'
import { AREAS, CRACS, HALLS, HALL_LEVELS, LIMITS, NX, NY, RACKS, hallsIn, hallsOn, sameSpot, sameSpotIn } from '../model/layout'
import { useSensors } from '../sensors'
import { hottestRack, useApp, useHall } from '../store'
import { EQUIP, inletStatus } from '../ui/format'
import { RackElevation } from '../ui/maps'
import { Legend, Segmented, StatusIcon } from '../ui/parts'
import { overCount, siteTotals } from '../ui/SitePage'
import { usePace } from './Airflow'
import { Building } from './Building'
import { Campus } from './Campus'
import { Viewport } from './engine'
import { useAdded } from './added'
import { Hall, type Layers } from './Hall'
import { AlarmBoard, Search } from './Board'
import { FloorMirror, Haze } from './Mirror'
import type { Hit } from './search'
import { AirflowPanel, sideOf, type Side } from './AirflowPanel'
import { SensorPanel, Sensors } from './Sensors'
import { CameraRig, Effects, Lights, type CameraHandle } from './Stage'
import { AddedTags, AreaTag, CracTags, HallTag, RackTag, ServiceTags, SiteTags, TagLayer } from './Tags'
import { ROOF, SERVICE, hallLevel, isInside, levelName, openLevel, serviceAt, type Angle, type Place, type Service } from './world'

/** 보기 방식마다 한꺼번에 바꾸는 표시 항목 */
const REAL = { airflow: false, heat: false, underfloor: false, look: 'real' } as const
const THERMAL = { airflow: true, heat: true, underfloor: true, look: 'thermal' } as const
const HAZE = '#a9bac8'

/** 오른쪽 패널 탭. main은 홀 안에서는 항온항습기, 층에서는 전산홀 목록이다. */
type Panel = 'halls' | 'crac' | 'sensor' | 'rack'

export default function TwinPage() {
  const hall = useApp((s) => s.hall)
  const [toRack] = useState(() => useApp.getState().toRack)
  useEffect(() => useApp.setState({ toRack: false }), [])
  const [place, setPlace] = useState<Place>(toRack ? 'hall' : 'site')
  const [angle, setAngle] = useState<Angle>('iso')
  const [nonce, setNonce] = useState(0)
  /** 고른 랙을 가운데 두고 문을 열어 보는 중인지 */
  const [focus, setFocus] = useState(toRack)
  /** 문을 연 랙에서 앞으로 빼낸 장비 */
  const [device, setDevice] = useState<string | null>(null)
  const [pos, setPos] = useState({ horizontal: 4, vertical: 13 })
  const [layers, setLayers] = useState<Omit<Layers, 'slicePos'>>({ ...(toRack ? THERMAL : REAL), overhead: false, slice: 'none', flow: 'lines' })
  const [cracs, setCracs] = useState<{ hall: number; list: number[] }>({ hall: 0, list: [] })
  const [side, setSide] = useState<Side>('left')
  const [panel, setPanel] = useState<Panel>(toRack ? 'rack' : 'halls')
  /** 홀에 들어오기 전에 보던 범위. 홀 목록으로 돌아갈 때 쓴다. */
  const [from, setFrom] = useState<Place>('area')
  const [adding, setAdding] = useState(false)
  const tagLayer = useRef<HTMLDivElement>(null)
  const cam = useRef<CameraHandle>(null)

  // 3D에서 온습도계를 고르거나 설치하면 그 탭을 연다
  useEffect(() => useSensors.subscribe((s, old) => {
    if (s.selected !== null && s.selected !== old.selected) setPanel('sensor')
  }), [])

  const inside = isInside(place)
  const inHall = place === 'hall' || inside
  const level = hallLevel(hall)
  const { area } = HALLS[hall]
  const inArea = hallsIn(level, area).map((h) => h.index)
  const service = serviceAt(place)
  const halls = inside ? inArea : place === 'site' || service ? [] : hallsOn(level).map((h) => h.index)
  /** 공기를 그리고 온습도계를 보여줄 홀 */
  const active = inHall ? [hall] : place === 'area' ? inArea : halls
  // 홀을 바꾸면 고른 CRAC도 풀린다
  const picked = cracs.hall === hall ? cracs.list : []
  const tab: Panel = halls.length ? panel : 'halls'
  // 패널 내용이 바뀌면 맨 위부터 보여준다. 목록은 그다음에 보고 있는 구역으로 스스로 움직인다.
  const aside = useRef<HTMLElement>(null)
  const content = tab === 'halls' ? tab : `${tab} ${inHall}`
  useLayoutEffect(() => {
    aside.current!.scrollTop = 0
  }, [content])
  const slicePos = layers.slice === 'none' ? 0 : pos[layers.slice]
  // 통로에서는 바닥과 상부 설비를 실제처럼 항상 그대로 그린다
  const shown: Layers = { ...layers, slicePos, ...(inside && { underfloor: false, overhead: true }) }

  const real = layers.look === 'real'
  /** 홀만 보이게 주변을 안개로 가린다 */
  const hazy = real && place === 'hall'

  const go = (p: Place, onRack = false) => {
    setPlace(p)
    // 홀에 들어가면 항온항습기 조절을, 나오면 홀 목록을 먼저 보여준다
    const enter = p === 'hall' || isInside(p)
    if (enter && (place === 'floor' || place === 'area')) setFrom(place)
    if (enter !== inHall) setPanel((t) => (enter ? (t === 'halls' ? 'crac' : t) : t === 'sensor' ? t : 'halls'))
    setFocus(onRack)
    setDevice(null)
    if (p === 'site' || serviceAt(p)) setAdding(false)
    setAngle(real && p === 'hall' ? 'near' : 'iso')
    setNonce((n) => n + 1)
  }
  const openHall = (h: number, p: Place, rack?: number) => {
    if (h !== hall || rack !== undefined) useApp.getState().setHall(h, rack)
    if (rack !== undefined) setPanel('rack')
    go(p, rack !== undefined)
  }
  const openArea = (a: number) => openHall(sameSpotIn(hall, a), 'area')
  const openFloor = (l: number) => {
    const s = SERVICE.find((x) => x.level === l)
    if (s) go(s.place)
    else openHall(sameSpot(hall, l), 'floor')
  }
  const pickCrac = (h: number, index: number) => {
    if (!inHall || h !== hall) openHall(h, 'hall')
    setPanel('crac')
    setSide(sideOf(index))
    const list = h === hall ? picked : []
    setCracs({ hall: h, list: list.includes(index) ? list.filter((i) => i !== index) : [...list, index].sort((a, b) => a - b) })
  }
  const pick = (h: number, rack: number) => {
    if (!inHall || h !== hall) openHall(h, inside ? place : 'hall', rack)
    // 보고 있던 랙을 다시 누르면 문을 닫고 원래 시점으로 돌아간다
    else if (focus && rack === useApp.getState().rack) go(place)
    else {
      useApp.getState().selectRack(rack)
      setDevice(null)
      setPanel('rack')
      setFocus(true)
      setNonce(nonce + 1)
    }
  }
  const pickDevice = (id: string) => {
    setDevice((cur) => (cur === id ? null : id))
    setPanel('rack')
  }
  const find = ({ hall: h, rack, crac }: Omit<Hit, 'label'>) => {
    if (crac === undefined) return openHall(h, 'hall', rack)
    openHall(h, 'hall')
    // 근접 시점에서는 한쪽 벽이 화면 밖이라 12대가 다 보이는 쪽에서 본다
    setAngle('iso')
    setPanel('crac')
    setSide(sideOf(crac))
    setCracs({ hall: h, list: [crac] })
  }
  const backToList = () => {
    go(from)
    setPanel(tab === 'crac' ? 'crac' : 'halls')
  }
  const at: AreaProps = {
    level,
    area: place === 'floor' ? undefined : area,
    hall: inHall ? hall : undefined,
    onArea: (l, a) => openHall(sameSpotIn(sameSpot(hall, l), a), 'area'),
  }
  const set = (p: Partial<Layers>) => setLayers({ ...layers, ...p })

  return (
    <div className="twin">
      <div className="view">
        <div ref={tagLayer} className="tag-layer" />
        <Viewport background={hazy ? HAZE : '#d3dbe2'} fallback={<p className="empty">이 브라우저에서는 WebGL을 쓸 수 없어 3D 화면을 표시하지 못합니다.</p>}>
          {hazy && <Haze color={HAZE} />}
          {inHall && !shown.underfloor && <FloorMirror />}
          <Lights place={place} />
          {!inside && (
            <>
              {/* 지하는 땅을 그 깊이에서 자른 모습이라 지상을 그리지 않는다 */}
              {openLevel(place, hall) > 0 && !hazy && <Campus />}
              <Building open={openLevel(place, hall)} />
            </>
          )}
          {halls.map((h) => (
            <Hall key={h} hall={h} place={place} focus={focus} device={device} onDevice={pickDevice} layers={!active.includes(h) ? { ...shown, airflow: false, heat: false, slice: 'none' } : shown} cracs={h === hall ? picked : []} onPick={pick} onCrac={pickCrac} />
          ))}
          <TagLayer value={tagLayer}>
            {place === 'site' && <SiteTags onFloor={openFloor} />}
            {service && <ServiceTags at={service} />}
            {place === 'floor' && !adding && AREAS.map((name, a) => <AreaTag key={name} level={level} area={a} onOpen={() => openArea(a)} />)}
            {place === 'area' && !adding && inArea.map((h) => <HallTag key={h} hall={h} onOpen={() => openHall(h, 'hall')} />)}
            {place === 'hall' && !adding && focus && <RackTag hall={hall} />}
            {place === 'hall' && !adding && !focus && <CracTags hall={hall} brief={real} selected={picked} onPick={(i) => pickCrac(hall, i)} />}
            {inHall && !adding && <AddedTags hall={hall} focus={focus} />}
            {halls.length > 0 && <Sensors halls={active} inside={inside} adding={adding} onDone={() => setAdding(false)} />}
          </TagLayer>
          <CameraRig ref={cam} place={place} angle={angle} nonce={nonce} focus={focus} />
          <Effects place={place} />
        </Viewport>

        <Title place={place} />
        {!service && <Search onGo={find} />}
        <div className="hud">
          <Segmented
            label="위치"
            value={openLevel(place, hall)}
            onChange={(l) => (l === ROOF ? go('site') : openFloor(l))}
            options={[[ROOF, '외관'], ...[...HALL_LEVELS, ...SERVICE.map((s) => s.level)].map((l): [number, string] => [l, levelName(l)])]}
          />
          {halls.length > 0 && (
            <>
              <Segmented
                label="구역"
                value={place === 'floor' ? -1 : area}
                onChange={(a) => (a < 0 ? go('floor') : openArea(a))}
                options={[[-1, '층 전체'], ...AREAS.map((name, a): [number, string] => [a, name])]}
              />
              {place !== 'floor' && (
                <Segmented<Place> label="구역 안 위치" value={place} onChange={(p) => go(p, focus && isInside(p))} options={[['area', '구역 전체'], ['hall', HALLS[hall].id], ['aisle', '냉복도'], ['hot', '열복도']]} />
              )}
              <Segmented label="보기 방식" value={real ? 'real' : 'thermal'} onChange={(v) => set(v === 'real' ? { ...REAL, slice: 'none' } : THERMAL)} options={[['real', '실사'], ['thermal', '열 분석']]} />
              <button className="primary" aria-pressed={adding} onClick={() => {
                // 앞줄이 잘린 시점에서는 설치할 자리를 고를 수 없다
                if (!adding && focus && place === 'hall') go('hall')
                setAdding(!adding)
              }}>{adding ? '설치 취소' : '온습도계 추가'}</button>
              {adding && <p className="hint">설치할 바닥이나 랙, 항온항습기를 누르세요.</p>}
              <details className="layers">
                <summary>표시 항목</summary>
                <Check label="기류 방향" on={layers.airflow} set={(airflow) => set({ airflow })} />
                {layers.airflow && (
                  <label>
                    기류 표시
                    <select value={layers.flow} onChange={(e) => set({ flow: e.target.value as Layers['flow'] })}>
                      <option value="lines">바람길(유선)</option>
                      <option value="arrows">화살표</option>
                    </select>
                  </label>
                )}
                <Check label="열 분포" on={layers.heat} set={(heat) => set({ heat })} />
                {!inside && (
                  <>
                    <Check label="이중마루 투시" on={layers.underfloor} set={(underfloor) => set({ underfloor })} />
                    <Check label="트레이·버스덕트" on={layers.overhead} set={(overhead) => set({ overhead })} />
                  </>
                )}
                <label>
                  랙
                  <select value={layers.look} onChange={(e) => set({ look: e.target.value as Layers['look'] })}>
                    <option value="thermal">열화상</option>
                    <option value="alert">이상 랙만 열화상</option>
                    <option value="real">실물</option>
                  </select>
                </label>
                <label>
                  공기 단면
                  <select value={layers.slice} onChange={(e) => set({ slice: e.target.value as Layers['slice'] })}>
                    <option value="none">없음</option>
                    <option value="horizontal">수평</option>
                    <option value="vertical">수직</option>
                  </select>
                </label>
                {layers.slice !== 'none' && (
                  <input
                    type="range" aria-label="단면 위치" min={0} max={(layers.slice === 'horizontal' ? NY : NX) - 1} step={1} value={slicePos}
                    onChange={(e) => setPos({ ...pos, [layers.slice]: +e.target.value })}
                  />
                )}
              </details>
            </>
          )}
        </div>

        {!inside && (
          <div className="angles">
            <Segmented
              label="보는 방향"
              value={angle}
              onChange={(a) => {
                setAngle(a)
                setFocus(false)
                setNonce(nonce + 1)
              }}
              options={[...(place === 'hall' ? [['near', '근접'] as [Angle, string]] : []), ['iso', '입체'], ['top', '위'], ['front', '정면'], ['side', '측면']]}
            />
          </div>
        )}
        <div className="zoom">
          <button aria-label="확대" onClick={() => cam.current?.zoom(0.7)}>+</button>
          <button aria-label="축소" onClick={() => cam.current?.zoom(1.4)}>−</button>
          <button aria-label="처음 시점으로" title="처음 시점으로" onClick={() => go(place)}>
            <svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.5"><circle cx="8" cy="8" r="4.5" /><path d="M8 0v5M8 11v5M0 8h5M11 8h5" /></svg>
          </button>
        </div>
        {!service && <AlarmBoard halls={place === 'site' ? HALLS.map((h) => h.index) : active} onGo={find} />}
        {halls.length > 0 && real && inHall && (
          <ul className="keybox lamps">
            {LAMPS.map(([c, t]) => <li key={t}><i style={{ background: c }} />{t}</li>)}
          </ul>
        )}
        {halls.length > 0 && (!real || layers.heat || layers.airflow || layers.slice !== 'none') && (
          <div className="keybox">
            <Legend scale={EQUIP} label="장비·공기 온도" />
            {layers.airflow && <ArrowNote lines={layers.flow === 'lines'} />}
          </div>
        )}
        {place === 'plant' && (
          <ul className="keybox pipes">
            {PIPES.map(([c, t]) => <li key={t}><i style={{ background: c }} />{t}</li>)}
          </ul>
        )}
      </div>
      <aside ref={aside}>
        {halls.length > 0 && (
          <div className="tabs">
            <Segmented<Panel>
              label="패널" value={tab} onChange={setPanel}
              options={[['halls', '전산홀'], ['crac', '항온항습기'], ['sensor', '온습도계'], ['rack', '랙']]}
            />
          </div>
        )}
        {inHall && tab !== 'halls' && (
          <div className="back">
            <button onClick={backToList}>← 홀 목록</button>
            <b>{HALLS[hall].id} {HALLS[hall].name}</b>
          </div>
        )}
        {/* 층이나 구역을 볼 때는 위에서 고른 홀이 대상이다 */}
        {!inHall && tab === 'rack' && <h2>{HALLS[hall].id} {HALLS[hall].name}</h2>}
        {/* 다른 탭을 봐도 권장값과 조절 전 상태가 남도록 숨기기만 한다 */}
        {inHall && (
          <div hidden={tab !== 'crac'}>
            <AirflowPanel key={hall} side={side} onSide={setSide} picked={picked} onPick={(i) => pickCrac(hall, i)} onClear={() => setCracs({ hall, list: [] })} />
          </div>
        )}
        {!inHall && tab === 'crac' && <p className="muted">%는 풍량, kW는 홀의 냉각 전력입니다. 호기를 누르면 조절할 수 있습니다.</p>}
        {!inHall && tab === 'crac' && <CracList {...at} onOpen={(h) => openHall(h, 'hall')} onCrac={(h, crac) => find({ hall: h, crac })} />}
        {tab === 'sensor' && <SensorPanel halls={active} inside={inside} onLook={(p) => {
          setFocus(false)
          cam.current?.look(p)
        }} />}
        {tab === 'rack' && !focus && (
          <>
            <p className="muted">고른 랙이 없습니다. 3D에서 랙을 누르면 문을 열고 장비별 온도를 보여줍니다.</p>
            <div className="actions">
              <button onClick={() => openHall(hall, inHall ? place : 'hall', hottestRack(useApp.getState().halls[hall].snap))}>가장 뜨거운 랙 보기</button>
            </div>
          </>
        )}
        {tab === 'rack' && focus && <RackPanel inside={inside} device={device} onDevice={pickDevice} onGo={() => go(place === 'hot' ? 'hot' : 'aisle', true)} />}
        {tab === 'halls' && (place === 'site' ? (
          <FloorList onOpen={openFloor} />
        ) : service ? (
          <ServicePanel at={service} />
        ) : (
          <HallList
            {...at}
            onOpen={(h) => openHall(h, 'hall')}
            onHot={(h) => openHall(h, 'hall', hottestRack(useApp.getState().halls[h].snap))}
          />
        ))}
      </aside>
    </div>
  )
}

const LAMPS = [['#2f8dff', '흡기 정상'], ['#ffb020', `${LIMITS.recHigh}°C 초과`], ['#ff3b3b', `${LIMITS.allowHigh}°C 초과`]]
const PIPES = [['#1767c4', '냉수 공급'], ['#6db4e4', '냉수 환수'], ['#2f8f5b', '냉각수'], ['#c2291f', '소화']]

function Check({ label, on, set }: { label: string; on: boolean; set(v: boolean): void }) {
  return (
    <label className="check">
      <input type="checkbox" checked={on} onChange={(e) => set(e.target.checked)} />
      {label}
    </label>
  )
}

function Title({ place }: { place: Place }) {
  const halls = useApp((s) => s.halls)
  const hall = useApp((s) => s.hall)
  const service = serviceAt(place)
  if (service) return <div className="title"><h2>{levelName(service.level)} {service.name}</h2><p>형상만 표시</p></div>
  const level = hallLevel(hall)
  const { area } = HALLS[hall]
  const on = place === 'site' ? halls : (place === 'floor' ? hallsOn(level) : place === 'area' ? hallsIn(level, area) : [HALLS[hall]]).map((h) => halls[h.index])
  const name = place === 'site' ? '데이터센터 전체' : place === 'floor' ? `${level}층 전산홀` : place === 'area' ? `${level}층 ${AREAS[area]}` : `${AREAS[area]} ${HALLS[hall].id} ${HALLS[hall].name}`
  const max = Math.max(...on.flatMap((h) => Array.from(h.snap.rackMax)))
  const over = on.reduce((a, h) => a + overCount(h), 0)
  return (
    <div className="title">
      <h2>{name}</h2>
      <p>
        랙 {(on.length * RACKS.length).toLocaleString()}개, IT {(siteTotals(on).it / 1000).toFixed(2)}MW, 최고 흡기 <StatusIcon s={inletStatus(max)} /> {max.toFixed(1)}°C
        {over > 0 && `, 상한 초과 ${over}랙`}
      </p>
    </div>
  )
}

function ArrowNote({ lines }: { lines: boolean }) {
  const pace = usePace()
  if (lines) return <p>{pace === 0 ? '시간이 정지되어 점선도 멈췄습니다' : '점선이 흐르는 쪽이 바람 방향입니다'}</p>
  return <p>{pace === 0 ? '시간이 정지되어 화살표도 멈췄습니다' : pace === 1 ? '화살표는 계산된 풍속 그대로입니다' : `화살표는 계산된 풍속의 ${pace}배속입니다`}</p>
}

function ServicePanel({ at }: { at: Service }) {
  return (
    <>
      <h2>{levelName(at.level)} {at.name}</h2>
      {at.place === 'office' && <p>직원이 일하는 층입니다. 팀 사무실과 통합관제실, 회의실, 교육장, 구내식당이 있고 정면 로비와 직원 출입구로 드나듭니다.</p>}
      {at.place === 'power' && <p>154kV 수전이 끊기면 비상발전기가 전력을 대신 공급합니다. 발전기가 돌기 전까지는 지하 1층의 UPS와 축전지가 버팁니다.</p>}
      {at.place === 'plant' && <p>냉동기가 만든 냉수가 파란 배관으로 2·3층 항온항습기에 올라가고, 데워진 물은 하늘색 배관으로 돌아옵니다. 열은 초록색 냉각수 배관을 거쳐 옥상 냉각탑에서 버립니다.</p>}
      <p className="muted">이 층은 시뮬레이션 값과 연결되어 있지 않습니다. 냉각 전력은 전산홀별로 계산해 전체 현황에 표시합니다.</p>
    </>
  )
}

function FloorList({ onOpen }: { onOpen(level: number): void }) {
  const state = useApp((s) => s.halls)
  return (
    <>
      <h2>층별 전산홀</h2>
      <div className="hall-list">
        {HALL_LEVELS.map((l) => {
          const defs = hallsOn(l)
          const on = defs.map((h) => state[h.index])
          const max = Math.max(...on.flatMap((h) => Array.from(h.snap.rackMax)))
          return (
            <div key={l}>
              <b>{l}층 {defs[0].id}~{defs[defs.length - 1].id}</b>
              <dl>
                <dt>최고 흡기</dt>
                <dd><StatusIcon s={inletStatus(max)} /> {max.toFixed(1)}°C</dd>
                <dt>상한 초과</dt>
                <dd>{on.reduce((a, h) => a + overCount(h), 0)}랙</dd>
                <dt>IT 전력</dt>
                <dd>{(siteTotals(on).it / 1000).toFixed(2)}MW</dd>
              </dl>
              <div className="actions"><button onClick={() => onOpen(l)}>층 내부 보기</button></div>
            </div>
          )
        })}
      </div>
    </>
  )
}

interface AreaProps {
  level: number
  /** 없으면 층 전체를 보는 중이다 */
  area?: number
  /** 없으면 구역 전체를 보는 중이다 */
  hall?: number
  onArea(level: number, area: number): void
}
/** 어디를 보든 전체 홀을 구역별로 늘어놓고 보고 있는 곳을 표시한다 */
function AreaList({ level, area, hall, onArea, children }: AreaProps & { children(hall: number): ReactNode }) {
  const list = useRef<HTMLDivElement>(null)
  // 보고 있는 구역이 가려져 있으면 보이게 한다. 층 전체면 첫 구역이 우선이라 마지막에 맞춘다.
  useEffect(() => {
    const now = [...list.current!.querySelectorAll('section.now')]
    now.reverse().forEach((e) => e.scrollIntoView({ block: 'nearest' }))
  }, [level, area])
  return (
    <div className="hall-list tight" ref={list}>
      {HALL_LEVELS.flatMap((l) => AREAS.map((name, a) => {
        const now = l === level && (area === undefined || a === area)
        return (
          <section key={`${l}-${a}`} className={now ? 'now' : ''}>
            <h3>
              {l}층 {name} {now && hall === undefined && <span>보는 중</span>}
              {!(now && area !== undefined && hall === undefined) && <button className="link" aria-label={`${l}층 ${name} 보기`} onClick={() => onArea(l, a)}>구역 보기</button>}
            </h3>
            {hallsIn(l, a).map((h) => <div key={h.index} className={h.index === hall ? 'now' : ''}>{children(h.index)}</div>)}
          </section>
        )
      }))}
    </div>
  )
}

function HallList({ onOpen, onHot, ...at }: AreaProps & { onOpen(hall: number): void; onHot(hall: number): void }) {
  const state = useApp((s) => s.halls)
  return (
    <AreaList {...at}>
      {(i) => {
        const { snap } = state[i]
        const max = Math.max(...snap.rackMax)
        return (
          <>
            <span><b>{HALLS[i].id} {HALLS[i].name}</b>{i === at.hall && <em>보는 중</em>}</span>
            <span><StatusIcon s={inletStatus(max)} /> 최고 흡기 <b>{max.toFixed(1)}°C</b></span>
            <span className="muted">초과 {overCount(state[i])}랙, IT {snap.energy.it.toFixed(0)}kW</span>
            <span className="go">
              <button className="link whole-row" aria-label={`${HALLS[i].id} 보기`} onClick={() => onOpen(i)}>홀 보기</button>
              <button className="link" onClick={() => onHot(i)}>뜨거운 랙</button>
            </span>
          </>
        )
      }}
    </AreaList>
  )
}

/** 홀별 항온항습기의 풍량과 정지 여부 */
function CracList({ onOpen, onCrac, ...at }: AreaProps & { onOpen(hall: number): void; onCrac(hall: number, crac: number): void }) {
  const state = useApp((s) => s.halls)
  return (
    <AreaList {...at}>
      {(h) => {
        const { controls, energy } = state[h].snap
        const off = controls.cracs.filter((c) => !c.on).length
        return (
          <>
            <button className="link name" onClick={() => onOpen(h)}>{HALLS[h].id} {HALLS[h].name}</button>
            <span><StatusIcon s={off ? 'critical' : 'good'} /> {off ? `${off}대 정지` : '모두 가동'}, {energy.cooling.toFixed(0)}kW</span>
            <div className="units">
              {controls.cracs.map((c, i) => {
                const value = c.on ? `${Math.round(c.fan * 100)}%` : '정지'
                return (
                  <button key={i} className={c.on ? '' : 'off'} aria-label={`${HALLS[h].id} ${CRACS[i].id} ${c.on ? '풍량 ' : ''}${value}`} title={`${CRACS[i].id}, 급기 설정 ${c.setpoint.toFixed(1)}°C`} onClick={() => onCrac(h, i)}>
                    <span>{String(i + 1).padStart(2, '0')}</span>{value}
                  </button>
                )
              })}
            </div>
          </>
        )
      }}
    </AreaList>
  )
}

function RackPanel({ inside, device, onDevice, onGo }: { inside: boolean; device: string | null; onDevice(id: string): void; onGo(): void }) {
  const snap = useHall((h) => h.snap)
  const hall = useApp((s) => s.hall)
  const rack = useApp((s) => s.rack)
  const setTab = useApp((s) => s.setTab)
  const added = useAdded(hall).filter((d) => d.rack === rack)
  const at = snap.layout.devices.findIndex((d) => d.id === device && d.rack === rack)
  const cur = at < 0 ? null : snap.layout.devices[at]
  return (
    <>
      <h2>{HALLS[hall].id} {RACKS[rack].id}</h2>
      <div className="facts">
        <dl>
          <dt>최고 흡기</dt>
          <dd><StatusIcon s={inletStatus(snap.rackMax[rack])} /> {snap.rackMax[rack].toFixed(1)}°C</dd>
          <dt>전력</dt>
          <dd>{snap.rackKw[rack].toFixed(1)}kW (정격 {rackKw(snap.layout, rack).toFixed(1)}kW)</dd>
        </dl>
      </div>
      <div className="actions">
        <button onClick={onGo}>{inside ? '고른 랙 앞으로 이동' : '랙 앞으로 이동'}</button>
        <button onClick={() => setTab('guide')}>실장 가이드 열기</button>
      </div>
      {added.length > 0 && <p>새로 넣은 장비: <b>{added.map((d) => `${CATALOG[d.type].name} ${uLabel(d.u, CATALOG[d.type].u)}`).join(', ')}</b></p>}
      <RackElevation layout={snap.layout} rack={rack} deviceT={snap.deviceT} selected={added.map((d) => d.id)} pulled={cur?.id ?? null} onSelect={(d) => onDevice(d.id)} />
      {cur && <p><b>{cur.id} {CATALOG[cur.type].name}</b><br />{uLabel(cur.u, CATALOG[cur.type].u)}, {snap.deviceT[at].toFixed(1)}°C, 정격 {CATALOG[cur.type].kw}kW</p>}
      <p className="muted">장비를 누르면 앞으로 나오고, 한 번 더 누르면 들어갑니다. 3D에서 이 랙의 빈 자리를 누르면 문을 닫고 원래 시점으로 돌아갑니다.</p>
    </>
  )
}
