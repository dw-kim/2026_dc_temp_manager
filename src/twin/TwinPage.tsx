import { Canvas } from '@react-three/fiber'
import { useEffect, useRef, useState } from 'react'
import * as THREE from 'three'
import { rackKw } from '../model/equipment'
import { HALLS, NX, NY, RACKS } from '../model/layout'
import { useSensors } from '../sensors'
import { hottestRack, useApp, useHall } from '../store'
import { EQUIP, inletStatus } from '../ui/format'
import { RackElevation } from '../ui/maps'
import { Legend, Segmented, StatusIcon } from '../ui/parts'
import { overCount, siteTotals } from '../ui/SitePage'
import { PLAYBACK } from './Airflow'
import { Building } from './Building'
import { Campus } from './Campus'
import { Hall, type Layers } from './Hall'
import { AirflowPanel, sideOf, type Side } from './AirflowPanel'
import { SensorPanel, Sensors } from './Sensors'
import { CameraRig, Effects, Lights, type CameraHandle } from './Stage'
import { CracTags, HallTag, PlantTags, SiteTags, TagLayer } from './Tags'
import { hallLevel, hallsOn, isInside, openLevel, type Angle, type Place } from './world'

/** 오른쪽 패널 탭. main은 홀 안에서는 항온항습기, 층에서는 전산홀 목록이다. */
type Panel = 'main' | 'sensor' | 'rack'

export default function TwinPage() {
  const hall = useApp((s) => s.hall)
  const [place, setPlace] = useState<Place>('site')
  const [angle, setAngle] = useState<Angle>('iso')
  const [nonce, setNonce] = useState(0)
  /** 고른 랙을 가운데 두고 문을 열어 보는 중인지 */
  const [focus, setFocus] = useState(false)
  const [pos, setPos] = useState({ horizontal: 4, vertical: 13 })
  const [layers, setLayers] = useState<Omit<Layers, 'slicePos'>>({ airflow: true, heat: true, underfloor: true, overhead: false, look: 'thermal', slice: 'none' })
  const [cracs, setCracs] = useState<{ hall: number; list: number[] }>({ hall: 0, list: [] })
  const [side, setSide] = useState<Side>('left')
  const [panel, setPanel] = useState<Panel>('main')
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
  const halls = inside ? [hall] : place === 'floor' || place === 'hall' ? hallsOn(level).map((h) => h.index) : []
  // 홀을 바꾸면 고른 CRAC도 풀린다
  const picked = cracs.hall === hall ? cracs.list : []
  const metered = inHall ? [hall] : halls
  const tab: Panel = !halls.length || (panel === 'rack' && !inHall) ? 'main' : panel
  const slicePos = layers.slice === 'none' ? 0 : pos[layers.slice]
  // 통로에서는 바닥과 상부 설비를 실제처럼 항상 그대로 그린다
  const shown: Layers = { ...layers, slicePos, ...(inside && { underfloor: false, overhead: true }) }

  const go = (p: Place, onRack = false) => {
    setPlace(p)
    setFocus(onRack)
    if (p === 'site' || p === 'plant') setAdding(false)
    setAngle('iso')
    setNonce((n) => n + 1)
  }
  const openHall = (h: number, p: Place, rack?: number) => {
    if (h !== hall || rack !== undefined) useApp.getState().setHall(h, rack)
    if (rack !== undefined) setPanel('rack')
    go(p, rack !== undefined)
  }
  const openFloor = (l: number) => (l === 1 ? go('plant') : openHall(level === l ? hall : hallsOn(l)[0].index, 'floor'))
  const pickCrac = (h: number, index: number) => {
    if (place === 'floor' || h !== hall) openHall(h, 'hall')
    setPanel('main')
    setSide(sideOf(index))
    const list = h === hall ? picked : []
    setCracs({ hall: h, list: list.includes(index) ? list.filter((i) => i !== index) : [...list, index].sort((a, b) => a - b) })
  }
  const pick = (h: number, rack: number) => {
    if (place === 'floor' || h !== hall) openHall(h, 'hall', rack)
    // 보고 있던 랙을 다시 누르면 문을 닫고 원래 시점으로 돌아간다
    else if (focus && rack === useApp.getState().rack) go(place)
    else {
      useApp.getState().selectRack(rack)
      setPanel('rack')
      setFocus(true)
      setNonce(nonce + 1)
    }
  }
  const set = (p: Partial<Layers>) => setLayers({ ...layers, ...p })

  return (
    <div className="twin">
      <div className="view">
        <div ref={tagLayer} className="tag-layer" />
        <Canvas
          shadows="percentage"
          dpr={[1, 1.5]}
          camera={{ position: [98, 100, 130], fov: 36, near: 1, far: 800 }}
          gl={{ antialias: false, powerPreference: 'high-performance', toneMapping: THREE.NeutralToneMapping, toneMappingExposure: 1.05 }}
          fallback={<p className="empty">이 브라우저에서는 WebGL을 쓸 수 없어 3D 화면을 표시하지 못합니다.</p>}
        >
          <color attach="background" args={['#d3dbe2']} />
          <Lights place={place} />
          {!inside && (
            <>
              <Campus />
              <Building open={openLevel(place, hall)} />
            </>
          )}
          {halls.map((h) => (
            <Hall key={h} hall={h} place={place} focus={focus} layers={inHall && h !== hall ? { ...shown, airflow: false, heat: false, slice: 'none' } : shown} cracs={h === hall ? picked : []} onPick={pick} onCrac={pickCrac} />
          ))}
          <TagLayer value={tagLayer}>
            {place === 'site' && <SiteTags onFloor={openFloor} />}
            {place === 'plant' && <PlantTags />}
            {place === 'floor' && !adding && halls.map((h) => <HallTag key={h} hall={h} onOpen={() => openHall(h, 'hall')} />)}
            {place === 'hall' && !adding && !focus && <CracTags hall={hall} selected={picked} onPick={(i) => pickCrac(hall, i)} />}
            {halls.length > 0 && <Sensors halls={metered} inside={inside} adding={adding} onDone={() => setAdding(false)} />}
          </TagLayer>
          <CameraRig ref={cam} place={place} angle={angle} nonce={nonce} focus={focus} />
          <Effects place={place} />
        </Canvas>

        <div className="hud">
          <Title place={place} />
          <Segmented
            label="위치"
            value={place === 'site' ? 'site' : place === 'plant' ? 'f1' : `f${level}`}
            onChange={(v) => (v === 'site' ? go('site') : openFloor(+v[1]))}
            options={[['site', '외관'], ['f3', '3층'], ['f2', '2층'], ['f1', '1층']]}
          />
          {halls.length > 0 && (
            <>
              <Segmented<Place> label="층 안 위치" value={place} onChange={(p) => go(p, focus && isInside(p))} options={[['floor', '층 전체'], ['hall', `${HALLS[hall].id} 전체`], ['aisle', '냉복도'], ['hot', '열복도']]} />
              <button className="primary" aria-pressed={adding} onClick={() => {
                // 앞줄이 잘린 시점에서는 설치할 자리를 고를 수 없다
                if (!adding && focus && place === 'hall') go('hall')
                setAdding(!adding)
              }}>{adding ? '설치 취소' : '온습도계 추가'}</button>
              {adding && <p className="hint">설치할 바닥이나 랙, 항온항습기를 누르세요.</p>}
              <details className="layers" open>
                <summary>표시 항목</summary>
                <Check label="기류 방향" on={layers.airflow} set={(airflow) => set({ airflow })} />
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
              options={[['iso', '입체'], ['top', '위'], ['front', '정면'], ['side', '측면']]}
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
        {halls.length > 0 && (
          <div className="keybox">
            <Legend scale={EQUIP} label="장비·공기 온도" />
            {layers.airflow && <p>화살표는 계산된 풍속의 {PLAYBACK}배속입니다</p>}
          </div>
        )}
        {place === 'plant' && (
          <ul className="keybox pipes">
            {PIPES.map(([c, t]) => <li key={t}><i style={{ background: c }} />{t}</li>)}
          </ul>
        )}
      </div>
      <aside>
        {halls.length > 0 && (
          <div className="tabs">
            <Segmented<Panel>
              label="패널" value={tab} onChange={setPanel}
              options={inHall ? [['main', '항온항습기'], ['sensor', '온습도계'], ['rack', '랙']] : [['main', '전산홀'], ['sensor', '온습도계']]}
            />
          </div>
        )}
        {/* 다른 탭을 봐도 권장값과 조절 전 상태가 남도록 숨기기만 한다 */}
        {inHall && (
          <div hidden={tab !== 'main'}>
            <AirflowPanel key={hall} side={side} onSide={setSide} picked={picked} onPick={(i) => pickCrac(hall, i)} onClear={() => setCracs({ hall, list: [] })} />
          </div>
        )}
        {tab === 'sensor' && <SensorPanel halls={metered} inside={inside} onLook={(p) => {
          setFocus(false)
          cam.current?.look(p)
        }} />}
        {tab === 'rack' && !focus && (
          <>
            <p className="muted">고른 랙이 없습니다. 3D에서 랙을 누르면 문을 열고 장비별 온도를 보여줍니다.</p>
            <div className="actions">
              <button onClick={() => openHall(hall, place, hottestRack(useApp.getState().halls[hall].snap))}>가장 뜨거운 랙 보기</button>
            </div>
          </>
        )}
        {tab === 'rack' && focus && <RackPanel inside={inside} onGo={() => go(place === 'hot' ? 'hot' : 'aisle', true)} />}
        {tab === 'main' && !inHall && (place === 'plant' ? (
          <PlantPanel />
        ) : (
          <HallList
            halls={place === 'site' ? HALLS.map((h) => h.index) : halls}
            onOpen={(h) => openHall(h, 'hall')}
            onHot={(h) => openHall(h, 'aisle', hottestRack(useApp.getState().halls[h].snap))}
          />
        ))}
      </aside>
    </div>
  )
}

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
  if (place === 'plant') return <div className="title"><h2>1층 기계·전기실</h2><p>설비 형상만 표시</p></div>
  const level = hallLevel(hall)
  const on = place === 'site' ? halls : place === 'floor' ? hallsOn(level).map((h) => halls[h.index]) : [halls[hall]]
  const name = place === 'site' ? '데이터센터 전체' : place === 'floor' ? `${level}층 전산홀` : `${HALLS[hall].id} ${HALLS[hall].name}`
  const max = Math.max(...on.flatMap((h) => Array.from(h.snap.rackMax)))
  const over = on.reduce((a, h) => a + overCount(h), 0)
  return (
    <div className="title">
      <h2>{name}</h2>
      <p>
        랙 {on.length * RACKS.length}개, IT {siteTotals(on).it.toFixed(0)}kW, 최고 흡기 <StatusIcon s={inletStatus(max)} /> {max.toFixed(1)}°C
        {over > 0 && `, 상한 초과 ${over}랙`}
      </p>
    </div>
  )
}

function PlantPanel() {
  return (
    <>
      <h2>1층 기계·전기실</h2>
      <p>냉동기가 만든 냉수가 파란 배관으로 2·3층 항온항습기에 올라가고, 데워진 물은 하늘색 배관으로 돌아옵니다. 열은 초록색 냉각수 배관을 거쳐 옥상 냉각탑에서 버립니다.</p>
      <p className="muted">이 층의 설비는 시뮬레이션 값과 연결되어 있지 않습니다. 냉각 전력은 전산홀별로 계산해 전체 현황에 표시합니다.</p>
    </>
  )
}

function HallList({ halls, onOpen, onHot }: { halls: number[]; onOpen(hall: number): void; onHot(hall: number): void }) {
  const state = useApp((s) => s.halls)
  return (
    <>
      <h2>전산홀</h2>
      <div className="hall-list">
        {halls.map((i) => {
          const { snap } = state[i]
          const max = Math.max(...snap.rackMax)
          return (
            <div key={i}>
              <b>{hallLevel(i)}층 {HALLS[i].id} {HALLS[i].name}</b>
              <dl>
                <dt>최고 흡기</dt>
                <dd><StatusIcon s={inletStatus(max)} /> {max.toFixed(1)}°C</dd>
                <dt>상한 초과</dt>
                <dd>{overCount(state[i])}랙</dd>
                <dt>IT 전력</dt>
                <dd>{snap.energy.it.toFixed(0)}kW</dd>
              </dl>
              <div className="actions">
                <button onClick={() => onOpen(i)}>홀 보기</button>
                <button onClick={() => onHot(i)}>가장 뜨거운 랙으로 이동</button>
              </div>
            </div>
          )
        })}
      </div>
    </>
  )
}

function RackPanel({ inside, onGo }: { inside: boolean; onGo(): void }) {
  const snap = useHall((h) => h.snap)
  const hall = useApp((s) => s.hall)
  const rack = useApp((s) => s.rack)
  const setTab = useApp((s) => s.setTab)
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
      <RackElevation layout={snap.layout} rack={rack} deviceT={snap.deviceT} />
      <p className="muted">같은 랙을 한 번 더 누르면 문을 닫고 원래 시점으로 돌아갑니다.</p>
    </>
  )
}
