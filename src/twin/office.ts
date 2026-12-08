/** 1층: 직원 사무실과 로비, 회의실, 식당 */
import type { Batch } from './batch'
import { wall } from './walls'
import type { V3 } from './world'

type Rect = [x0: number, z0: number, x1: number, z1: number]
type Draw = (b: Batch, y: number, r: Rect) => void

function chair(b: Batch, x: number, y: number, z: number, back: number) {
  b.box('cableDark', x, y + 0.46, z, 0.46, 0.08, 0.46)
  b.box('steel', x, y + 0.22, z, 0.06, 0.42, 0.06)
  b.box('cableDark', x, y + 0.76, z + back * 0.22, 0.44, 0.5, 0.06)
}

function plant(b: Batch, x: number, y: number, z: number) {
  b.cyl('white', [x, y, z], [x, y + 0.45, z], 0.2, 14, 0.26)
  for (const [dx, dy, dz, r] of [[0, 0.95, 0, 0.36], [0.2, 0.72, 0.1, 0.25], [-0.18, 0.75, -0.1, 0.26]]) b.ball('grass', [x + dx, y + dy, z + dz], r, 9)
}

function sofa(b: Batch, x: number, y: number, z: number, back: number) {
  b.box('cableBlue', x, y + 0.24, z, 2, 0.36, 0.8)
  b.box('cableBlue', x, y + 0.58, z + back * 0.33, 2, 0.5, 0.16)
}

/** 네 명씩 마주 앉는 책상 묶음을 방 크기에 맞춰 채운다 */
const desks: Draw = (b, y, [x0, z0, x1, z1]) => {
  const nx = Math.floor((x1 - x0 - 1.5) / 8.4)
  const nz = Math.floor((z1 - z0 - 1) / 4.6)
  for (let i = 0; i < nx; i++)
    for (let k = 0; k < nz; k++) {
      const cx = x0 + ((i + 0.5) * (x1 - x0)) / nx
      const cz = z0 + ((k + 0.5) * (z1 - z0)) / nz
      b.box('gray', cx, y + 0.95, cz, 6.4, 0.5, 0.04)
      for (let d = 0; d < 4; d++)
        for (const s of [-1, 1]) {
          const x = cx - 2.4 + d * 1.6
          b.box('white', x, y + 0.73, cz + s * 0.4, 1.57, 0.04, 0.74)
          b.box('darkSteel', x - 0.76, y + 0.36, cz + s * 0.4, 0.04, 0.72, 0.6)
          b.box('black', x, y + 1.02, cz + s * 0.2, 0.62, 0.36, 0.03)
          chair(b, x, y, cz + s * 1.1, s)
        }
      plant(b, cx + 3.7, y, cz)
    }
}

/** 벽으로 나눈 회의실 여러 개 */
const meetings = (n: number): Draw => (b, y, [x0, z0, x1, z1]) => {
  const w = (x1 - x0) / n
  for (let i = 0; i < n; i++) {
    const cx = x0 + (i + 0.5) * w
    const cz = (z0 + z1) / 2
    const seats = Math.floor((z1 - z0 - 5) / 1.1)
    if (i) wall(b, x0 + i * w - 0.05, z0, x0 + i * w + 0.05, z1, y)
    b.box('wood', cx, y + 0.72, cz, 1.7, 0.06, seats * 1.1)
    b.box('darkSteel', cx, y + 0.35, cz, 0.5, 0.7, seats * 0.8)
    b.box('black', cx, y + 1, z0 + 0.25, Math.min(2.4, w - 1), 1, 0.06)
    for (let k = 0; k < seats; k++)
      for (const s of [-1, 1]) {
        const z = cz + (k - (seats - 1) / 2) * 1.1
        b.box('cableDark', cx + s * 1.25, y + 0.46, z, 0.46, 0.08, 0.46)
        b.box('cableDark', cx + s * 1.47, y + 0.76, z, 0.06, 0.5, 0.44)
      }
  }
}

const cafeteria: Draw = (b, y, [x0, z0, x1, z1]) => {
  b.box('steel', (x0 + x1) / 2, y + 0.5, z0 + 2, x1 - x0 - 6, 1, 0.9)
  b.box('wood', (x0 + x1) / 2, y + 1.02, z0 + 2, x1 - x0 - 5.8, 0.05, 1.1)
  for (let x = x0 + 2.6; x < x1 - 1.6; x += 3.5)
    for (let z = z0 + 5; z < z1 - 1.4; z += 2.9) {
      b.box('wood', x, y + 0.73, z, 1.7, 0.05, 0.8)
      b.box('steel', x, y + 0.36, z, 0.1, 0.7, 0.1)
      for (const dx of [-0.45, 0.45]) for (const s of [-1, 1]) b.box('fiber', x + dx, y + 0.44, z + s * 0.75, 0.4, 0.06, 0.4)
    }
}

const lounge: Draw = (b, y, [x0, z0, x1, z1]) => {
  for (let x = x0 + 3; x < x1 - 2; x += 4.6)
    for (let z = z0 + 3.4; z < z1 - 2; z += 5) {
      sofa(b, x, y, z - 1.2, -1)
      sofa(b, x, y, z + 1.2, 1)
      b.box('wood', x, y + 0.36, z, 1.2, 0.06, 0.6)
      plant(b, x + 1.7, y, z)
    }
}

const training: Draw = (b, y, [x0, z0, x1, z1]) => {
  b.box('black', (x0 + x1) / 2, y + 1.1, z1 - 0.6, 6, 1.4, 0.08)
  for (let z = z1 - 4.4; z > z0 + 2; z -= 2)
    for (let x = x0 + 2.2; x < x1 - 1.5; x += 2.1) {
      b.box('white', x, y + 0.73, z, 1.8, 0.04, 0.55)
      b.box('darkSteel', x, y + 0.36, z, 1.5, 0.7, 0.04)
      for (const dx of [-0.45, 0.45]) chair(b, x + dx, y, z - 0.65, -1)
    }
}

const lobby: Draw = (b, y, [x0, z0, x1, z1]) => {
  const cx = (x0 + x1) / 2
  b.span('paving', x0, y + 0.03, z0, x1, y + 0.045, z1)
  b.box('white', cx, y + 0.55, z0 + 5, 5, 1.1, 0.8)
  b.box('wood', cx, y + 1.12, z0 + 5, 5.2, 0.05, 1)
  for (const dx of [-5.4, -4, 4, 5.4]) b.box('steel', cx + dx, y + 0.5, z0 + 5, 0.25, 1, 1.5)
  for (const s of [-1, 1]) {
    sofa(b, cx + s * 5, y, z0 + 11, -1)
    sofa(b, cx + s * 5, y, z0 + 13.6, 1)
    for (const z of [z0 + 9, z1 - 2]) plant(b, cx + s * 7, y, z)
  }
}

/** 대형 화면을 마주 보는 관제석 */
const control: Draw = (b, y, [x0, z0, x1]) => {
  const cx = (x0 + x1) / 2
  for (let i = 0; i < 10; i++) b.box(i % 3 === 1 ? 'supply' : 'glass', cx - 9 + i * 2, y + 1.2, z0 + 0.7, 1.94, 1.7, 0.1)
  for (let r = 0; r < 3; r++)
    for (let i = 0; i < 9; i++) {
      const [x, z] = [cx - 8.8 + i * 2.2, z0 + 5 + r * 3]
      b.box('darkSteel', x, y + 0.37, z, 2.1, 0.72, 0.8)
      b.box('white', x, y + 0.75, z, 2.16, 0.05, 0.95)
      for (const dx of [-0.5, 0.5]) b.box('black', x + dx, y + 1.04, z - 0.25, 0.8, 0.42, 0.03)
      chair(b, x, y, z + 0.95, 1)
    }
}

/** 하역장 안쪽 자재실 */
const storage: Draw = (b, y, [x0, z0, x1, z1]) => {
  for (let x = x0 + 2.5; x < x1 - 2; x += 4)
    for (let k = 0; k < 4; k++) {
      const z = z0 + 3 + k * 2
      b.box('wood', x, y + 0.08, z, 1.3, 0.14, 1.2)
      b.box('gray', x, y + 0.6 + (k % 2) * 0.1, z, 1.15, 0.9 + (k % 2) * 0.2, 1.05)
    }
  b.box('fuel', x0 + 4, y + 0.7, z1 - 5, 1.1, 1.2, 2)
  b.box('black', x0 + 4, y + 0.2, z1 - 3.5, 0.9, 0.1, 1.2)
}

/** 방 이름, 자리, 복도 쪽(문이 나는 쪽), 바닥, 가구 */
const ROOMS: [string, Rect, 'z0' | 'z1', 'carpet' | 'vinyl' | 'wood', Draw][] = [
  ['회의실', [-55.6, 20.4, -38, 38], 'z0', 'carpet', meetings(3)],
  ['로비', [-38, 20.4, -18, 38], 'z0', 'vinyl', lobby],
  ['라운지', [-18, 20.4, -1.5, 38], 'z0', 'wood', lounge],
  ['교육장', [1.5, 20.4, 18, 38], 'z0', 'carpet', training],
  ['직원 출입구', [18, 20.4, 38, 38], 'z0', 'vinyl', lobby],
  ['자재실', [38, 20.4, 55.6, 38], 'z0', 'vinyl', storage],
  ['운영팀 사무실', [-55.6, 2, -1.5, 17.4], 'z0', 'carpet', desks],
  ['기술지원팀 사무실', [1.5, 2, 55.6, 17.4], 'z0', 'carpet', desks],
  ['구내식당', [-55.6, -17.4, -22, -2], 'z1', 'wood', cafeteria],
  ['회의실', [-22, -17.4, -1.5, -2], 'z1', 'carpet', meetings(4)],
  ['통합관제실', [1.5, -17.4, 30, -2], 'z1', 'carpet', control],
  ['회의실', [30, -17.4, 55.6, -2], 'z1', 'carpet', meetings(5)],
  ['경영지원팀 사무실', [-55.6, -38, -1.5, -20.4], 'z1', 'carpet', desks],
  ['개발팀 사무실', [1.5, -38, 55.6, -20.4], 'z1', 'carpet', desks],
]
/** 이름표를 붙일 자리 */
export const OFFICE_LABELS = ROOMS.map(([name, r]): [string, V3] => [name, [(r[0] + r[2]) / 2, 1.2, (r[1] + r[3]) / 2]])

export function drawOffice(b: Batch, y: number) {
  b.span('vinyl', -55.65, y, -38.05, 55.65, y + 0.02, 38.05)
  for (const [, r, side, floor, draw] of ROOMS) {
    const [x0, z0, x1, z1] = r
    if (floor !== 'vinyl') b.span(floor, x0, y + 0.02, z0, x1, y + 0.035, z1)
    for (const x of [x0, x1]) if (Math.abs(x) < 55) wall(b, x - 0.06, z0, x + 0.06, z1, y)
    const [door, far] = side === 'z0' ? [z0, z1] : [z1, z0]
    if (Math.abs(far) < 37) wall(b, x0, far - 0.06, x1, far + 0.06, y)
    // 복도 쪽은 유리벽이고 가운데에 문을 튼다
    const c = (x0 + x1) / 2
    for (const [a, e] of [[x0, c - 1.3], [c + 1.3, x1]]) wall(b, a, door - 0.05, e, door + 0.05, y, 'clearGlass')
    draw(b, y, r)
  }
}
