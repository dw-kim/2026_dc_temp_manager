/** 3D 공간의 지점을 지시선으로 가리키는 카드 */
import { createContext, useContext, useRef, type ReactNode, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { AREAS, CRACS, DX, DY, DZ, HALLS, HALL_LEVELS, RACKS, RACK_LEVELS, ROOM, hallsIn, hallsOn } from '../model/layout'
import { useApp } from '../store'
import { CATALOG } from '../model/equipment'
import { addedBox, useAdded } from './added'
import { GENERATOR_COUNT } from './generators'
import { OFFICE_LABELS } from './office'
import { StatusIcon } from '../ui/parts'
import { AREA_Z, BUILDING, FLOOR_H, ROOF, SERVICE, ZONES, levelName, levelY, toWorld, type Service, type V3 } from './world'
import { inletStatus } from '../ui/format'
import { project, useFrame, useStage } from './engine'

/** 카드가 붙을 자리. 캔버스의 이벤트 요소는 도중에 바뀌므로 따로 둔다. */
export const TagLayer = createContext<RefObject<HTMLDivElement | null>>({ current: null })

/** lift: 지시선 길이(px) */
export function Tag({ at, lift, children, small }: { at: V3; lift: number; children: ReactNode; small?: boolean }) {
  const layer = useContext(TagLayer)
  const stage = useStage()
  const el = useRef<HTMLDivElement>(null)
  // 매 프레임 화면 좌표를 다시 구해 옮긴다. 카메라 뒤에 있으면 감춘다.
  useFrame(() => {
    const d = el.current
    if (!d) return
    const s = project(stage, at)
    if (!s) {
      d.style.visibility = 'hidden'
      return
    }
    d.style.visibility = ''
    d.style.transform = `translate3d(${s[0].toFixed(1)}px, ${s[1].toFixed(1)}px, 0)`
    // 가까운 카드가 먼 카드 위에 온다
    d.style.zIndex = String(Math.max(0, 5 - Math.floor(s[2] / 80)))
  })
  if (!layer.current) return null
  return createPortal(
    <div ref={el} style={{ position: 'absolute', left: 0, top: 0, visibility: 'hidden' }}>
      <div className={small ? 'tag small' : 'tag'} style={{ paddingBottom: lift }}>
        <div>{children}</div>
        <i style={{ height: lift }} />
      </div>
    </div>,
    layer.current,
  )
}

function MaxInlet({ halls }: { halls: number[] }) {
  const state = useApp((s) => s.halls)
  const max = Math.max(...halls.flatMap((h) => Array.from(state[h].snap.rackMax)))
  return <span><StatusIcon s={inletStatus(max)} /> 최고 흡기 {max.toFixed(1)}°C</span>
}

export function SiteTags({ onFloor }: { onFloor(level: number): void }) {
  return (
    <>
      <Tag at={[BUILDING.x1, levelY(ROOF - 1) + FLOOR_H / 2, -13]} lift={110}>
        {HALL_LEVELS.map((l) => (
          <span key={l} className="floor-row">
            <button className="link" onClick={() => onFloor(l)}>{l}층 보기</button>
            <MaxInlet halls={hallsOn(l).map((h) => h.index)} />
          </span>
        ))}
        {SERVICE.map((s) => (
          <span key={s.level} className="floor-row">
            <button className="link" onClick={() => onFloor(s.level)}>{levelName(s.level)} 보기</button>
            <span>{s.name}</span>
          </span>
        ))}
      </Tag>
      <Tag at={[ZONES[0].x - 11, levelY(ROOF) + 5, 7.7]} lift={34} small>냉각탑</Tag>
      <Tag at={[-94, 13, -38]} lift={34} small>154kV 변전소</Tag>
      <Tag at={[87, 6, -38]} lift={30} small>22.9kV 배전 설비</Tag>
      <Tag at={[109, 8, 4]} lift={26} small>보충수 탱크</Tag>
    </>
  )
}

const LABELS: Record<Service['place'], [string, V3][]> = {
  office: OFFICE_LABELS,
  plant: [
    ['냉동기', [-14.6, 2.4, -11]], ['냉수·냉각수 펌프', [-4.2, 2.4, -8]], ['소화펌프', [-16, 2.4, 12]],
    ['수배전반', [13, 2.4, -15]], ['UPS', [13, 2.4, -6.6]], ['축전지', [13, 2.4, 1]], ['변압기', [14.4, 2.4, 12.4]],
  ],
  power: [[`비상발전기 ${GENERATOR_COUNT}대`, [-12.4, 3, -4]], ['병렬 운전반', [16, 2.4, -14]], ['부하시험기', [15, 2.4, -3]], ['연료탱크', [16, 3, 8.4]]],
}
export function ServiceTags({ at }: { at: Service }) {
  return LABELS[at.place].map(([name, [x, y, z]], i) => <Tag key={i} at={[x, levelY(at.level) + y, z]} lift={at.level > 0 ? 18 : 36} small>{name}</Tag>)
}

export function AreaTag({ level, area, onOpen }: { level: number; area: number; onOpen(): void }) {
  const halls = hallsIn(level, area)
  return (
    <Tag at={[-40, levelY(level) + 3, AREA_Z[area] - 4]} lift={26}>
      <b>{AREAS[area]} {halls[0].id}~{halls[halls.length - 1].id}</b>
      <MaxInlet halls={halls.map((h) => h.index)} />
      <button className="link" onClick={onOpen}>구역 보기</button>
    </Tag>
  )
}

export function HallTag({ hall, onOpen }: { hall: number; onOpen(): void }) {
  const stopped = useApp((s) => s.halls[hall].snap.controls.cracs.filter((c) => !c.on).length)
  return (
    <Tag at={toWorld(hall, [ROOM.w / 2, 2.5, 4])} lift={16} small>
      <button className="link" onClick={onOpen}>{HALLS[hall].id} {HALLS[hall].name}</button>
      <MaxInlet halls={[hall]} />
      {stopped > 0 && <span>항온항습기 {stopped}대 정지</span>}
    </Tag>
  )
}

/** 실장 가이드에서 새로 넣은 장비. 랙 하나를 볼 때는 그 랙의 것만 가리킨다. */
export function AddedTags({ hall, focus }: { hall: number; focus: boolean }) {
  const rack = useApp((s) => s.rack)
  return useAdded(hall).filter((d) => !focus || d.rack === rack).map((d) => {
    const [x, y, z] = addedBox(d).center
    return <Tag key={d.id} small lift={focus ? 26 : 40} at={toWorld(hall, [x, y, z])}><b>새 장비</b><span>{CATALOG[d.type].name}</span></Tag>
  })
}

/** brief: 고른 것과 멈춘 것만 가리킨다 */
/** 고른 랙의 이름표. 통로 안에서는 랙 위가 화면 밖이라 쓰지 않는다. */
export function RackTag({ hall }: { hall: number }) {
  const rack = useApp((s) => s.rack)
  const max = useApp((s) => s.halls[hall].snap.rackMax[rack])
  const r = RACKS[rack]
  return (
    <Tag small lift={14} at={toWorld(hall, [(r.x + 0.5) * DX, RACK_LEVELS * DY + 0.15, (r.row.z + 1) * DZ + r.row.facing * DZ])}>
      <div className="rack-on"><b>{r.id} 선택됨</b><span><StatusIcon s={inletStatus(max)} /> 최고 흡기 {max.toFixed(1)}°C</span></div>
    </Tag>
  )
}

export function CracTags({ hall, selected, brief, onPick }: { hall: number; selected: number[]; brief: boolean; onPick(crac: number): void }) {
  const snap = useApp((s) => s.halls[hall].snap)
  return CRACS.map((c, i) => {
    const k = snap.controls.cracs[i]
    const { supply, ret, fan } = snap.cracs[i]
    if (brief && k.on && !selected.includes(i)) return null
    return (
      <Tag key={c.id} small lift={18} at={toWorld(hall, [(c.x + 1) * DX, RACK_LEVELS * DY + 0.1, (c.z + 1) * DZ])}>
        <button className={selected.includes(i) ? 'crac on' : 'crac'} aria-pressed={selected.includes(i)} onClick={() => onPick(i)}>
          <b>{c.id}</b>
          {k.on ? <span>{(fan * c.maxFlow).toFixed(1)}m³/s, {ret.toFixed(0)}→{supply.toFixed(1)}°C</span> : <span><StatusIcon s="critical" /> 정지</span>}
        </button>
      </Tag>
    )
  })
}
