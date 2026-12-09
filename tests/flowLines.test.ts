import { describe, expect, it } from 'vitest'
import { ROOM } from '../src/model/layout'
import { ThermalEngine } from '../src/sim/engine'
import { PIECE, STEP, split, streamlines, trace } from '../src/twin/flowLines'

const field = () => {
  const e = new ThermalEngine()
  e.solveSteady(1e-4)
  return { air: Float32Array.from(e.s.T), velocity: e.velocity() }
}

describe('바람길(유선)', () => {
  const air = field()

  it('토막마다 길이가 같고 홀 안에 있으며 온도가 정상 범위다', () => {
    const lines = streamlines(air, 300)
    expect(lines.length).toBe(300)
    for (const l of lines) {
      expect(l.temps.length).toBe(Math.round(PIECE / STEP) + 1)
      expect(l.points.length).toBe(l.temps.length * 3)
      for (let i = 0; i < l.temps.length; i++) {
        const [x, y, z] = l.points.slice(i * 3, i * 3 + 3)
        expect(x >= 0 && x <= ROOM.w && y >= 0 && y <= ROOM.h && z >= 0 && z <= ROOM.d).toBe(true)
        expect(l.temps[i]).toBeGreaterThan(10)
        expect(l.temps[i]).toBeLessThan(60)
      }
    }
  })

  it('긴 유선은 끝점을 나눠 가지며 이어진 토막으로 잘린다', () => {
    const per = Math.round(PIECE / STEP)
    const n = 2 * per + 5
    const line = { points: Array.from({ length: n * 3 }, (_, i) => i), temps: Array.from({ length: n }, (_, i) => i) }
    const pieces = split(line)
    expect(pieces.length).toBe(2)
    expect(pieces[0].temps.at(-1)).toBe(pieces[1].temps[0])
  })

  it('한 걸음씩 같은 간격으로 나아간다', () => {
    const { points } = trace(air, ROOM.w / 2, 0.05, ROOM.d / 2)
    for (let i = 3; i < points.length; i += 3) {
      expect(Math.hypot(points[i] - points[i - 3], points[i + 1] - points[i - 2], points[i + 2] - points[i - 1])).toBeCloseTo(STEP, 5)
    }
  })
})
