/** 3D 공간의 지점을 지시선으로 가리키는 카드 */
import { Html } from '@react-three/drei'
import { createContext, useContext, type ReactNode, type RefObject } from 'react'
import { CRACS, DX, DY, DZ, HALLS, RACK_LEVELS, ROOM } from '../model/layout'
import { useApp } from '../store'
import { StatusIcon } from '../ui/parts'
import { BUILDING, FLOOR_H, ROOF, hallOrigin, hallsOn, levelY, type V3 } from './world'
import { inletStatus } from '../ui/format'

/** 카드가 붙을 자리. 캔버스의 이벤트 요소는 도중에 바뀌므로 따로 둔다. */
export const TagLayer = createContext<RefObject<HTMLDivElement | null>>({ current: null })

/** lift: 지시선 길이(px) */
export function Tag({ at, lift, children, small }: { at: V3; lift: number; children: ReactNode; small?: boolean }) {
  const layer = useContext(TagLayer)
  return (
    <Html position={at} zIndexRange={[5, 0]} portal={layer as RefObject<HTMLElement>}>
      <div className={small ? 'tag small' : 'tag'} style={{ paddingBottom: lift }}>
        <div>{children}</div>
        <i style={{ height: lift }} />
      </div>
    </Html>
  )
}

function MaxInlet({ halls }: { halls: number[] }) {
  const state = useApp((s) => s.halls)
  const max = Math.max(...halls.flatMap((h) => Array.from(state[h].snap.rackMax)))
  return <span><StatusIcon s={inletStatus(max)} /> 최고 흡기 {max.toFixed(1)}°C</span>
}

export function SiteTags({ onFloor }: { onFloor(level: number): void }) {
  const y = (l: number) => levelY(l) + FLOOR_H / 2
  const floor = (l: number) => (
    <>
      <b>{l}층 {hallsOn(l).map((h) => h.name).join(', ')}</b>
      <MaxInlet halls={hallsOn(l).map((h) => h.index)} />
      <button className="link" onClick={() => onFloor(l)}>층 내부 보기</button>
    </>
  )
  return (
    <>
      <Tag at={[BUILDING.x1, y(3), -13]} lift={120}>{floor(3)}</Tag>
      <Tag at={[BUILDING.x1, y(2), 13]} lift={46}>{floor(2)}</Tag>
      <Tag at={[-16, y(1), BUILDING.z1]} lift={30}>
        <b>1층 기계·전기실</b>
        <button className="link" onClick={() => onFloor(1)}>층 내부 보기</button>
      </Tag>
      <Tag at={[-11, levelY(ROOF) + 5, -11.5]} lift={34} small>냉각탑</Tag>
      <Tag at={[-54, 4, -20]} lift={34} small>비상발전기</Tag>
      <Tag at={[54, 6, -38]} lift={26} small>수전 설비</Tag>
      <Tag at={[60, 8, -13]} lift={26} small>보충수 탱크</Tag>
    </>
  )
}

const PLANT: [string, number, number][] = [
  ['냉동기', -14.6, -11], ['냉수·냉각수 펌프', -4.2, -8], ['소화펌프', -16, 12],
  ['수배전반', 13, -15], ['UPS', 13, -6.6], ['축전지', 13, 1], ['변압기', 14.4, 12.4],
]
export function PlantTags() {
  return PLANT.map(([name, x, z]) => <Tag key={name} at={[x, levelY(1) + 2.4, z]} lift={42} small>{name}</Tag>)
}

export function HallTag({ hall, onOpen }: { hall: number; onOpen(): void }) {
  const cracs = useApp((s) => s.halls[hall].snap.controls.cracs)
  const [x, y, z] = hallOrigin(hall)
  return (
    <Tag at={[x + ROOM.w / 2, y + 2.5, z + 1]} lift={44}>
      <b>{HALLS[hall].id} {HALLS[hall].name}</b>
      <MaxInlet halls={[hall]} />
      <span>항온항습기 {cracs.filter((c) => c.on).length}/{CRACS.length}대 운전</span>
      <button className="link" onClick={onOpen}>홀 보기</button>
    </Tag>
  )
}

export function CracTags({ hall, selected, onPick }: { hall: number; selected: number[]; onPick(crac: number): void }) {
  const snap = useApp((s) => s.halls[hall].snap)
  const [x, y, z] = hallOrigin(hall)
  return CRACS.map((c, i) => {
    const k = snap.controls.cracs[i]
    const { supply, ret } = snap.cracs[i]
    return (
      <Tag key={c.id} small lift={18} at={[x + (c.x + 1) * DX, y + RACK_LEVELS * DY + 0.1, z + (c.z + 1) * DZ]}>
        <button className={selected.includes(i) ? 'crac on' : 'crac'} aria-pressed={selected.includes(i)} onClick={() => onPick(i)}>
          <b>{c.id}</b>
          {k.on ? <span>{(k.fan * c.maxFlow).toFixed(1)}m³/s, {ret.toFixed(0)}→{supply.toFixed(0)}°C</span> : <span><StatusIcon s="critical" /> 정지</span>}
        </button>
      </Tag>
    )
  })
}
