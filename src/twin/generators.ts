/** 지하 2층 비상발전기실 */
import type { Batch } from './batch'
import { wall } from './walls'
import { ZONE } from './world'

const { x0, x1, z0, z1 } = ZONE
const ROWS_Z = Array.from({ length: 6 }, (_, i) => -14.8 + i * 5.2)
const COLS_X = [-19.4, -5.4]
export const GENERATOR_COUNT = ROWS_Z.length * COLS_X.length

/** 길이 10m. 왼쪽부터 방열기, 엔진, 발전기, 제어반 */
function generator(b: Batch, x: number, y: number, z: number) {
  b.box('concrete', x, y + 0.12, z, 10.6, 0.24, 2.7)
  for (const s of [-0.75, 0.75]) b.box('darkSteel', x, y + 0.42, z + s, 10, 0.34, 0.2)
  b.box('black', x - 4.3, y + 1.6, z, 0.8, 2.3, 2.3)
  b.box('louver', x - 4.72, y + 1.6, z, 0.06, 2, 2)
  b.cyl('steel', [x - 3.9, y + 1.6, z], [x - 3.7, y + 1.6, z], 0.85, 28)
  b.box('fuel', x - 1.4, y + 1.2, z, 4.2, 1.2, 1.3)
  for (const s of [-1, 1]) {
    for (let k = 0; k < 8; k++) b.box('fuel', x - 3.1 + k * 0.48, y + 1.98, z + s * 0.42, 0.4, 0.5, 0.5)
    b.cyl('steel', [x - 3.3, y + 2.36, z + s * 0.42], [x + 0.6, y + 2.36, z + s * 0.42], 0.11, 12)
  }
  b.cyl('gray', [x + 0.9, y + 1.35, z], [x + 3.5, y + 1.35, z], 0.78, 28)
  b.box('gray', x + 2.2, y + 2.2, z, 1.3, 0.6, 1)
  b.box('white', x + 4.5, y + 1.3, z, 0.6, 1.7, 1.2)
  b.box('black', x + 4.82, y + 1.6, z, 0.03, 0.4, 0.7)
  // 배기관과 소음기
  b.pipe('steel', [[x + 0.6, y + 2.4, z], [x + 0.6, y + 3.3, z], [x - 0.6, y + 3.3, z]], 0.16, false)
  b.cyl('steel', [x - 3.4, y + 3.3, z], [x - 0.6, y + 3.3, z], 0.4, 22)
}

export function drawGenerators(b: Batch, y: number) {
  b.span('epoxy', x0, y, z0, x1, y + 0.02, z1)
  wall(b, 3.6, z0, 3.8, z1, y)
  wall(b, 3.8, 1, x1, 1.2, y)
  for (const x of COLS_X) {
    for (const z of ROWS_Z) {
      generator(b, x, y, z)
      b.pipe('steel', [[x - 3.4, y + 3.3, z], [x - 5.8, y + 3.3, z]], 0.16, false)
      b.pipe('fuel', [[x + 2.6, y + 0.35, z + 1.5], [x + 6.2, y + 0.35, z + 1.5]], 0.05, false)
    }
    // 배기 모음관은 위층으로, 연료관은 탱크실로
    b.pipe('steel', [[x - 5.8, y + 3.3, ROWS_Z[0] - 1], [x - 5.8, y + 3.3, 16.8], [x - 5.8, y + 4.6, 16.8]], 0.36)
    b.pipe('fuel', [[x + 6.2, y + 0.35, ROWS_Z[0]], [x + 6.2, y + 0.35, 16.4], [9, y + 0.35, 16.4]], 0.07, false)
  }
  // 연료탱크실
  for (const z of [4.6, 8.4, 12.2]) {
    b.cyl('white', [8.4, y + 1.75, z], [24, y + 1.75, z], 1.35, 34)
    for (const x of [8.4, 24]) b.cyl('steel', [x - 0.06, y + 1.75, z], [x + 0.06, y + 1.75, z], 1.37, 34)
    for (const x of [11, 16.2, 21.4]) b.box('concrete', x, y + 0.35, z, 0.6, 0.7, 2.3)
    b.box('steel', 16.2, y + 3.15, z, 6, 0.06, 0.8)
    b.pipe('fuel', [[9.4, y + 0.6, z], [6.4, y + 0.6, z], [6.4, y + 0.35, 16.4]], 0.08, false)
  }
  // 병렬 운전반과 부하시험기
  for (const z of [-14.5, -9])
    for (let i = 0; i < 20; i++) {
      const x = 6.4 + i
      b.box('gray', x, y + 1.15, z, 0.97, 2.3, 1.2)
      b.box('black', x, y + 1.75, z + 0.61, 0.45, 0.3, 0.02)
      b.box(i % 6 === 5 ? 'fuel' : 'condenser', x + 0.3, y + 1.75, z + 0.62, 0.06, 0.06, 0.03)
    }
  for (const x of [9, 15, 21]) {
    b.box('white', x, y + 1.2, -3.2, 4, 2.3, 2)
    b.box('louver', x, y + 1.2, -2.18, 3.4, 1.7, 0.05)
  }
}
