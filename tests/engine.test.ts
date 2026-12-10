import { describe, expect, it } from 'vitest'
import { CRACS, HALLS, N, NX, NY, RACKS, RACK_LEVELS, TILES, idx } from '../src/model/layout'
import { checkFit, defaultLayout, freeSlots } from '../src/model/equipment'
import { PANEL_HEAT, ThermalEngine, relativeHumidity, solid } from '../src/sim/engine'

const max = (a: ArrayLike<number>) => Math.max(...Array.from(a))
const steady = (edit?: (e: ThermalEngine) => void) => {
  const e = new ThermalEngine()
  edit?.(e)
  e.solveSteady(1e-5)
  return e
}

describe('열 해석 엔진', () => {
  it('정상상태에서 CRAC 제거 열량 = IT 발열량 + 분전반 발열량', () => {
    for (const containment of [false, true]) {
      const e = steady((x) => (x.s.controls.containment = containment))
      const removed = CRACS.reduce((a, _, c) => a + e.cracHeat(c), 0)
      expect(Math.abs(removed / (e.energy().it + PANEL_HEAT) - 1)).toBeLessThan(0.01)
    }
  })

  it('모든 칸에서 질량이 보존된다', () => {
    const e = steady()
    const st = [1, NX, NX * NY]
    const { src, sink } = e as unknown as { src: Float64Array; sink: Float64Array }
    let worst = 0
    for (let i = 0; i < N; i++) {
      if (solid[i]) continue
      let net = src[i] - sink[i]
      for (let a = 0; a < 3; a++) net -= e.flux[a][i] - (i >= st[a] ? e.flux[a][i - st[a]] : 0)
      worst = Math.max(worst, Math.abs(net))
    }
    expect(worst).toBeLessThan(1e-3)
  })

  it('온도가 급기 온도 아래로 내려가지 않는다', () => {
    const e = steady()
    for (let i = 0; i < N; i++) if (!solid[i]) expect(e.s.T[i]).toBeGreaterThan(20 - 0.01)
  })

  it('CRAC 고장은 최고 흡기온도를 높이고, 냉복도 밀폐는 낮춘다', () => {
    const base = max(steady().rackMaxInlet())
    const fault = max(steady((e) => (e.s.controls.cracs[2].on = false)).rackMaxInlet())
    const sealed = max(steady((e) => (e.s.controls.containment = true)).rackMaxInlet())
    expect(fault).toBeGreaterThan(base + 1)
    expect(sealed).toBeLessThan(base)
  })

  it('고정 부하로 오래 돌린 과도해석이 정상해석으로 수렴한다', () => {
    const a = new ThermalEngine()
    for (let i = 0; i < 400; i++) a.stepFixedLoad(60)
    const b = steady()
    const ma = a.rackMaxInlet()
    const mb = b.rackMaxInlet()
    for (const r of RACKS) expect(Math.abs(ma[r.index] - mb[r.index])).toBeLessThan(0.1)
  })

  it('설정을 바꾸면 풍량은 1분 안에, 급기온도는 10분 넘게 걸려 따라간다', () => {
    const e = steady()
    const mean = () => e.inletT.reduce((a, b) => a + b, 0) / e.inletT.length
    const from = mean()
    const fan = e.s.fan[0]
    e.s.controls.cracs.forEach((c) => ((c.setpoint = 17), (c.fan = fan + 0.2)))
    e.stepFixedLoad(1)
    expect(e.s.fan[0] - fan).toBeCloseTo(1 / 60, 5)
    expect(e.s.supplyT[0]).toBeGreaterThan(19.9)
    const log: number[] = []
    for (let t = 1; t < 3600; t++) {
      e.stepFixedLoad(1)
      if (t === 12) expect(e.s.fan[0]).toBeCloseTo(fan + 0.2, 5)
      if ([10, 60, 240, 719, 1800, 3599].includes(t)) log.push(+(mean() - from).toFixed(2))
      if (t === 240) expect(e.s.supplyT[0]).toBeGreaterThan(18)
      if (t === 900) expect(e.s.supplyT[0]).toBeLessThan(17.2)
    }
    console.log('평균 흡기 변화 10초·1분·4분·12분·30분·60분', log)
  })

  it('상태를 복제하면 같은 궤적을 재현한다', () => {
    const a = new ThermalEngine()
    for (let i = 0; i < 20; i++) a.step(30)
    const b = new ThermalEngine(a.s)
    a.step(30)
    b.step(30)
    // 유동장 재사용 허용오차만큼의 차이는 남는다
    expect(Math.abs(max(b.rackMaxInlet()) - max(a.rackMaxInlet()))).toBeLessThan(0.1)
    expect(b.energy().it).toBeCloseTo(a.energy().it, 9)
  })

  it('풍속장이 타일→랙→열복도→CRAC 방향으로 흐른다', () => {
    const e = steady()
    const v = e.velocity()
    const mean = (cells: number[], a: number) => cells.reduce((s, i) => s + v[i * 3 + a], 0) / cells.length
    expect(mean(TILES.map((t) => idx(t.x, 0, t.z)), 1)).toBeGreaterThan(0.3)
    for (const f of [1, -1]) {
      const row = RACKS.filter((r) => r.row.facing === f)
      expect(f * mean(row.map((r) => idx(r.x, 1, r.row.inletZ)), 2)).toBeLessThan(0)
      expect(f * mean(row.map((r) => idx(r.x, 1, r.row.outletZ)), 2)).toBeLessThan(0)
    }
    expect(mean(CRACS.map((c) => idx(c.x, RACK_LEVELS, c.z)), 1)).toBeLessThan(-0.5)
    expect(Math.max(...v.map(Math.abs))).toBeLessThan(12)
  })

  it('상대습도: 이슬점 = 온도이면 100%', () => {
    expect(relativeHumidity(20, 20)).toBeCloseTo(100)
    expect(relativeHumidity(24, 10)).toBeCloseTo(41, 0)
  })

  it('하루를 돌려도 값이 물리적 범위에 있다', () => {
    const e = new ThermalEngine()
    for (let i = 0; i < 288; i++) {
      e.step(300)
      expect(max(e.rackMaxInlet())).toBeLessThan(35)
      expect(e.energy().pue).toBeGreaterThan(1.1)
      expect(e.energy().pue).toBeLessThan(1.8)
    }
  })
})

describe('실장', () => {
  it('초기 배치에 겹침이나 전력 초과가 없다', () => {
    for (const h of HALLS) {
      const l = defaultLayout(h.index, h.profile)
      expect(l.devices.filter((d) => checkFit(l, d.type, d.rack, d.u, d.id))).toEqual([])
      // 장비끼리 위아래로 한 칸 이상 떨어져 있다
      expect(l.devices.filter((d) => !freeSlots(l, d.type, d.rack, d.id).includes(d.u))).toEqual([])
      expect(new Set(l.devices.map((d) => d.id)).size).toBe(l.devices.length)
    }
  })
  it('급기가 충분하면 블랭킹 패널이 흡기온도를 낮춘다', () => {
    // 급기가 부족하면 재순환이 다른 랙으로 옮겨 갈 뿐이라 성립하지 않는다
    const run = (on: boolean) =>
      steady((e) => {
        e.s.controls.cracs.forEach((c) => (c.fan = 1))
        e.setLayout({ ...e.s.layout, blanking: e.s.layout.blanking.map(() => on) })
      })
    const before = run(false)
    const after = run(true)
    expect(max(after.rackMaxInlet())).toBeLessThan(max(before.rackMaxInlet()))
  })
})
