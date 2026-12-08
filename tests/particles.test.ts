import { describe, expect, it } from 'vitest'
import { CRACS, ROOM } from '../src/model/layout'
import { ThermalEngine } from '../src/sim/engine'
import { Particles, STRIDE, TRAIL } from '../src/twin/particles'

const field = (edit?: (e: ThermalEngine) => void) => {
  const e = new ThermalEngine()
  edit?.(e)
  e.solveSteady(1e-4)
  return {
    air: Float32Array.from(e.s.T),
    velocity: e.velocity(),
    cracs: CRACS.map((_, c) => ({ supply: e.s.supplyT[c], goal: e.supplyGoal[c], fan: e.s.fan[c], ret: e.returnT[c], heat: e.cracHeat(c) })),
  }
}

describe('기류 입자', () => {
  it('홀을 벗어나지 않고, 바닥 아래와 실내를 계속 순환한다', () => {
    const p = new Particles(400, field())
    const below = new Uint8Array(400)
    const above = new Uint8Array(400)
    for (let i = 0; i < 1200; i++) {
      p.step(0.1)
      for (let k = 0; k < 400; k++) {
        const [x, y, z, t] = p.data.subarray(k * STRIDE * 4, k * STRIDE * 4 + 4)
        if (!(x >= 0 && x <= ROOM.w && z >= 0 && z <= ROOM.d && y >= -0.6 && y <= ROOM.h && t > 10 && t < 60)) throw new Error(`입자 ${k}: ${[x, y, z, t]}`)
        if (y < -0.1) below[k] = 1
        if (y > 1) above[k] = 1
      }
    }
    expect(below.every(Boolean)).toBe(true)
    expect(above.every(Boolean)).toBe(true)
  })

  it('CRAC이 모두 멈추면 바닥 아래로는 흐르지 않는다', () => {
    const p = new Particles(100, field((e) => e.s.controls.cracs.forEach((c) => (c.on = false))))
    for (let i = 0; i < 1000; i++) {
      p.step(0.1)
      for (let k = 0; k < 100; k++) if (p.data[k * STRIDE * 4 + 1] < 0) throw new Error(`입자 ${k}가 바닥 아래에 있다`)
    }
    expect(Array.from({ length: 100 }, (_, k) => p.data[(k * STRIDE + TRAIL) * 4 + 3]).some((a) => a > 0.5)).toBe(true)
  })
})
