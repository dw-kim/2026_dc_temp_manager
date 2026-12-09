/** 154kV 변전소: 송전 철탑에서 인입 철구, 차단기, 모선을 거쳐 주변압기로 들어간다 */
import { Vector3 } from './babylon'
import type { Batch } from './batch'
import type { V3 } from './world'

const BAYS = [-13, 0, 13]
const PHASES = [-3, 0, 3]
const BUS_Z = [-15.5, -12, -8.5]

/** 위로 갈수록 좁아지는 격자 철탑 */
function lattice(b: Batch, x: number, z: number, h: number, w0: number, w1: number, r = 0.07) {
  const at = (k: number, sx: number, sz: number): V3 => {
    const w = (w0 + (w1 - w0) * k) / 2
    return [x + sx * w, h * k, z + sz * w]
  }
  const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]]
  for (const [sx, sz] of corners) b.cyl('steel', at(0, sx, sz), at(1, sx, sz), r * 1.4, 6)
  const n = Math.max(3, Math.round(h / ((w0 + w1) * 0.7)))
  for (let i = 0; i < n; i++)
    for (let c = 0; c < 4; c++) {
      const [p, q] = [corners[c], corners[(c + 1) % 4]]
      const [lo, hi] = [i / n, (i + 1) / n]
      b.cyl('steel', at(lo, p[0], p[1]), at(hi, q[0], q[1]), r, 5)
      b.cyl('steel', at(lo, q[0], q[1]), at(hi, p[0], p[1]), r, 5)
      b.cyl('steel', at(hi, p[0], p[1]), at(hi, q[0], q[1]), r, 5)
    }
}

function insulator(b: Batch, a: V3, c: V3, r = 0.2) {
  const [p, q] = [new Vector3(...a), new Vector3(...c)]
  const n = Math.max(4, Math.round(Vector3.Distance(p, q) / 0.24))
  const at = (k: number): V3 => {
    const v = Vector3.Lerp(p, q, k)
    return [v.x, v.y, v.z]
  }
  b.cyl('copper', a, c, r * 0.5, 8)
  for (let i = 0; i < n; i++) b.cyl('copper', at((i + 0.25) / n), at((i + 0.6) / n), r, 12)
}

/** 애자가 달린 지지대. 꼭대기 높이는 base + h */
function post(b: Batch, x: number, z: number, base: number, h: number) {
  b.box('concrete', x, 0.15, z, 0.8, 0.3, 0.8)
  b.cyl('steel', [x, 0.3, z], [x, base, z], 0.11, 8)
  insulator(b, [x, base, z], [x, base + h, z])
}

/** 처진 전선 */
function wire(b: Batch, a: V3, c: V3, sag = 0.5) {
  const n = sag ? 8 : 1
  const at = (k: number): V3 => [a[0] + (c[0] - a[0]) * k, a[1] + (c[1] - a[1]) * k - sag * 4 * k * (1 - k), a[2] + (c[2] - a[2]) * k]
  for (let i = 0; i < n; i++) b.cyl('darkSteel', at(i / n), at((i + 1) / n), 0.045, 5)
}

function transformer(b: Batch, x: number, z: number) {
  b.span('concrete', x - 5, 0, z - 4, x + 5, 0.4, z + 4)
  b.box('gray', x, 2.6, z, 6, 3.8, 3.2)
  b.box('darkSteel', x, 4.55, z, 6.3, 0.14, 3.5)
  for (const s of [-1, 1]) {
    for (let k = 0; k < 14; k++) b.box('gray', x - 2.6 + k * 0.4, 2.4, z + s * 2.35, 0.08, 3, 1.2)
    for (const y of [1.1, 3.7]) b.cyl('gray', [x - 2.7, y, z + s * 2.2], [x + 2.7, y, z + s * 2.2], 0.12, 10)
  }
  b.cyl('gray', [x - 2.4, 6, z + 1.2], [x + 2.4, 6, z + 1.2], 0.55, 22)
  for (const e of [-1.8, 1.8]) b.box('darkSteel', x + e, 5, z + 1.2, 0.14, 0.9, 0.14)
  for (const p of [-1.9, 0, 1.9]) insulator(b, [x + p, 4.6, z - 0.7], [x + p * 1.25, 7, z - 1.2], 0.26)
}

export function drawSubstation(b: Batch) {
  // 송전 철탑과 부지 밖으로 이어지는 선로
  const tz = -55
  lattice(b, 0, tz, 30, 5.6, 1.3, 0.09)
  for (const [i, [y, w]] of [[19, 6.4], [23, 5.4], [27, 4.4]].entries())
    for (const s of [-1, 1]) {
      for (const dz of [-0.6, 0.6]) b.cyl('steel', [0, y + 0.9, tz + dz], [s * w, y, tz], 0.09, 5)
      b.cyl('steel', [0, y, tz], [s * w, y, tz], 0.1, 5)
      insulator(b, [s * w, y, tz], [s * w, y - 1.7, tz], 0.18)
      wire(b, [s * w, y - 1.7, tz], [s * w, y - 1.4, -65], 0)
      wire(b, [s * w, y - 1.7, tz], [s * (13 + PHASES[2 - i]), 12.7, -38], 1)
    }
  // 인입 철구와 모선 철구
  for (const [z, h] of [[-38, 13.4], [-12, 10]]) {
    for (const x of [-19.5, -6.5, 6.5, 19.5]) lattice(b, x, z, h, 1.3, 0.8, 0.05)
    for (const [dy, dz] of [[0, -0.4], [0, 0.4], [-0.7, -0.4], [-0.7, 0.4]]) b.cyl('steel', [-19.5, h + dy, z + dz], [19.5, h + dy, z + dz], 0.07, 6)
    for (let i = 0; i < 39; i++) for (const dz of [-0.4, 0.4]) b.cyl('steel', [-19.5 + i, h - (i % 2) * 0.7, z + dz], [-18.5 + i, h - ((i + 1) % 2) * 0.7, z + dz], 0.04, 5)
  }
  // 세 회선이 나눠 쓰는 모선. 가운데 변압기도 이 모선에서 받는다.
  for (const z of BUS_Z) {
    b.cyl('steel', [-19, 7.6, z], [19, 7.6, z], 0.11, 12)
    for (const x of [-18, -6.5, 6.5, 18]) post(b, x, z, 5.8, 1.7)
  }
  for (const x of BAYS) {
    PHASES.forEach((p, i) => {
      const px = x + p
      if (x) {
        insulator(b, [px, 12.7, -38], [px, 12.1, -36.6], 0.18)
        // 단로기
        for (const z of [-33.6, -31.4]) post(b, px, z, 2.6, 1.7)
        b.cyl('steel', [px, 4.4, -33.6], [px, 4.4, -31.4], 0.07, 8)
        // 가스차단기
        b.box('concrete', px, 0.2, -26, 1.2, 0.4, 2.6)
        b.box('darkSteel', px, 1.1, -26, 0.5, 1.4, 1.6)
        b.cyl('white', [px, 2.2, -27.2], [px, 2.2, -24.8], 0.42, 20)
        for (const s of [-1, 1]) insulator(b, [px, 2.5, -26 + s * 0.8], [px, 4.9, -26 + s * 1.6])
        // 변류기
        post(b, px, -20.5, 2.4, 2)
        b.cyl('gray', [px, 4.4, -20.5], [px, 5, -20.5], 0.36, 16)
        wire(b, [px, 12.1, -36.6], [px, 4.4, -33.6], 0)
        wire(b, [px, 4.4, -31.4], [px, 4.9, -27.6], 0.2)
        wire(b, [px, 4.9, -24.4], [px, 5, -20.5], 0.2)
        wire(b, [px, 5, -20.5], [px, 7.6, BUS_Z[i]], 0.2)
      }
      // 모선에서 주변압기로
      post(b, px, -3.4, 2.6, 2)
      wire(b, [px, 7.6, BUS_Z[i]], [px, 4.6, -3.4], 0.2)
      wire(b, [px, 4.6, -3.4], [x + [-1.9, 0, 1.9][i] * 1.25, 7, 4.8], 0.3)
    })
    transformer(b, x, 6)
    // 22.9kV로 낮춰 배전반 건물로
    b.box('steel', x, 2.6, 13.4, 1.6, 0.7, 9)
    for (const z of [11, 15.5]) for (const e of [-0.6, 0.6]) b.box('darkSteel', x + e, 1.1, z, 0.1, 2.3, 0.1)
  }
  // 변압기 사이 방화벽
  for (const x of [-19.5, -6.5, 6.5, 19.5]) b.box('concrete', x, 3.4, 6, 0.35, 6.8, 9.4)
  // 배전반·제어 건물
  b.span('concrete', -19, 0, 17.6, 19, 0.3, 30.4)
  b.span('facade', -18, 0.3, 18, 18, 5.4, 30)
  b.span('darkSteel', -18.4, 5.4, 17.6, 18.4, 5.8, 30.4)
  for (let x = -15; x <= 15; x += 6) b.box('louver', x, 3.9, 30.03, 3, 1.2, 0.1)
  for (const x of [-12, 0, 12]) b.box('darkSteel', x, 1.6, 30.04, 2.2, 2.6, 0.1)
  for (let x = -14; x <= 14; x += 7) {
    b.box('white', x, 6.4, 22, 2.2, 1.2, 1.4)
    b.cyl('black', [x, 7, 22], [x, 7.04, 22], 0.5, 20)
  }
  // 출입 통제 울타리와 경고판
  for (const [ax, az, bx, bz] of [[-22, -42, 22, -42], [-22, 33, -3, 33], [3, 33, 22, 33], [-22, -42, -22, 33], [22, -42, 22, 33]]) {
    const n = Math.round(Math.hypot(bx - ax, bz - az) / 2.6)
    for (let i = 0; i <= n; i++) b.box('steel', ax + ((bx - ax) * i) / n, 1.2, az + ((bz - az) * i) / n, 0.07, 2.4, 0.07)
    for (const y of [0.2, 0.6, 1, 1.4, 1.8, 2.2]) b.span('steel', ax - 0.012, y, az - 0.012, bx + 0.012, y + 0.03, bz + 0.012)
    for (let i = 1; i < n; i += 6) b.box('fuel', ax + ((bx - ax) * i) / n, 1.5, az + ((bz - az) * i) / n, ax === bx ? 0.1 : 0.7, 0.5, ax === bx ? 0.7 : 0.1)
  }
}
