import { Color3, CreateGreasedLine, GreasedLineMeshColorDistributionType, GreasedLineMeshColorMode, GreasedLineMeshMaterialType, type GreasedLineBaseMesh, type StandardMaterial } from './babylon'
import { useEffect, useRef, useState } from 'react'
import { useApp } from '../store'
import { EQUIP, thermalRGB, toF } from '../ui/format'
import { usePace } from './Airflow'
import { cutLines } from './cutaway'
import { useFrame, useNodes } from './engine'
import { PIECE, streamlines } from './flowLines'
import { onTop } from './HeatVolume'
import { isInside, type Place } from './world'

/** 장소별 토막 수, 선 굵기(m). 멀리서 볼수록 굵게 그려야 보인다. */
const STYLE = { far: [170, 0.07], hall: [380, 0.035], inside: [800, 0.016] }
/** 점선 한 마디(m)와 그 가운데 그려지는 비율 */
const DASH = 0.75
const DRAWN = 0.3
/** 바람길 전체를 보여 주는 바탕 선의 불투명도 */
const TRACK = 0.28
/** 점선이 흘러가는 기본 속도(m/s). 재생 배속을 곱한다. */
const SPEED = 0.8
/** 풍속장이 바뀌어도 유선은 이 간격(ms)보다 자주 다시 긋지 않는다 */
const REDRAW = 2000

const linear = (c: number) => {
  const v = c / 255
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
}
const colorOf = (t: number) => {
  const [r, g, b] = thermalRGB(Math.min(0.996, Math.max(0.004, toF(t, EQUIP)))).map(linear)
  return new Color3(r * 1.15 + 0.03, g * 1.15 + 0.03, b * 1.15 + 0.03)
}

/** 바람길을 흐린 선으로 긋고, 그 위로 밝은 점선이 바람 방향으로 흘러간다. 색은 그 지점의 공기 온도다. */
export function Streamlines({ hall, place }: { hall: number; place: Place }) {
  const [count, width] = STYLE[isInside(place) ? 'inside' : place === 'hall' ? 'hall' : 'far']
  const pace = usePace()
  // 시뮬레이션이 자주 갱신돼도 유선은 REDRAW 간격으로만 다시 긋는다
  const snap = useApp((s) => s.halls[hall].snap)
  const [field, setField] = useState(snap)
  const last = useRef(0)
  useEffect(() => {
    if (snap === field) return
    const t = setTimeout(() => {
      last.current = performance.now()
      setField(useApp.getState().halls[hall].snap)
    }, Math.max(0, last.current + REDRAW - performance.now()))
    return () => clearTimeout(t)
  }, [snap, field, hall])

  const made = useNodes((scene) => {
    const lines = streamlines(field, count)
    const points = lines.map((l) => l.points)
    const colors = lines.flatMap((l) => l.temps.map(colorOf))
    // dash가 있으면 흘러가는 점선, 없으면 흐린 바탕 선
    const make = (name: string, dash: boolean) => {
      const m = CreateGreasedLine(
        name,
        { points },
        {
          materialType: GreasedLineMeshMaterialType.MATERIAL_TYPE_STANDARD,
          width: dash ? width : width * 0.6,
          sizeAttenuation: false,
          useColors: true,
          colors,
          colorMode: GreasedLineMeshColorMode.COLOR_MODE_SET,
          colorDistributionType: GreasedLineMeshColorDistributionType.COLOR_DISTRIBUTION_TYPE_SEGMENT,
          useDash: dash,
          dashCount: PIECE / DASH,
          dashRatio: 1 - DRAWN,
        },
        scene,
      ) as GreasedLineBaseMesh
      const mat = m.material as StandardMaterial
      mat.disableLighting = true
      mat.backFaceCulling = false
      if (!dash) {
        mat.alpha = TRACK
        mat.disableDepthWrite = true
      }
      cutLines(mat)
      m.isPickable = false
      m.alwaysSelectAsActiveMesh = true
      onTop(m, dash ? 4 : 3)
      m.onDisposeObservable.addOnce(() => mat.dispose(true, true))
      return m
    }
    const track = make('streamline-track', false)
    const flow = make('streamline-flow', true)
    return { nodes: [track, flow], flow }
  }, [field, count, width])

  const offset = useRef(0)
  const [still] = useState(() => matchMedia('(prefers-reduced-motion: reduce)').matches)
  useFrame((dt) => {
    const mat = made?.flow.greasedLineMaterial
    if (!mat || !pace || still) return
    // 점선 무늬를 앞쪽(바람이 가는 쪽)으로 민다
    offset.current = (offset.current - (dt * SPEED * pace) / PIECE) % 1
    mat.dashOffset = offset.current
  })
  return null
}
