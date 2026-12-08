import { describe, expect, it } from 'vitest'
import { CRACS, DX, DY, DZ, N, RACKS, RACK_LEVELS, TILES, idx } from '../src/model/layout'
import { clearPath, findSpot, read } from '../src/sensors'
import { ThermalEngine, solid } from '../src/sim/engine'

const rack = RACKS[30]
const x = (rack.x + 0.5) * DX
const face = (rack.row.z + 1 + rack.row.facing) * DZ

describe('온습도계', () => {
  it('바닥을 가리키면 1.5m 높이로 세운다', () => {
    const t = TILES[5]
    const s = findSpot(0, [(t.x + 0.5) * DX, 10, (t.z + 0.5) * DZ], [0, -1, 0])!
    expect(s.mount).toBe('stand')
    expect(s.at[1]).toBe(1.5)
    expect(s.at[0]).toBeCloseTo((t.x + 0.5) * DX)
  })

  it('랙 앞면을 가리키면 앞면 바깥쪽에 붙인다', () => {
    const f = rack.row.facing
    const s = findSpot(0, [x, 1.2, face + f * 0.9], [0, 0, -f])!
    expect(s.mount).toBe('side')
    expect(s.normal[2]).toBe(f)
    expect((s.at[2] - face) * f).toBeGreaterThan(0)
    expect(Math.abs(s.at[2] - face)).toBeLessThan(0.08)
  })

  it('위에서 랙이나 CRAC을 가리키면 그 위에 놓고, 설비 안에는 놓지 않는다', () => {
    for (const [px, pz] of [[x, (rack.row.z + 1) * DZ], [(CRACS[0].x + 1) * DX, (CRACS[0].z + 1) * DZ]]) {
      const s = findSpot(0, [px, 10, pz], [0, -1, 0])!
      expect(s.mount).toBe('top')
      expect(s.at[1]).toBeGreaterThan(RACK_LEVELS * DY)
    }
  })

  it('홀을 벗어난 곳에는 놓을 수 없다', () => {
    expect(findSpot(0, [-5, 10, -5], [0, -1, 0])).toBeNull()
    expect(findSpot(0, [5, 1, 1], [0, 1, 0])).toBeNull()
  })

  it('랙 너머는 가려진 것으로 본다', () => {
    expect(clearPath([x, 1, rack.row.inletZ * DZ + 0.3], [x, 1, rack.row.outletZ * DZ + 0.3])).toBe(false)
    expect(clearPath([x, 1, rack.row.inletZ * DZ + 0.3], [x + 1, 1.5, rack.row.inletZ * DZ + 0.3])).toBe(true)
  })

  it('칸 중심에서는 그 칸의 온도를 읽고, 랙 안쪽 값은 섞지 않는다', () => {
    const air = new Float32Array(N).fill(22)
    for (let i = 0; i < N; i++) if (solid[i]) air[i] = 999
    const f = rack.row.facing
    expect(read({ air, dew: 10 }, [x, 1, face + f * 0.02]).t).toBeCloseTo(22)
    const c: [number, number, number] = [10, 6, 20]
    air[idx(...c)] = 30
    expect(read({ air, dew: 10 }, [(c[0] + 0.5) * DX, (c[1] + 0.5) * DY, (c[2] + 0.5) * DZ]).t).toBeCloseTo(30)
  })

  it('열복도는 냉복도보다 덥고 상대습도가 낮다', () => {
    const e = new ThermalEngine()
    e.solveSteady(1e-4)
    const snap = { air: Float32Array.from(e.s.T), dew: e.s.dew }
    const cold = read(snap, [x, 1.2, (rack.row.inletZ + 0.5) * DZ])
    const hot = read(snap, [x, 1.2, (rack.row.outletZ + 0.5) * DZ])
    expect(hot.t).toBeGreaterThan(cold.t + 2)
    expect(hot.rh).toBeLessThan(cold.rh)
  })
})
