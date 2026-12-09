import { expect, test } from 'vitest'
import { GRID_CO2, mergeHistory, metrics, rules } from '../src/dash/data'
import type { HistoryPoint } from '../src/data/source'

const p = (t: number, it: number, pue: number): HistoryPoint => ({ t, it, pue, maxInlet: 25, cooling: it / 4, avgInlet: 22, rackMax: new Float32Array() })

test('홀을 합친 PUE는 전력으로 가중한다', () => {
  const [m] = mergeHistory([[p(0, 100, 1.2)], [p(0, 300, 1.6)]])
  expect(m).toMatchObject({ t: 0, it: 400, total: 600 })
  expect(m.pue).toBeCloseTo(1.5)
})

test('탄소 지표는 재생에너지 몫을 빼고, 연간 배출량은 빼지 않는다', () => {
  const m = metrics({ it: 10000, cooling: 3000, total: 14000 }, 10000)
  expect(m.pue).toBeCloseTo(1.4)
  expect(m.cue).toBeCloseTo(1.4 * GRID_CO2 * (1 - m.ref))
  expect(m.co2Year).toBeCloseTo(14 * 8760 * GRID_CO2)
})

test('규제는 규모 기준과 목표치를 나눠 판정한다', () => {
  const state = (it: number, total: number) => {
    const m = metrics({ it, cooling: 0, total }, it)
    return Object.fromEntries(rules({ it, total, ...m }).map((r) => [r.name, r.state]))
  }
  expect(state(10000, 14000)).toMatchObject({ 전력계통영향평가: 'scope', 배출권거래제: 'scope', '독일 EnEfG 2027': 'good', '독일 EnEfG 2030': 'warning' })
  expect(state(100, 125)).toMatchObject({ 전력계통영향평가: 'out', 에너지다소비사업자: 'out', 배출권거래제: 'out', 'EU 에너지효율지침': 'out', '독일 EnEfG 2030': 'good' })
})
