/** 건물: 층별 외벽, 단면으로 자른 층의 내부, 지하 기계·전기실, 옥상 */
import { Matrix, Quaternion, Vector3 } from './babylon'
import { useMemo, useRef } from 'react'
import { Batch, Batched, once, type Built } from './batch'
import { useFrame, useNodes } from './engine'
import { box, cylinder, Geo, plane, torus } from './geo'
import { drawGenerators } from './generators'
import { materials, std } from './materials'
import { drawOffice } from './office'
import { createTextTexture, perScene } from './textures'
import { CUT, T, wall } from './walls'
import { AREA_L, AREA_Z, BUILDING, FLOOR_H, HALL_X, PLENUM_H, ROOF, ROOM_Z, ZONE, ZONES, levelY } from './world'

const { x0, x1, z0, z1 } = BUILDING
/** 계단실 탑 */
const CORE = { x0: x0 - 4.6, x1: x0, z0: -7, z1: 4 }
/** 구획 안쪽 끝. 외벽 겉면과 겹쳐 깜박이지 않게 조금 들인다. */
const [m0, m1, n0, n1] = [ZONE.x0 + 0.01, ZONE.x1 - 0.01, ZONE.z0 + 0.01, ZONE.z1 - 0.01]

/** 네 구획에 같은 것을 놓는다 */
function eachZone(b: Batch, draw: () => void) {
  for (const z of ZONES) {
    b.at(z.x, z.z)
    draw()
  }
  b.at(0)
}

/** 외벽이 온전한 층 */
function shell(level: number) {
  const b = new Batch()
  const y = levelY(level)
  const top = y + FLOOR_H - 0.4
  b.span('concrete', x0, y - 0.4, z0, x1, y, z1)
  // 슬래브 위치를 드러내는 띠
  for (const [ax, az, bx, bz] of [[x0, z0, x1, z0], [x0, z1, x1, z1], [x0, z0, x0, z1], [x1, z0, x1, z1]]) b.span('darkSteel', ax - 0.12, top, az - 0.12, bx + 0.12, top + 0.39, bz + 0.12)
  // 옆면과 뒷면: 금속 패널, 간격마다 들어간 어두운 띠와 루버
  b.span('facade', x0, y, z0, x0 + T, top, z1)
  b.span('facade', x1 - T, y, z0, x1, top, z1)
  b.span('facade', x0, y, z0, x1, top, z0 + T)
  for (let z = z0 + 3.2; z < z1 - 2; z += 6.4)
    for (const x of [x0, x1]) {
      if (x === x0 && z > CORE.z0 - 1 && z < CORE.z1 + 1) continue
      b.box('facadeDark', x, y + 2.5, z, 0.16, 4.2, level === 1 ? 4.4 : 1.6)
      b.box('glass', x, y + 2.5, z, 0.2, 3.4, level === 1 ? 3.6 : 0.7)
    }
  for (let x = x0 + 4; x < x1 - 2; x += 8.2) b.box(level === 1 ? 'glass' : 'louver', x, y + 2.5, z0, 4.6, 3, 0.2)
  // 정면: 유리 띠와 수직 핀. 1층 가운데는 출입구
  b.span('facade', x0, y, z1 - T, x1, y + 0.9, z1)
  b.span('facade', x0, y + 3.7, z1 - T, x1, top, z1)
  b.span('glass', x0 + 0.3, y + 0.9, z1 - 0.28, x1 - 0.3, y + 3.7, z1 - 0.1)
  for (const x of [x0 + 0.15, x1 - 0.15]) b.box('facade', x, y + 2.3, z1 - T / 2, 0.3, 2.8, T)
  for (let x = x0 + 1.5; x < x1 - 1; x += 1.5) b.box(level === 1 ? 'darkSteel' : 'white', x, y + 2.35, z1 + 0.1, 0.09, level === 1 ? 2.8 : 4.4, 0.32)
  if (level === 1) for (const x of [ZONE.x0, ZONE.x1]) {
    b.at(x)
    b.span('glass', -4.5, y, z1 - 0.1, 4.5, y + 3.9, z1 + 0.02)
    for (const x of [-4.5, -1.6, 0, 1.6, 4.5]) b.box('darkSteel', x, y + 1.95, z1 + 0.04, 0.1, 3.9, 0.12)
    b.span('darkSteel', -6.5, y + 3.9, z1, 6.5, y + 4.2, z1 + 4.2)
    for (const x of [-5.9, 5.9]) b.cyl('steel', [x, 0, z1 + 3.6], [x, y + 3.9, z1 + 3.6], 0.14)
    b.span('concrete', -6.5, 0, z1, 6.5, y - 0.02, z1 + 4.2)
    // 하역장 셔터는 오른쪽 자재실 앞에만 있다
    if (x > 0) for (const x of [13, 18]) {
      b.span('louver', x - 1.9, y, z1 - 0.1, x + 1.9, y + 3.6, z1 + 0.06)
      b.span('fuel', x - 2.1, 0, z1 + 0.1, x - 1.95, 1, z1 + 0.5)
      b.span('fuel', x + 1.95, 0, z1 + 0.1, x + 2.1, 1, z1 + 0.5)
    }
  }
  b.at(0)
  core(b, y, top + 0.4)
  return b.build()
}

function core(b: Batch, y: number, top: number) {
  b.span('facadeDark', CORE.x0, y - 0.4, CORE.z0, CORE.x1, top, CORE.z1)
  b.span('glass', CORE.x0 - 0.04, y + 0.2, -3.4, CORE.x0 + 0.3, top - 0.2, 0.4)
  for (const z of [-3.4, -1.5, 0.4]) b.box('steel', CORE.x0 - 0.06, (y + top) / 2, z, 0.1, top - y, 0.09)
}

/** 위를 걷어낸 층의 바닥과 허리 높이로 자른 외벽 */
function cutShell(b: Batch, level: number) {
  const y = levelY(level)
  b.span('concrete', x0, y - 0.4, z0, x1, y, z1)
  b.span('darkSteel', x0 - 0.12, y - 0.4, z0 - 0.12, x1 + 0.12, y - 0.02, z1 + 0.12)
  wall(b, x0, z0, x1, z0 + T, y, 'facade')
  wall(b, x0, z1 - T, x1, z1, y, 'facade')
  wall(b, x0, z0, x0 + T, z1, y, 'facade')
  wall(b, x1 - T, z0, x1, z1, y, 'facade')
  // 계단실: 벽과 계단, 승강기
  b.span('concrete', CORE.x0, y - 0.4, CORE.z0, CORE.x1, y, CORE.z1)
  wall(b, CORE.x0, CORE.z0, CORE.x1, CORE.z0 + 0.25, y, 'facadeDark')
  wall(b, CORE.x0, CORE.z1 - 0.25, CORE.x1, CORE.z1, y, 'facadeDark')
  wall(b, CORE.x0, CORE.z0, CORE.x0 + 0.25, CORE.z1, y, 'facadeDark')
  wall(b, CORE.x0, -1, CORE.x1, -0.8, y)
  for (let i = 0; i < 9; i++) b.span('gray', CORE.x0 + 0.4, y, -6.4 + i * 0.5, CORE.x0 + 2, y + 0.17 * (i + 1), -5.9 + i * 0.5)
  for (const z of [0.2, 2]) {
    b.span('steel', CORE.x0 + 0.5, y, z, CORE.x0 + 2.3, y + CUT, z + 1.6)
    b.span('darkSteel', CORE.x0 + 2.3, y, z + 0.2, CORE.x0 + 2.34, y + CUT - 0.05, z + 1.4)
  }
}

/** 전산홀이 있는 층 */
function hallFloor(level: number) {
  const b = new Batch()
  const y = levelY(level)
  cutShell(b, level)
  // 구획 사이의 방화벽. 복도가 지나는 곳은 튼다.
  const zr = 10.4
  for (const z of AREA_Z) {
    wall(b, -0.1, z + zr, 0.1, z + n1, y)
    b.at(0, z)
    areaRoom(b, y)
  }
  b.at(0)
  for (const x of [ZONE.x0, ZONE.x1]) {
    wall(b, x + m0, -0.1, x - 3, 0.1, y)
    wall(b, x + 3, -0.1, x + m1, 0.1, y)
  }
  eachZone(b, () => frontRooms(b, y, zr))
  return b.build()
}

/** 홀 4개가 이어진 구역의 둘레 벽과 바깥 복도 */
function areaRoom(b: Batch, y: number) {
  const [zStart, zEnd] = ROOM_Z
  // 구역 자리는 이중마루 아래 슬래브가 보이도록 비운다
  const [e0, e1] = [x0 + 0.01, x1 - 0.01]
  const [r0, r1] = [-AREA_L / 2, AREA_L / 2]
  const hy = y + PLENUM_H
  b.span('vinyl', e0, y, zEnd + 0.15, e1, y + 0.03, ZONE.z1)
  b.span('vinyl', e0, y, ZONE.z0, e1, y + 0.03, zStart - 0.15)
  for (const [a, c] of [[e0, r0 - 0.15], [r1 + 0.15, e1]]) b.span('vinyl', a, y, zStart - 0.15, c, y + 0.03, zEnd + 0.15)
  const sides = [[r0 - 0.15, zStart - 0.15, r1 + 0.15, zStart], [r0 - 0.15, zStart, r0, zEnd], [r1, zStart, r1 + 0.15, zEnd]]
  for (const [ax, az, bx, bz] of sides) wall(b, ax, az, bx, bz, hy - 0.35)
  for (const [ax, az, bx, bz] of [...sides, [r0 - 0.15, zEnd, r1 + 0.15, zEnd + 0.15]]) b.span('gray', ax, y, az, bx, hy - 0.35, bz)
  // 앞벽은 홀마다 출입문 자리를 비운다
  const doors = HALL_X.map((x) => x + 12)
  for (const [i, from] of [r0 - 0.15, ...doors.map((d) => d + 2.4)].entries()) wall(b, from, zEnd, doors[i] ?? r1 + 0.15, zEnd + 0.15, hy - 0.35)
  for (const hx of HALL_X) {
    // 출입문과 경사로
    b.span('clearGlass', hx + 12, hy, zEnd + 0.04, hx + 14.4, hy + 0.8, zEnd + 0.1)
    for (let i = 0; i < 4; i++) b.span('gray', hx + 12, y, zEnd + 0.15 + i * 0.35, hx + 14.4, y + PLENUM_H * (1 - i / 4), zEnd + 0.5 + i * 0.35)
  }
}

/** 앞쪽 방: 운영실, 승강장, 자재실 */
function frontRooms(b: Batch, y: number, zr: number) {
  wall(b, m0 + T, zr, -6, zr + 0.15, y)
  wall(b, 6, zr, m1 - T, zr + 0.15, y)
  wall(b, -6.15, zr, -6, n1 - T, y)
  wall(b, 6, zr, 6.15, n1 - T, y)
  for (let r = 0; r < 3; r++)
    for (let i = 0; i < 9; i++) {
      const [x, z] = [-24.4 + i * 1.9, 12.8 + r * 2.1]
      b.box('white', x, y + 0.74, z, 1.7, 0.04, 0.75)
      for (const e of [-0.8, 0.8]) b.box('darkSteel', x + e, y + 0.37, z, 0.05, 0.74, 0.6)
      for (const e of [-0.38, 0.38]) b.box('black', x + e, y + 1.02, z - 0.2, 0.7, 0.4, 0.03)
      b.box('cableDark', x, y + 0.48, z + 0.75, 0.48, 0.08, 0.46)
      b.box('cableDark', x, y + 0.78, z + 0.97, 0.46, 0.5, 0.06)
    }
  for (let i = 0; i < 14; i++) b.box('black', 8 + i * 0.62, y + 1.05, 17.6, 0.6, 2.1, 1.1)
  for (let i = 0; i < 5; i++) {
    b.box('copper', 18.6 + (i % 3) * 1.5, y + 0.08, 15 + Math.floor(i / 3) * 1.7, 1.2, 0.12, 1.2)
    b.box('gray', 18.6 + (i % 3) * 1.5, y + 0.5 + (i % 2) * 0.12, 15 + Math.floor(i / 3) * 1.7, 1.05, 0.74 + (i % 2) * 0.24, 1.05)
  }
  for (const x of [-3.4, 0, 3.4]) {
    b.box('gray', x, y + 0.45, 16, 1.9, 0.14, 0.75)
    b.box('darkSteel', x, y + 0.2, 16, 1.6, 0.38, 0.5)
  }
}

function chiller(b: Batch, x: number, y: number, z: number) {
  const L = 4.8
  b.box('concrete', x, y + 0.08, z, L + 0.8, 0.16, 2.5)
  for (const [dz, r, h, mat] of [[-0.52, 0.5, 0.85, 'supply'], [0.55, 0.46, 0.8, 'condenser']] as const) {
    b.cyl('gray', [x - L / 2, y + h, z + dz], [x + L / 2, y + h, z + dz], r, 28)
    for (const e of [-1, 1]) {
      b.cyl('steel', [x + e * (L / 2 - 0.1), y + h, z + dz], [x + e * (L / 2), y + h, z + dz], r * 1.13, 28)
      b.cyl('darkSteel', [x + e * (L / 2), y + h, z + dz], [x + e * (L / 2 + 0.16), y + h, z + dz], r * 0.96, 28)
      b.box('darkSteel', x + e * 1.5, y + 0.28, z + dz, 0.16, 0.3, 0.9)
    }
    // 배관 식별 띠
    b.cyl(mat, [x - 0.12, y + h, z + dz], [x + 0.12, y + h, z + dz], r * 1.01, 28)
  }
  b.cyl('white', [x - 1, y + 1.72, z], [x + 0.5, y + 1.72, z], 0.42, 24)
  b.cyl('gray', [x + 0.5, y + 1.72, z], [x + 1.2, y + 1.72, z], 0.3, 20, 0.2)
  b.pipe('gray', [[x + 1.2, y + 1.72, z], [x + 1.6, y + 1.72, z], [x + 1.6, y + 1.2, z - 0.4]], 0.16)
  b.pipe('gray', [[x - 0.6, y + 1.6, z + 0.2], [x - 0.6, y + 1.1, z + 0.5]], 0.14, false)
  b.box('white', x - 1.7, y + 1.5, z + 1, 0.9, 1.1, 0.32)
  b.box('black', x - 1.7, y + 1.7, z + 1.17, 0.5, 0.34, 0.02)
}

function pump(b: Batch, x: number, y: number, z: number, mat: 'supply' | 'condenser' | 'fire') {
  b.box('concrete', x, y + 0.1, z, 1.9, 0.2, 0.9)
  b.cyl(mat, [x - 0.75, y + 0.55, z], [x + 0.1, y + 0.55, z], 0.25, 20)
  for (let i = 0; i < 5; i++) b.cyl(mat, [x - 0.65 + i * 0.16, y + 0.55, z], [x - 0.61 + i * 0.16, y + 0.55, z], 0.285, 20)
  b.cyl('steel', [x + 0.1, y + 0.55, z], [x + 0.4, y + 0.55, z], 0.08)
  b.cyl(mat, [x + 0.4, y + 0.55, z], [x + 0.75, y + 0.55, z], 0.36, 22)
  b.pipe(mat, [[x + 0.58, y + 0.6, z], [x + 0.58, y + 1.8, z]], 0.13)
}

function officeFloor() {
  const b = new Batch()
  cutShell(b, 1)
  drawOffice(b, levelY(1))
  return b.build()
}

/** 지하층. 다른 층처럼 허리 높이에서 잘라 둘레의 흙까지 단면으로 보인다. */
function basement(level: number, draw: (b: Batch, y: number) => void) {
  const b = new Batch()
  const y = levelY(level)
  const { x0, x1, z0, z1 } = ZONE
  const [W, S] = [0.6, 9]
  b.span('soil', x0 - S, y - 3.5, z0 - S, x1 + S, y - 0.5, z1 + S)
  for (const [ax, az, bx, bz] of [[x0 - S, z0 - S, x1 + S, z0 - W], [x0 - S, z1 + W, x1 + S, z1 + S], [x0 - S, z0 - W, x0 - W, z1 + W], [x1 + W, z0 - W, x1 + S, z1 + W]]) b.span('soil', ax, y - 0.5, az, bx, y + CUT - 0.1, bz)
  b.span('concrete', x0 - W, y - 0.5, z0 - W, x1 + W, y, z1 + W)
  for (const [ax, az, bx, bz] of [[x0 - W, z0 - W, x1 + W, z0], [x0 - W, z1, x1 + W, z1 + W], [x0 - W, z0, x0, z1], [x1, z0, x1 + W, z1]]) wall(b, ax, az, bx, bz, y, 'concrete')
  draw(b, y)
  return b.build()
}

/** 지하 1층 기계·전기실 */
function drawPlant(b: Batch, y: number) {
  b.span('epoxy', m0, y, n0, 1.8, y + 0.02, n1)
  b.span('vinyl', 1.8, y, n0, m1, y + 0.02, n1)
  wall(b, 1.8, n0 + T, 2, 8, y)
  wall(b, m0 + T, 8, -5, 8.2, y)
  wall(b, 5, 8, m1 - T, 8.2, y)
  wall(b, -5.2, 8, -5, n1 - T, y)
  wall(b, 5, 8, 5.2, n1 - T, y)
  for (const x of [-5.9, 2.9, 24.8]) for (const z of [-12.2, -3, 6]) b.box('concrete', x, y + CUT / 2 + 0.3, z, 0.6, CUT + 0.6, 0.6)

  // 냉동기 8대와 공통 배관
  const hy = y + 2.9
  const zs = Array.from({ length: 8 }, (_, i) => -17 + i * 2.95)
  for (const z of zs) {
    chiller(b, -14.6, y, z)
    b.pipe('supply', [[-12.1, y + 0.75, z - 0.72], [-11, y + 0.75, z - 0.72], [-11, hy, z - 0.72], [-8.6, hy, z - 0.72]], 0.19)
    b.pipe('ret', [[-12.1, y + 1.02, z - 0.3], [-11.5, y + 1.02, z - 0.3], [-11.5, hy + 0.55, z - 0.3], [-7.7, hy + 0.55, z - 0.3]], 0.19)
    b.pipe('condenser', [[-17.1, y + 0.7, z + 0.4], [-18.3, y + 0.7, z + 0.4], [-18.3, hy, z + 0.4], [-20, hy, z + 0.4]], 0.2)
    b.pipe('condenser', [[-17.1, y + 0.95, z + 0.75], [-17.8, y + 0.95, z + 0.75], [-17.8, hy + 0.6, z + 0.75], [-21, hy + 0.6, z + 0.75]], 0.2)
  }
  b.pipe('supply', [[-8.6, hy, -18], [-8.6, hy, 5.6], [-0.4, hy, 5.6], [-0.4, hy + 1.6, 5.6]], 0.32)
  b.pipe('ret', [[-7.7, hy + 0.55, -18], [-7.7, hy + 0.55, 4.5], [-0.4, hy + 0.55, 4.5], [-0.4, hy + 1.6, 4.5]], 0.32)
  b.pipe('condenser', [[-20, hy, -18], [-20, hy, 6.4], [-20, hy + 1.6, 6.4]], 0.34)
  b.pipe('condenser', [[-21, hy + 0.6, -18], [-21, hy + 0.6, 5.2], [-21, hy + 1.6, 5.2]], 0.34)
  for (const z of [-17, -9, -1]) {
    for (const x of [-9.4, -6.9, -19.2, -21.8]) b.box('darkSteel', x, y + 1.35, z, 0.1, 2.7, 0.1)
    b.box('darkSteel', -8.15, y + 2.5, z, 2.6, 0.12, 0.12)
    b.box('darkSteel', -20.5, y + 2.5, z, 2.7, 0.12, 0.12)
  }
  for (let i = 0; i < 5; i++) {
    pump(b, -4.2, y, -16.4 + i * 2.2, 'supply')
    b.pipe('supply', [[-3.62, y + 1.8, -16.4 + i * 2.2], [-3.62, hy, -16.4 + i * 2.2], [-8.6, hy, -16.4 + i * 2.2]], 0.13, false)
  }
  for (let i = 0; i < 4; i++) pump(b, -4.2, y, -4.4 + i * 2.2, 'condenser')
  // 팽창탱크, 소화펌프실
  for (const z of [-17.4, -15.8]) {
    b.cyl('white', [-0.4, y + 0.3, z], [-0.4, y + 2.3, z], 0.55, 24)
    b.ball('white', [-0.4, y + 2.3, z], 0.55, 20)
  }
  for (let i = 0; i < 3; i++) {
    pump(b, -20 + i * 3.6, y, 12, 'fire')
    b.pipe('fire', [[-19.42 + i * 3.6, y + 1.8, 12], [-19.42 + i * 3.6, y + 2.4, 12]], 0.13, false)
  }
  b.pipe('fire', [[-22.5, y + 2.4, 12], [-7, y + 2.4, 12], [-7, y + 2.4, 9], [-7, y + 3.6, 9]], 0.18)
  for (let i = 0; i < 9; i++) {
    const x = -22.6 + i * 0.6
    b.cyl('fire', [x, y, 17.4], [x, y + 1.5, 17.4], 0.2, 16)
    b.ball('fire', [x, y + 1.5, 17.4], 0.2, 12)
    b.cyl('steel', [x, y + 1.65, 17.4], [x, y + 1.82, 17.4], 0.05, 8)
  }
  // 전기실: 수배전반, UPS, 축전지
  const cabinets = (z: number, n: number, mat: 'gray' | 'white' | 'darkSteel', w: number, d: number, h: number) => {
    for (let i = 0; i < n; i++) {
      const x = 4.4 + (i + 0.5) * w
      b.box('black', x, y + 0.06, z, w - 0.02, 0.12, d - 0.05)
      b.box(mat, x, y + h / 2 + 0.1, z, w - 0.025, h - 0.1, d)
      b.box('black', x, y + h * 0.78, z + d / 2, w * 0.4, 0.26, 0.02)
      b.box('louver', x, y + h * 0.25, z + d / 2, w * 0.7, 0.4, 0.02)
      b.box(i % 5 === 4 ? 'fuel' : 'condenser', x + w * 0.32, y + h * 0.78, z + d / 2, 0.05, 0.05, 0.04)
    }
  }
  cabinets(-16.8, 20, 'gray', 0.9, 1.5, 2.3)
  cabinets(-12.6, 20, 'gray', 0.9, 1.2, 2.2)
  cabinets(-8.4, 15, 'white', 1.2, 0.95, 2)
  cabinets(-5, 15, 'white', 1.2, 0.95, 2)
  cabinets(-0.8, 22, 'darkSteel', 0.8, 1.1, 2.1)
  cabinets(2.8, 22, 'darkSteel', 0.8, 1.1, 2.1)
  for (const z of [-14.7, -6.7, 1]) {
    for (const d of [-0.28, 0.28]) b.box('steel', 13.2, y + 2.9, z + d, 18, 0.1, 0.02)
    for (let i = 0; i < 36; i++) b.box('steel', 4.5 + i * 0.5, y + 2.86, z, 0.03, 0.02, 0.56)
    for (const [k, c] of (['cableDark', 'copper', 'cableDark', 'cableDark', 'copper'] as const).entries()) b.box(c, 13.2, y + 2.91, z - 0.2 + k * 0.1, 18, 0.06, 0.07)
  }
  // 몰드 변압기
  for (let i = 0; i < 5; i++) {
    const x = 8 + i * 3.2
    b.box('darkSteel', x, y + 0.15, 12.4, 2.3, 0.2, 1.1)
    b.box('darkSteel', x, y + 1.95, 12.4, 2.2, 0.28, 0.4)
    for (const e of [-0.72, 0, 0.72]) b.cyl('copper', [x + e, y + 0.35, 12.4], [x + e, y + 1.75, 12.4], 0.33, 22)
  }
  // 계단과 화물 승강기
  for (let i = 0; i < 9; i++) b.span('gray', -4.2, y, 10 + i * 0.5, -1.8, y + 0.17 * (i + 1), 10.5 + i * 0.5)
  b.span('steel', 0.6, y, 12, 4.2, y + CUT, 16)
  b.span('darkSteel', 1.2, y, 11.95, 3.6, y + CUT - 0.05, 12)
}

// ── 옥상 ─────────────────────────────────────────────────────
/** 구획마다 냉각탑 8대 */
const ZONE_TOWERS = Array.from({ length: 8 }, (_, i) => ({ x: -17.4 + (i % 4) * 6.4, z: -11.5 + Math.floor(i / 4) * 8.6 }))
const TOWERS = ZONES.flatMap((zone) => ZONE_TOWERS.map((t) => ({ x: t.x + zone.x, z: t.z + zone.z })))
const TOWER_H = 3.5

function roof() {
  const b = new Batch()
  const y = levelY(ROOF)
  b.span('concrete', x0, y - 0.4, z0, x1, y, z1)
  for (const [ax, az, bx, bz] of [[x0, z0, x1, z0 + T], [x0, z1 - T, x1, z1], [x0, z0, x0 + T, z1], [x1 - T, z0, x1, z1]]) {
    b.span('facade', ax, y - 0.4, az, bx, y + 1.1, bz)
    b.span('steel', ax - 0.05, y + 1.1, az - 0.05, bx + 0.05, y + 1.18, bz + 0.05)
  }
  b.span('facadeDark', CORE.x0, y - 0.4, CORE.z0, CORE.x1, y + 3.2, CORE.z1)
  b.span('darkSteel', CORE.x0 - 0.15, y + 3.2, CORE.z0 - 0.15, CORE.x1 + 0.15, y + 3.4, CORE.z1 + 0.15)
  eachZone(b, () => roofZone(b, y))
  return b.build()
}

function roofZone(b: Batch, y: number) {
  for (const t of ZONE_TOWERS) {
    const [w, h] = [4.6, TOWER_H]
    for (const ex of [-2, 2]) for (const ez of [-2, 2]) b.box('darkSteel', t.x + ex, y + 0.3, t.z + ez, 0.2, 0.6, 0.2)
    b.box('white', t.x, y + 0.6 + h * 0.14, t.z, w, h * 0.28, w)
    b.box('louver', t.x, y + 0.6 + h * 0.52, t.z, w - 0.12, h * 0.5, w - 0.12)
    b.box('white', t.x, y + 0.6 + h * 0.86, t.z, w, h * 0.2, w)
    for (const ex of [-1, 1]) for (const ez of [-1, 1]) b.box('white', t.x + ex * (w / 2 - 0.08), y + 0.6 + h / 2, t.z + ez * (w / 2 - 0.08), 0.16, h, 0.16)
    b.add('steel', cylinder(1.72, 1.85, 0.75, 32, true).translate(t.x, y + 0.6 + h * 0.96 + 0.37, t.z))
    b.add('steel', torus(1.72, 0.05, 32).translate(t.x, y + 0.6 + h * 0.96 + 0.74, t.z))
    b.cyl('black', [t.x, y + 0.6 + h * 0.96, t.z], [t.x, y + 0.6 + h * 0.96 + 0.03, t.z], 1.68, 32)
    for (const [mat, dz, dy] of [['condenser', 2.9, 0.9], ['condenser', 3.5, 1.5]] as const) b.pipe(mat, [[t.x + (dy > 1 ? 0.9 : -0.9), y + dy, t.z + 2.2], [t.x + (dy > 1 ? 0.9 : -0.9), y + dy, t.z + dz]], 0.17)
  }
  for (const z of [-11.5, -2.9])
    for (const [dz, dy] of [[2.9, 0.9], [3.5, 1.5]]) b.pipe('condenser', [[-19.5, y + dy, z + dz], [5.5, y + dy, z + dz], [5.5, y + dy, 5 + dz], [5.5, y, 5 + dz]], 0.24)
  // 외기 공조기
  for (let i = 0; i < 3; i++) {
    const z = -12 + i * 7.4
    b.box('concrete', 15.6, y + 0.12, z, 11, 0.24, 3.4)
    b.box('white', 15.6, y + 1.5, z, 10, 2.5, 2.8)
    for (let k = 0; k < 6; k++) b.box('gray', 10.6 + k * 2, y + 1.5, z, 0.05, 2.52, 2.84)
    b.box('louver', 20.65, y + 1.6, z, 0.12, 1.9, 2.3)
    for (const x of [12, 14.2]) b.box('darkSteel', x, y + 1.5, z + 1.42, 0.06, 0.5, 0.06)
    b.box('steel', 9.9, y + 1.9, z, 1.4, 1.2, 1.4)
    b.span('steel', 8.6, y, z - 0.7, 9.4, y + 2.5, z + 0.7)
  }
  // 태양광 패널
  for (let r = 0; r < 3; r++)
    for (let i = 0; i < 16; i++) {
      const g = box(1.9, 0.05, 1.5).rotateX(0.42).translate(-18 + i * 2.1, y + 0.75, 9.4 + r * 2.6)
      b.add('glass', g)
      b.box('steel', -18 + i * 2.1, y + 0.45, 8.9 + r * 2.6, 0.06, 0.9, 0.06)
    }
}

const towerFan = once(() => {
  const blades = Array.from({ length: 6 }, (_, i) => box(1.4, 0.03, 0.42).rotateX(0.4).translate(0.88, 0, 0).rotateY((i * Math.PI) / 3))
  return Geo.merge([...blades, cylinder(0.28, 0.32, 0.25, 16)])
})

function TowerFans() {
  const a = useRef(0)
  const still = useMemo(() => matchMedia('(prefers-reduced-motion: reduce)').matches, [])
  const made = useNodes((scene) => {
    const m = towerFan().mesh('tower-fan', scene)
    m.material = materials(scene).white
    m.isPickable = false
    m.alwaysSelectAsActiveMesh = true
    const buf = new Float32Array(TOWERS.length * 16)
    m.thinInstanceSetBuffer('matrix', buf, 16, false)
    return { m, buf, nodes: [m] }
  }, [])
  const q = useMemo(() => new Quaternion(), [])
  useFrame((dt) => {
    if (!made) return
    if (!still) a.current += dt * 5
    TOWERS.forEach((t, i) => {
      Quaternion.RotationYawPitchRollToRef(a.current + i, 0, 0, q)
      Matrix.Compose(Vector3.OneReadOnly as Vector3, q, new Vector3(t.x, levelY(ROOF) + 0.6 + TOWER_H * 0.96 + 0.42, t.z)).copyToArray(made.buf, i * 16)
    })
    made.m.thinInstanceBufferUpdated('matrix')
  })
  return null
}

const signMaterial = perScene((scene) => {
  const m = std(scene, 'sign', '#223640', 0.5, 0, { map: createTextTexture(scene, 'DATA CENTER', '#eef2f4', null) })
  m.useAlphaFromAlbedoTexture = true
  m.transparencyMode = 1 // 알파 테스트
  return m
})
function Sign() {
  useNodes((scene) => {
    const m = plane(9, 2.25).mesh('sign', scene)
    m.material = signMaterial(scene)
    m.position.set(x0 + 7.6, levelY(ROOF) - 1.02, z1 + 0.04)
    m.isPickable = false
    return m
  }, [])
  return null
}

const shells = [1, 2, 3].map((l) => once(() => shell(l)))
const floors: Record<number, () => Built> = {
  [-1]: once(() => basement(-1, drawGenerators)),
  0: once(() => basement(0, drawPlant)),
  1: once(officeFloor),
  2: once(() => hallFloor(2)),
  3: once(() => hallFloor(3)),
}
const roofParts = once(roof)

/** open: 위를 걷어내고 내부를 보여줄 층. ROOF면 온전한 외관이다. */
export function Building({ open }: { open: number }) {
  return (
    <>
      {shells.map((s, i) => i + 1 < open && <Batched key={i} built={s()} />)}
      {open < ROOF ? (
        <Batched key={`floor${open}`} built={floors[open]()} />
      ) : (
        <>
          <Batched key="roof" built={roofParts()} />
          <TowerFans />
          <Sign />
        </>
      )}
    </>
  )
}
