import { expect, test } from 'vitest'
import { RACKS } from '../src/model/layout'
import { search } from '../src/twin/search'

test('홀과 랙을 함께 적으면 그 랙 하나를 찾는다', () => {
  const hits = search('3홀 a05', 0)
  expect(hits).toHaveLength(1)
  expect(hits[0].hall).toBe(2)
  expect(RACKS[hits[0].rack!].id).toBe('A05')
})
test('홀을 적지 않으면 지금 보는 홀이 먼저 나온다', () => {
  expect(search('B12', 9)[0]).toMatchObject({ hall: 9, label: '10홀 B12' })
})
test('항온항습기는 번호를 줄여 적어도 찾고, 1호기와 11호기를 헷갈리지 않는다', () => {
  expect(search('2홀 crac 1', 0)).toEqual([{ hall: 1, crac: 0, label: '2홀 CRAC-01' }])
  expect(search('항온항습기 11', 4)[0]).toMatchObject({ hall: 4, crac: 10 })
})
test('홀 번호는 정확히 맞아야 한다', () => {
  expect(search('1홀', 5).map((h) => h.hall)).toEqual([0])
  expect(search('99홀', 0)).toEqual([])
  expect(search('  ', 0)).toEqual([])
})
