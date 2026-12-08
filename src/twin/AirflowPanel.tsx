import { useState } from 'react'
import { CRACS } from '../model/layout'
import { changeControls, useApp, useHall } from '../store'
import { ALL_CRACS, useCooling } from '../ui/cooling'
import { inletStatus } from '../ui/format'
import { Segmented, StatusIcon } from '../ui/parts'

const SIDES = {
  left: { name: '왼쪽 벽', list: ALL_CRACS.filter((i) => CRACS[i].x === 0) },
  right: { name: '오른쪽 벽', list: ALL_CRACS.filter((i) => CRACS[i].x > 0) },
}
export type Side = keyof typeof SIDES
export const sideOf = (crac: number): Side => (SIDES.left.list.includes(crac) ? 'left' : 'right')

interface Props {
  side: Side
  onSide(s: Side): void
  picked: number[]
  onPick(i: number): void
  onClear(): void
}
/** 항온항습기 조절. 권장값과 홀 전체 게이지는 늘 보이고, 나머지는 벽면별 탭으로 나눈다. */
export function AirflowPanel({ side, onSide, picked, onPick, onClear }: Props) {
  const snap = useHall((h) => h.snap)
  const speed = useApp((s) => s.speed)
  /** 처음 조절하기 직전의 측정값 */
  const [before, setBefore] = useState<typeof snap | null>(null)
  const [item, setItem] = useState<'flow' | 'temp'>('flow')
  const { cracs } = snap.controls
  const max = Math.max(...snap.rackMax)

  const change = (edit: Parameters<typeof changeControls>[0]) => {
    setBefore((b) => b ?? snap)
    changeControls(edit)
  }
  const { guide, settling, flow, temp } = useCooling(change)
  /** 묶음의 정지·가동 단추. 하나라도 멈춰 있으면 먼저 모두 가동한다. */
  const power = (name: string, list: number[]) => {
    const on = list.every((i) => cracs[i].on)
    const label = (list.length > 1 ? '모두 ' : '') + (on ? '정지' : '가동')
    return (
      <button className={on ? 'power' : 'power off'} aria-label={`${name} ${label}`} onClick={() => change((x) => list.forEach((i) => (x.cracs[i].on = !on)))}>
        {label}
      </button>
    )
  }
  const pickedName = picked.length === 1 ? CRACS[picked[0]].id : `고른 ${picked.length}대`

  return (
    <section className="airflow" aria-label="항온항습기 조절">
      <div className="guide">
        {guide((inlet, kw) => <>권장값을 모두 적용하면 최고 흡기 {inlet}, 냉각 전력 {kw}로 예상됩니다.</>)}
      </div>

      <div className="gauges whole">
        <div className="row cols"><span /><span /><span>현재</span><span>권장</span></div>
        <h3>전체 {ALL_CRACS.length}대 {power('홀 전체', ALL_CRACS)}</h3>
        <div className="row"><span>급기 온도</span>{temp('홀 전체', ALL_CRACS)}</div>
        <div className="row"><span>풍량</span>{flow('홀 전체', ALL_CRACS)}</div>
        {settling}
      </div>

      <Segmented label="조절 범위" value={side} onChange={onSide} options={[['left', SIDES.left.name], ['right', SIDES.right.name]]} />
      <div className="gauges">
        {picked.length > 0 && (
          <div className="picked">
            <h3>{pickedName} {power(pickedName, picked)} <button className="link" onClick={onClear}>선택 해제</button></h3>
            <div className="row"><span>급기 온도</span>{temp(pickedName, picked)}</div>
            <div className="row"><span>풍량</span>{flow(pickedName, picked)}</div>
          </div>
        )}
        <h3>{SIDES[side].name} {SIDES[side].list.length}대 함께 {power(SIDES[side].name, SIDES[side].list)}</h3>
        <div className="row"><span>급기 온도</span>{temp(SIDES[side].name, SIDES[side].list)}</div>
        <div className="row"><span>풍량</span>{flow(SIDES[side].name, SIDES[side].list)}</div>
        <div className="bar">
          <h3>호기별</h3>
          <Segmented label="호기별 조절 항목" value={item} onChange={setItem} options={[['flow', '풍량'], ['temp', '급기 온도']]} />
        </div>
        {SIDES[side].list.map((i) => (
          <div key={i} className={picked.includes(i) ? 'row sel' : 'row'}>
            <span className="unit">
              <button className="link" aria-pressed={picked.includes(i)} onClick={() => onPick(i)}>{CRACS[i].id.replace('CRAC-', '')}호기</button>
              {power(CRACS[i].id, [i])}
            </span>
            {item === 'flow' ? flow(CRACS[i].id, [i]) : temp(CRACS[i].id, [i])}
          </div>
        ))}
      </div>

      {before && (
        <div className="guide">
          <p>
            최고 흡기 {Math.max(...before.rackMax).toFixed(1)} → <StatusIcon s={inletStatus(max)} /> <b>{max.toFixed(1)}°C</b>
            <br />
            냉각 전력 {before.energy.cooling.toFixed(0)} → <b>{snap.energy.cooling.toFixed(0)}kW</b>
          </p>
          {speed === 0 && <p>시간이 정지되어 있어 풍량과 온도는 그대로입니다. 위쪽에서 배속을 고르세요.</p>}
          <div className="actions">
            <button
              onClick={() => {
                changeControls((x) => (x.cracs = structuredClone(before.controls.cracs)))
                setBefore(null)
              }}
            >
              조절 전으로 되돌리기
            </button>
          </div>
        </div>
      )}
    </section>
  )
}
