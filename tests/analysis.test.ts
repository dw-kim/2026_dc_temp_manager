import { beforeAll, describe, expect, it } from 'vitest'
import { checkFit, freeSlots } from '../src/model/equipment'
import { RACKS } from '../src/model/layout'
import { addDevices, applyAction, evaluate, forecast, optimizeCooling, optimizeLayout, recommendPlacement } from '../src/sim/analysis'
import { ThermalEngine } from '../src/sim/engine'

const timed = <T,>(label: string, f: () => T) => {
  const t = performance.now()
  const r = f()
  console.log(label, Math.round(performance.now() - t), 'ms')
  return r
}

describe('분석', () => {
  let e: ThermalEngine
  beforeAll(() => {
    e = new ThermalEngine()
    e.s.t = 4 * 3600
    for (let i = 0; i < 60; i++) e.step(300)
    for (let i = 0; i < 60; i++) e.step(60)
  })

  it('CRAC 고장 직후 30분 예측이 현재값 유지 가정보다 정확하다', () => {
    const x = new ThermalEngine(e.s)
    x.s.controls.cracs[2].on = false
    x.step(10)
    const now = x.rackMaxInlet()
    const f = timed('forecast', () => forecast(x.s, 30))
    for (let i = 0; i < 180; i++) x.step(10)
    const real = x.rackMaxInlet()
    const mae = (p: ArrayLike<number>) => real.reduce((a, v, i) => a + Math.abs(v - p[i]), 0) / real.length
    console.log('mae model', mae(f.rackMax[30]), 'persist', mae(now), 'max', Math.max(...now), Math.max(...real))
    expect(mae(f.rackMax[30])).toBeLessThan(mae(now) * 0.6)
  })

  it('냉각 최적화는 한계온도를 지키면서 냉방전력을 줄인다', () => {
    const p = timed('cooling', () => optimizeCooling(e.s, 26))
    console.log(p.current.maxInlet, p.current.energy, '→', p.best.maxInlet, p.best.energy, p.controls.cracs, p.evaluated)
    expect(p.feasible).toBe(true)
    if (p.current.maxInlet <= 26) expect(p.best.energy.cooling).toBeLessThan(p.current.energy.cooling)
  })

  it('신규 장비 추천 위치는 실제로 비어 있고 최악의 위치보다 낫다', () => {
    const p = timed('placement', () => recommendPlacement(e.s, 'gpu', 2, 0.8))
    console.log(p.before.maxInlet, p.evaluated)
    for (const o of [...p.ranking, p.worst!]) console.log(RACKS[o.rack].id, o.u, o.rackInlet.toFixed(2), o.roomMax.toFixed(2), o.reasons.join(' / '))
    expect(p.picks).toHaveLength(2)
    expect(checkFit(e.s.layout, 'gpu', p.picks[0].rack, p.picks[0].u)).toBeNull()
    let l = e.s.layout
    for (const o of p.picks) {
      expect(freeSlots(l, 'gpu', o.rack)).toContain(o.u)
      l = addDevices(l, 'gpu', [o])
    }
    expect(p.picks[0].cost).toBeLessThan(p.worst!.cost)
    expect(addDevices(e.s.layout, 'gpu', p.picks).devices).toHaveLength(e.s.layout.devices.length + 2)
  })

  it('빈 랙을 빼면 장비가 있는 랙에만 추천한다', () => {
    const used = new Set(e.s.layout.devices.map((d) => d.rack))
    const p = recommendPlacement(e.s, 'gpu', 2, 0.8, false)
    expect(p.picks).toHaveLength(2)
    for (const o of [...p.picks, ...p.ranking, p.worst!]) expect(used.has(o.rack)).toBe(true)
    p.rackIfPlaced.forEach((v, r) => Number.isFinite(v) && expect(used.has(r)).toBe(true))
  })

  it('랙을 지정하면 그 랙에만 추천한다', () => {
    const rack = RACKS.findIndex((r) => freeSlots(e.s.layout, 'gpu', r.index).length >= 2)
    const p = recommendPlacement(e.s, 'gpu', 2, 0.8, true, [rack])
    expect(p.picks.length).toBeGreaterThan(0)
    for (const o of [...p.picks, ...p.ranking]) expect(o.rack).toBe(rack)
    expect(p.worst).toBeNull()
    p.rackIfPlaced.forEach((v, r) => Number.isFinite(v) && expect(r).toBe(rack))
  })

  it('GPU를 상단에서 하단으로 내리면 그 장비의 온도가 내려간다', () => {
    const i = e.s.layout.devices.findIndex((d) => d.type === 'gpu' && d.u === 33)
    const devices = e.s.layout.devices.map((d, k) => (k === i ? { ...d, u: 12 } : d))
    const before = evaluate(e.s, { planUtil: 0.8 })
    const after = evaluate(e.s, { planUtil: 0.8, layout: { ...e.s.layout, devices } })
    expect(after.deviceT[i]).toBeLessThan(before.deviceT[i] - 1)
  })

  it('재배치안은 순서대로 실행 가능하고 최고온도를 낮춘다', () => {
    const p = timed('layout', () => optimizeLayout(e.s, 5, 0.8))
    for (const s of p.steps) console.log(s.text, s.roomMax.toFixed(2), s.gain.toFixed(2))
    let l = e.s.layout
    for (const { action: a } of p.steps) {
      if (a.kind === 'move') expect(freeSlots(l, a.type, a.toRack, a.device)).toContain(a.toU)
      l = applyAction(l, a)
    }
    console.log(p.before.maxInlet, p.after.maxInlet, p.evaluated)
    expect(p.after.maxInlet).toBeLessThan(p.before.maxInlet - 0.5)
    expect(evaluate(e.s, { layout: l, planUtil: 0.8 }).maxInlet).toBeCloseTo(p.after.maxInlet, 2)
  })
})
