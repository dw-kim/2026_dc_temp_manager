/**
 * 횡단 통로의 분전반. 누르면 양문이 열리고 안의 주차단기·부스바·분기 차단기가 보인다.
 * 흰 분기 차단기 24개는 그 열의 랙 24대에 한 개씩 물리고, 전원선이 차단기에서 이중마루 밑을 지나 랙까지 이어진다.
 * 차단기를 누르면 켜고 끌 수 있고, 끈 회로의 전원선은 빨갛게 바뀌며 전력 흐름이 멈춘다.
 */
import { useFrame, type ThreeEvent } from '@react-three/fiber'
import { useMemo, useRef } from 'react'
import * as THREE from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { create } from 'zustand'
import { BLOCK, BLOCK_X0, DX, DZ, PANELS, PANEL_SIZE, RACKS_PER_ROW, rackX } from '../model/layout'
import { useApp } from '../store'
import { usePace } from './Airflow'
import { Batch, Batched, once } from './batch'
import { isCut, panelHidden } from './cutaway'
import { materials, type MatName } from './materials'
import { PLENUM_H, toLocal, toWorld, type Pose, type V3 } from './world'

const { w: W, d: D, h: H } = PANEL_SIZE
/** 함체 판 두께 */
const T = 0.018
/** 문이 열리는 각도. 옆에서 비스듬히 볼 때 문짝이 속을 가리지 않도록 활짝 연다. */
const OPEN = 2.5
/** 분기 차단기 배치: 한쪽에 두 줄 × 6단 */
const ROWS_PER_COL = BLOCK / 2
const BREAKER_TOP = 1.1
const BREAKER_PITCH = 0.145
/** 흰 차단기 두 줄의 폭 방향 위치(안쪽, 바깥쪽) */
const WHITE_Z = [0.165, 0.22]
/** R·S·T·N 전선 색 */
const PHASE: MatName[] = ['fire', 'fiber', 'cableBlue', 'black']

const mid = (z: number) => (z + 1) * DZ
/** 안쪽 판 앞면과 주 전선이 지나는 깊이(분전반 중심 기준 x) */
const PLATE = -D / 2 + T + 0.01
const FEED_X = PLATE + 0.06
/** 함체 바닥판 윗면 */
const FLOOR_Y = 0.1 + T + 0.004
/** 분전반 중심 홀 좌표. 한 칸(0.6m) 폭에 꼭 맞게 서고, 깊이는 열의 가운데다. */
export const panelAt = (i: number) => [(PANELS[i].x + 0.5) * DX, mid(PANELS[i].row.z)] as const
/**
 * 분전반 안쪽 좌표(앞이 +x)를 홀 좌표로 돌리는 각도. 문은 그 열 랙의 앞면과 같은 쪽(냉복도)을 향하고,
 * 전원선 트레이도 그 앞(냉복도) 이중마루 밑에 깐다.
 */
const panelTurn = (i: number) => (-PANELS[i].row.facing * Math.PI) / 2
/** 분전반 안쪽 좌표 → 홀 좌표 */
function toHall(i: number, [lx, y, lz]: V3): V3 {
  const [x, z] = panelAt(i)
  const a = panelTurn(i)
  return [x + lx * Math.cos(a) + lz * Math.sin(a), y, z - lx * Math.sin(a) + lz * Math.cos(a)]
}
/** 홀 좌표 → 분전반 안쪽 좌표 */
function toPanel(i: number, [hx, y, hz]: V3): V3 {
  const [x, z] = panelAt(i)
  const a = panelTurn(i)
  const [dx, dz] = [hx - x, hz - z]
  return [dx * Math.cos(a) - dz * Math.sin(a), y, dx * Math.sin(a) + dz * Math.cos(a)]
}

/** 분기 차단기 상태. 끈 회로만 `홀:분전반:회로` 키로 담는다. */
/** 열 전원을 끄고 켤 때 차단기 하나를 내리거나 올리는 간격(ms). 켤 때 돌입 전류가 한꺼번에 몰리지 않게 하나씩 넣는다. */
const LINE_STEP_MS = 150
/** 순서대로 끄고 켜는 중인 열(`홀:분전반`)의 다음 단계 타이머 */
const lineTimers = new Map<string, ReturnType<typeof setTimeout>>()

export const useBreakers = create<{
  off: Record<string, true>
  /** 순서대로 끄거나(off) 켜는(on) 중인 열. 키는 `홀:분전반` */
  busy: Record<string, 'off' | 'on'>
  toggle(hall: number, panel: number, k: number): void
  /**
   * 분전반 한 대(랙 한 열)의 분기 차단기를 1번 회로부터 하나씩 차례로 끄거나 켠다.
   * 진행 중에 다시 부르면 그 자리에서 새 방향으로 이어 간다.
   */
  setLine(hall: number, panel: number, off: boolean): void
}>((set, get) => ({
  off: {},
  busy: {},
  setLine: (hall, panel, cut) => {
    const line = `${hall}:${panel}`
    clearTimeout(lineTimers.get(line))
    const finish = () => {
      lineTimers.delete(line)
      set(({ busy }) => {
        const next = { ...busy }
        delete next[line]
        return { busy: next }
      })
    }
    const step = (from: number) => {
      // 이미 원하는 상태인 회로는 건너뛴다
      let k = from
      while (k < RACKS_PER_ROW && !!get().off[`${line}:${k}`] === cut) k++
      if (k >= RACKS_PER_ROW) return finish()
      const key = `${line}:${k}`
      set(({ off }) => {
        const next = { ...off }
        if (cut) next[key] = true
        else delete next[key]
        return { off: next }
      })
      lineTimers.set(line, setTimeout(() => step(k + 1), LINE_STEP_MS))
    }
    set(({ busy }) => ({ busy: { ...busy, [line]: cut ? 'off' : 'on' } }))
    step(0)
  },
  toggle: (hall, panel, k) =>
    set(({ off }) => {
      const key = `${hall}:${panel}:${k}`
      const next = { ...off }
      if (next[key]) delete next[key]
      else next[key] = true
      return { off: next }
    }),
}))
export const breakerOff = (off: Record<string, true>, hall: number, panel: number, k: number) => !!off[`${hall}:${panel}:${k}`]
/** 랙(홀 안 번호)의 분기 차단기가 내려가 전원이 끊겼는지. 분전반은 열마다 하나다. */
export const rackDead = (off: Record<string, true>, hall: number, rack: number) =>
  breakerOff(off, hall, Math.floor(rack / RACKS_PER_ROW), rack % RACKS_PER_ROW)

/** 문을 연 분전반을 냉복도에서 정면으로 본다. 활짝 연 문짝은 양옆으로 젖혀져 속을 가리지 않는다. */
export function panelPose(hall: number, i: number): Pose {
  const [x, z] = panelAt(i)
  const f = PANELS[i].row.facing
  return { p: toWorld(hall, [x, 1.08, z + f * (D / 2 + 1.1)]), t: toWorld(hall, [x, 1.0, z]), fov: 72 }
}

/** 분전반 함체(안쪽 좌표). 앞면은 문짝이 따로 그린다. */
const panelShell = once(() => {
  const b = new Batch()
  b.box('black', 0, 0.05, 0, D - 0.02, 0.1, W - 0.02)
  b.box('white', -D / 2 + T / 2, H / 2 + 0.05, 0, T, H - 0.1, W)
  for (const e of [-1, 1]) b.box('white', 0, H / 2 + 0.05, e * (W / 2 - T / 2), D, H - 0.1, T)
  b.box('white', 0, H - T / 2, 0, D, T, W)
  b.box('white', 0, 0.1 + T / 2, 0, D, T, W)
  // 버스덕트에서 내려오는 인입 배관. 속의 주 전선(R·S·T·N)이 함체 윗면을 뚫고 들어가는 자리에 선다.
  b.cyl('darkSteel', [FEED_X, H, 0], [FEED_X, 2.66, 0], 0.05, 14)
  return b.build()
})

/** 문짝 한 장(경첩 기준 좌표). 바깥 면에 손잡이와 명판, 감전 주의 표시를 단다. */
const leaf = once(() => {
  const b = new Batch()
  const lw = W / 2 - 0.004
  b.box('white', 0, 0, lw / 2, T, H - 0.12, lw)
  b.box('steel', T / 2 + 0.012, 0, lw - 0.04, 0.02, 0.18, 0.022)
  b.box('darkSteel', T / 2 + 0.002, H / 2 - 0.2, lw / 2, 0.004, 0.07, lw * 0.7)
  b.box('fiber', T / 2 + 0.002, 0.45, lw / 2, 0.004, 0.09, 0.09)
  return b.build()
})

/** 함체 속. 원점은 분전반 중심 바닥, 앞이 +x. 흰 차단기의 손잡이와 랙 전원선은 따로 그린다. */
export const panelInterior = once(() => {
  const b = new Batch()
  const back = PLATE - 0.006
  const plate = PLATE
  const zi = W / 2 - T
  b.box('white', back, H / 2, 0, 0.008, H - 0.16, 2 * zi - 0.01)

  // 위쪽: 인입 단자대 두 묶음과 위로 나가는 전선
  for (const s of [-1, 1]) {
    for (let k = 0; k < 9; k++) {
      const z = s * (0.1 + k * 0.017)
      b.box('gray', plate + 0.02, H - 0.17, z, 0.04, 0.05, 0.014)
      b.box('steel', plate + 0.041, H - 0.155, z, 0.004, 0.012, 0.008)
      b.cyl(PHASE[k % 4], [plate + 0.03, H - 0.145, z], [plate + 0.03, H - 0.1, z], 0.0035, 6)
    }
    b.cyl('fiber', [plate + 0.035, H - 0.11, s * 0.1], [plate + 0.035, H - 0.11, s * 0.25], 0.006, 6)
  }

  // 주차단기(4극)와 위에서 내려오는 주 전선
  const mainY = 1.5
  b.box('gray', plate + 0.045, mainY, 0, 0.09, 0.2, 0.15)
  b.box('darkSteel', plate + 0.091, mainY, 0, 0.004, 0.08, 0.13)
  b.box('black', plate + 0.1, mainY + 0.01, 0, 0.02, 0.05, 0.035)
  PHASE.forEach((m, k) => {
    const z = -0.054 + k * 0.036
    b.pipe(m, [[FEED_X, H + 0.02, z * 0.5], [FEED_X, H - 0.2, z * 0.5], [FEED_X, mainY + 0.1, z]], 0.011, false)
    // 주차단기 아래에서 부스바로
    b.box('copper', plate + 0.06, mainY - 0.14, z, 0.012, 0.08, 0.02)
  })
  // 양옆 제어 회로: 단자 열과 감긴 전선, 보조 차단기
  for (const s of [-1, 1]) {
    for (let k = 0; k < 11; k++) b.box(k % 3 === 2 ? 'fiber' : 'gray', plate + 0.02, 1.33 + k * 0.03, s * 0.2, 0.04, 0.024, 0.05)
    b.box('steel', plate + 0.01, 1.48, s * 0.2, 0.008, 0.36, 0.035)
  }
  b.box('gray', plate + 0.03, 1.36, 0.12, 0.06, 0.07, 0.05)
  for (let k = 0; k < 7; k++) b.cyl('cableBlue', [plate + 0.05, 1.42 + Math.sin(k) * 0.015, -0.13 + Math.cos(k) * 0.05], [plate + 0.05, 1.42 + Math.sin(k + 1) * 0.015, -0.13 + Math.cos(k + 1) * 0.05], 0.004, 5)
  // 위아래를 나누는 레일
  b.box('steel', plate + 0.02, 1.25, 0, 0.012, 0.03, 2 * zi - 0.03)

  // 부스바: 가운데 세로 동판 세 줄(R·S·T)과 색 띠
  for (let k = 0; k < 3; k++) {
    const z = -0.03 + k * 0.03
    b.box('copper', plate + 0.06, 0.68, z, 0.012, 1.05, 0.02)
    for (let j = 0; j < 7; j++) b.box(PHASE[k], plate + 0.067, 0.25 + j * 0.15, z, 0.004, 0.05, 0.022)
  }
  for (const y of [0.3, 0.7, 1.1]) b.box('black', plate + 0.03, y, 0, 0.02, 0.03, 0.12)

  // 분기 차단기: 바깥 두 줄은 흰색(랙 공급), 안쪽 한 줄은 회색(예비·서지). 모두 위에서 상(相) 선을 받는다.
  const columns: [number, MatName][] = [-1, 1].flatMap((s): [number, MatName][] => [[s * WHITE_Z[1], 'white'], [s * WHITE_Z[0], 'white'], [s * 0.1, 'gray']])
  for (const [z, m] of columns)
    for (let r = 0; r < ROWS_PER_COL; r++) {
      const y = BREAKER_TOP - r * BREAKER_PITCH
      b.box(m, plate + 0.04, y, z, 0.07, 0.09, 0.045)
      const k = (r + Math.round(Math.abs(z) * 100)) % 3
      b.cyl(PHASE[k], [plate + 0.03, y + 0.045, z], [plate + 0.03, y + 0.07, z], 0.004, 5)
      if (m === 'white') continue
      b.box('darkSteel', plate + 0.077, y, z, 0.008, 0.03, 0.016)
      b.box('steel', plate + 0.076, y + 0.032, z, 0.004, 0.008, 0.03)
      b.cyl(PHASE[3 - (k % 3)], [plate + 0.03, y - 0.045, z], [plate + 0.03, y - 0.07, z], 0.0035, 5)
    }
  // 양옆 벽의 배선 통로 받침
  for (const s of [-1, 1]) b.box('gray', plate + 0.002, 0.68, s * 0.262, 0.004, 1.1, 0.04)
  // 아래 접지 단자대. 랙 전원선이 양옆을 지나도록 가운데에만 둔다.
  b.box('copper', plate + 0.02, 0.2, 0, 0.012, 0.025, 0.1)
  return b.build()
})

/** 흰 차단기 한 개의 손잡이와 표시등 자리(안쪽 좌표) */
function breakerAt(s: number, col: number, row: number) {
  return { z: s * WHITE_Z[col], y: BREAKER_TOP - row * BREAKER_PITCH }
}

/** 랙 한 대로 가는 전원선 굵기와 다발 속 간격. 함체 안에서는 가는 전선이다. */
const FEED_R = 0.01
const WIRE_R = 0.005
const PITCH = 0.024
/** 다발 하나는 6가닥 × 2단이다 */
const COLS = BLOCK / 2
/** 이중마루 밑 케이블 트레이 바닥 윗면(바닥 윗면 기준) */
const TRAY_Y = -PLENUM_H / 2 - 0.026
const TRAY_W = COLS * PITCH + 0.05
/** 다발이 꺾이는 반지름과 한 가닥이 다발에서 빠져 랙으로 꺾이는 반지름 */
const SWEEP = 0.16
const BRANCH = 0.08
/** 함체 안 전선이 꺾이는 반지름 */
const WIRE_BEND = 0.012
/**
 * 전원선 다발이 함체 바닥을 뚫고 내려가는 깊이(안쪽 좌표). 뒤판 옆 배선 통로 바로 밑이라 함체 안에서는 곧장 내려가고,
 * 앞(냉복도) 트레이로 가는 길은 이중마루 밑에서 잡는다.
 */
const DROP_X = -0.12

/** 전원선 트레이는 분전반·랙 앞(냉복도) 이중마루 밑, 랙 앞면 바로 앞에 깐다 */
const feedTrayZ = (i: number) => panelAt(i)[1] + PANELS[i].row.facing * 0.8

/** 분전반에서 랙까지 가는 전원선을 냉복도 위에서 내려다본다 */
export function feedPose(hall: number, i: number): Pose {
  const [x] = panelAt(i)
  const z = feedTrayZ(i)
  const side = PANELS[i].row.facing
  // 횡단 통로 위에서 트레이를 따라 앞 블록 쪽으로 비스듬히 내려다본다
  return { p: toWorld(hall, [x + 2.4, 2.9, z + side * 1.2]), t: toWorld(hall, [x - 0.6, -0.3, z]), fov: 70 }
}

/** 꺾이는 곳을 둥글게 굽힌 선. 곧은 구간과 굽은 구간을 이은 곡선을 돌려준다. */
function rounded(pts: V3[], bend: number | number[]) {
  const v = pts.map((q) => new THREE.Vector3(...q))
  const path = new THREE.CurvePath<THREE.Vector3>()
  let from = v[0]
  for (let i = 1; i < v.length - 1; i++) {
    const [a, c, n] = [v[i - 1], v[i], v[i + 1]]
    const r = Math.min(typeof bend === 'number' ? bend : bend[i - 1], a.distanceTo(c) / 2, c.distanceTo(n) / 2)
    const enter = c.clone().addScaledVector(a.clone().sub(c).normalize(), r)
    const leave = c.clone().addScaledVector(n.clone().sub(c).normalize(), r)
    if (from.distanceTo(enter) > 1e-4) path.add(new THREE.LineCurve3(from, enter))
    path.add(new THREE.QuadraticBezierCurve3(enter, c, leave))
    from = leave
  }
  path.add(new THREE.LineCurve3(from, v[v.length - 1]))
  return path
}

/** 곡선을 따라 만든 관. 곧은 구간은 마디 하나, 굽은 구간은 여러 마디로 나눠 정점을 아낀다. */
function tube(path: THREE.CurvePath<THREE.Vector3>, r: number, radial: number) {
  return mergeGeometries(
    path.curves.map((c) => new THREE.TubeGeometry(c as THREE.Curve<THREE.Vector3>, c instanceof THREE.LineCurve3 ? 1 : 8, r, radial)),
  )!
}

/** 전원선 경로가 꺾이는 곳마다의 굽힘 반지름(함체 밖) */
const ROUTE_BENDS = [SWEEP, SWEEP, BRANCH, BRANCH]

/**
 * 분전반 i에서 그 열 랙 24대로 가는 전원선.
 *
 * 함체 안: 흰 차단기 아래 단자에서 가는 전선이 옆벽 배선 통로(폭 2줄 × 깊이 6줄)로 가서 내려가고,
 * 바닥 위에서 가닥마다 다른 높이로 안쪽으로 꺾여 바닥판 구멍으로 빠진다. 높이를 따로 주므로 서로 겹치지 않는다.
 *
 * 함체 밖: 블록마다 6가닥 × 2단 다발로 묶어 이중마루 밑에서 냉복도 트레이로 꺾은 뒤 열을 따라 깐다.
 * 다발 모양을 그대로 유지한 채 굽히고, 분전반에 가까운 랙부터 랙 쪽 가장자리 가닥이 하나씩 빠져 랙 바닥으로 올라간다.
 */
function feedRoutes(i: number) {
  const p = PANELS[i]
  const [x, z] = panelAt(i)
  const sz = p.row.facing
  const trayZ = feedTrayZ(i)
  const zr = z + sz * 0.42
  /** 다발이 함체 바닥을 뚫고 내려가는 홀 z: 안쪽 좌표 (DROP_X, 0)을 홀로 옮긴 자리 */
  const zd = toHall(i, [DROP_X, 0, 0])[2]
  /** 다발 가운데 높이(트레이 안) */
  const yB = TRAY_Y + 0.002 + FEED_R + PITCH / 2
  return Array.from({ length: RACKS_PER_ROW }, (_, k) => {
    const front = k < BLOCK
    /** 다발이 트레이에서 나아가는 x 방향 */
    const sgn = front ? -1 : 1
    /** 분전반에서 몇 번째로 가까운 랙인지 */
    const d = front ? BLOCK - 1 - k : k - BLOCK
    // 먼저 빠져나갈 가닥일수록 랙 쪽 가장자리 줄에, 같은 줄이면 위 단에 둔다
    const col = sgn > 0 ? COLS - 1 - (d >> 1) : d >> 1
    const layer = d % 2 === 0 ? 1 : 0
    const co = (col - (COLS - 1) / 2) * PITCH
    const lo = (layer - 0.5) * PITCH
    /** 다발 중심 x. 앞 블록 다발은 앞 블록 쪽, 뒤 블록 다발은 뒤 블록 쪽 절반을 쓴다. */
    const cx = x + sgn * 0.14
    const xr = (rackX(k) + 0.5) * DX
    const yc = yB + lo
    const zc = trayZ - sz * sgn * co
    const pts: V3[] = [
      [cx + co, FLOOR_Y, zd + sz * lo],
      [cx + co, yc, zd + sz * lo],
      [cx + co, yc, zc],
      [xr, yc, zc],
      [xr, yc, zr],
      [xr, -0.01, zr],
    ]

    // 함체 안. 바닥판 구멍(안쪽 좌표)이 있는 쪽(z의 부호)의 흰 차단기에 물린다.
    const [de, , we] = toPanel(i, pts[0])
    const s = Math.sign(we)
    // 가까운 랙일수록 윗단이고, 같은 단 두 가닥 중 구멍이 뒤판에서 먼(문 쪽) 가닥이 안쪽 줄 차단기다.
    const row = d >> 1
    const bc = de > DROP_X ? 0 : 1
    const { z: bz, y: by } = breakerAt(s, bc, row)
    /** 옆벽 배선 통로 자리: 폭은 차단기 줄을 따르고, 깊이는 단마다 다르다 */
    const wl = s * (bc === 0 ? 0.255 : 0.27)
    const dl = -0.165 + row * 0.011
    /** 바닥 위에서 안쪽으로 꺾는 높이. 단마다 두 칸이고, 안쪽 줄이 위다. */
    const yk = 0.15 + (row * 2 + (bc === 0 ? 1 : 0)) * 0.0136
    /** 차단기 아래 단자에서 통로로 가는 높이. 안쪽 줄은 바깥 줄 차단기 밑을 지나므로 조금 낮다. */
    const yh = by - (bc === 0 ? 0.065 : 0.05)
    const inner: V3[] = ([
      [PLATE + 0.04, by - 0.045, bz],
      [dl, yh, bz],
      [dl, yh, wl],
      [dl, yk, wl],
      [dl, yk, we],
      [de, yk, we],
      [de, FLOOR_Y, we],
    ] as V3[]).map((q) => toHall(i, q))
    return { k, pts, inner, breaker: { s, col: bc, row } }
  })
}

/**
 * 전원선 형상. 모든 가닥을 한 덩어리로 합치고 몇 번째 회로인지(aCable)와 분전반에서 잰 거리(aDist)를 정점에 싣는다.
 * 흐름 표시 관도 같은 경로로 만든다(aGrow: 번짐 관을 부풀리는 두께).
 */
const built = new Map<number, { wires: THREE.BufferGeometry; flow: THREE.BufferGeometry; tray: ReturnType<Batch['build']> }>()
function feedGeometry(i: number) {
  let g = built.get(i)
  if (g) return g
  const wires: THREE.BufferGeometry[] = []
  const flow: THREE.BufferGeometry[] = []
  const tag = (geo: THREE.BufferGeometry, k: number, from: number, len: number, grow: number) => {
    const n = geo.attributes.position.count
    geo.setAttribute('aCable', new THREE.BufferAttribute(new Float32Array(n).fill(k), 1))
    const uv = geo.attributes.uv
    geo.setAttribute('aDist', new THREE.BufferAttribute(Float32Array.from({ length: n }, (_, j) => from + uv.getX(j) * len), 1))
    geo.setAttribute('aGrow', new THREE.BufferAttribute(new Float32Array(n).fill(grow), 1))
    return geo
  }
  for (const { k, pts, inner } of feedRoutes(i)) {
    const a = rounded(inner, WIRE_BEND)
    const b = rounded(pts, ROUTE_BENDS)
    const la = a.getLength()
    const lb = b.getLength()
    wires.push(tag(tube(a, WIRE_R, 6), k, 0, 0, 0), tag(tube(b, FEED_R, 8), k, 0, 0, 0))
    // 흐름 표시는 거리를 고르게 재야 하므로 호 길이로 나눈 관을 쓴다
    const fa = new THREE.TubeGeometry(a as unknown as THREE.Curve<THREE.Vector3>, Math.ceil(la / 0.02), WIRE_R * 1.4, 6)
    const fb = new THREE.TubeGeometry(b as unknown as THREE.Curve<THREE.Vector3>, Math.ceil(lb / 0.03), FEED_R * 1.35, 6)
    flow.push(tag(fa, k, 0, la, WIRE_R * 2.2), tag(fb, k, la, lb, FEED_R * 2.6))
  }
  const t = new Batch()
  const sz = PANELS[i].row.facing
  const trayZ = feedTrayZ(i)
  const x0 = BLOCK_X0[0] * DX
  const x1 = (BLOCK_X0[BLOCK_X0.length - 1] + BLOCK) * DX
  t.box('steel', (x0 + x1) / 2, TRAY_Y - 0.004, trayZ, x1 - x0, 0.008, TRAY_W)
  // 랙 반대쪽에만 턱을 둔다. 랙 쪽은 전선이 빠져나가도록 터 둔다.
  t.box('steel', (x0 + x1) / 2, TRAY_Y + 0.012, trayZ + sz * (TRAY_W / 2), x1 - x0, 0.032, 0.006)
  // 트레이를 받치는 지지대
  for (let tx = x0 + 0.3; tx < x1; tx += 1.8) t.box('darkSteel', tx, (TRAY_Y - 0.008 - PLENUM_H) / 2, trayZ, 0.03, PLENUM_H + TRAY_Y - 0.008, 0.03)
  // 합칠 때 속성이 같아야 하므로 uv까지 맞춘 관만 합친다
  g = { wires: mergeGeometries(wires)!, flow: mergeGeometries(flow)!, tray: t.build() }
  built.set(i, g)
  return g
}

/** 회로마다 켜짐(0)·꺼짐(1). 전원선과 흐름 표시가 같이 쓴다. */
type FeedUniforms = { uTime: { value: number }; uLoad: { value: Float32Array }; uOff: { value: Float32Array } }

/** 전원선 재질. 검은 피복이고, 끈 회로는 빨갛게 칠한다. */
function wireMaterial(uniforms: FeedUniforms) {
  const m = (materials().black as THREE.MeshStandardMaterial).clone()
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, uniforms)
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aCable;\nvarying float vCable;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvCable = aCable;')
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>\nuniform float uOff[${RACKS_PER_ROW}];\nvarying float vCable;`)
      .replace('#include <color_fragment>', '#include <color_fragment>\nfloat off = uOff[int(vCable + 0.5)];\ndiffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.86, 0.06, 0.04), off);')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += vec3(0.35, 0.0, 0.0) * off;')
  }
  m.customProgramCacheKey = () => 'feedWire'
  return m
}

/** 분기 차단기 정격(A)과 3상 380V·역률 0.95에서의 kW → A */
const FEEDER_A = 32
const feederLoad = (kw: number) => (kw * 1000) / (Math.sqrt(3) * 380 * 0.95) / FEEDER_A

/** 한 전선에서 빛줄기 사이 간격과 꼬리 길이(m) */
const STREAK_GAP = 3.2
const STREAK_TAIL = 0.9
/** 빛줄기가 나아가는 속도(m/s). 모든 회로가 같다. */
const STREAK_SPEED = 0.6

/**
 * 분전반에서 랙으로 전력이 흘러가는 모습. 검은 전선 위로 청록색 빛줄기가 꼬리를 끌며 차단기에서 랙 쪽으로 지나가고,
 * 둘레에 옅은 빛 번짐이 함께 움직인다. 모든 회로의 빛줄기가 함께 천천히 움직이고, 회로 부하가 클수록 밝다.
 * 끈 회로와 전력이 없는 회로는 흐르지 않고, 시뮬레이션을 멈추면 같이 멈춘다.
 */
function flowMaterial(uniforms: FeedUniforms, halo: boolean) {
  const m = new THREE.MeshBasicMaterial({ color: '#35f2d2', transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false })
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, uniforms)
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aDist;\nattribute float aCable;\nattribute float aGrow;\nvarying float vDist;\nvarying float vCable;\nvarying float vFacing;')
      // 번짐 관은 전선보다 굵게 부풀린다
      .replace('#include <begin_vertex>', `#include <begin_vertex>\nvDist = aDist;\nvCable = aCable;${halo ? '\ntransformed += normal * aGrow;' : ''}`)
      .replace('#include <project_vertex>', '#include <project_vertex>\nvFacing = abs(dot(normalize(normalMatrix * normal), normalize(-mvPosition.xyz)));')
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', /* glsl */ `#include <common>
uniform float uTime;
uniform float uLoad[${RACKS_PER_ROW}];
uniform float uOff[${RACKS_PER_ROW}];
varying float vDist;
varying float vCable;
varying float vFacing;`)
      .replace('#include <opaque_fragment>', /* glsl */ `#include <opaque_fragment>
int c = int(vCable + 0.5);
float load = uLoad[c];
if (load < 0.005 || uOff[c] > 0.5) discard;
// 빛줄기 머리에서 뒤로 잰 거리. 모든 회로가 차단기에서 함께 출발해 같은 속도로 나아간다.
float back = fract((uTime * ${STREAK_SPEED.toFixed(2)} - vDist) / ${STREAK_GAP.toFixed(2)}) * ${STREAK_GAP.toFixed(2)};
if (back > ${STREAK_TAIL.toFixed(2)}) discard;
float k = 1.0 - back / ${STREAK_TAIL.toFixed(2)};
float glow = k * k * (0.55 + 0.45 * min(load * 2.5, 1.0));
${halo
  ? 'gl_FragColor = vec4(gl_FragColor.rgb, glow * 0.35 * vFacing * vFacing);'
  : '// 머리 쪽은 거의 흰빛\ngl_FragColor = vec4(mix(gl_FragColor.rgb, vec3(1.0), pow(k, 6.0) * 0.8), glow * (0.5 + 0.5 * vFacing));'}`)
  }
  m.customProgramCacheKey = () => (halo ? 'feedHalo' : 'feedCore')
  return m
}

/** 연 분전반의 랙 전원선, 트레이, 전력 흐름 */
function Feeds({ hall, panel }: { hall: number; panel: number }) {
  const g = feedGeometry(panel)
  const pace = usePace()
  const off = useBreakers((s) => s.off)
  const feed = useMemo(() => {
    const uniforms: FeedUniforms = { uTime: { value: 0 }, uLoad: { value: new Float32Array(RACKS_PER_ROW) }, uOff: { value: new Float32Array(RACKS_PER_ROW) } }
    return { uniforms, wire: wireMaterial(uniforms), core: flowMaterial(uniforms, false), halo: flowMaterial(uniforms, true) }
  }, [])
  for (let k = 0; k < RACKS_PER_ROW; k++) feed.uniforms.uOff.value[k] = breakerOff(off, hall, panel, k) ? 1 : 0
  useFrame((_, dt) => {
    const { rackKw } = useApp.getState().halls[hall].snap
    const base = PANELS[panel].row.index * RACKS_PER_ROW
    for (let k = 0; k < RACKS_PER_ROW; k++) feed.uniforms.uLoad.value[k] = feederLoad(rackKw[base + k])
    if (pace > 0) feed.uniforms.uTime.value += Math.min(dt, 0.1)
  })
  return (
    <>
      <Batched built={g.tray} cast={false} />
      <mesh geometry={g.wires} material={feed.wire} raycast={() => null} dispose={null} />
      <mesh geometry={g.flow} material={feed.halo} raycast={() => null} dispose={null} renderOrder={2} />
      <mesh geometry={g.flow} material={feed.core} raycast={() => null} dispose={null} renderOrder={3} />
    </>
  )
}

/** 연 분전반의 흰 차단기 24개. 누르면 켜고 끈다. 켜면 손잡이가 위, 초록 표시등이고 끄면 손잡이가 아래, 빨간 표시등이다. */
function Breakers({ hall, panel }: { hall: number; panel: number }) {
  const off = useBreakers((s) => s.off)
  const toggle = useBreakers((s) => s.toggle)
  const routes = useMemo(() => feedRoutes(panel), [panel])
  const mats = useMemo(() => materials(), [])
  return routes.map(({ k, breaker: { s, col, row } }) => {
    const { z, y } = breakerAt(s, col, row)
    const down = breakerOff(off, hall, panel, k)
    return (
      <group key={k} position={[PLATE + 0.04, y, z]}>
        <mesh
          onClick={(e: ThreeEvent<MouseEvent>) => {
            if (e.delta > 4) return
            e.stopPropagation()
            toggle(hall, panel, k)
          }}
          onPointerOver={(e) => {
            e.stopPropagation()
            document.body.style.cursor = 'pointer'
          }}
          onPointerOut={() => {
            document.body.style.cursor = ''
          }}
        >
          <boxGeometry args={[0.075, 0.095, 0.05]} />
          <meshBasicMaterial visible={false} />
        </mesh>
        {/* 손잡이 */}
        <mesh position={[0.039, down ? -0.008 : 0.008, 0]} rotation-z={down ? -0.5 : 0.5} material={mats.darkSteel} raycast={() => null}>
          <boxGeometry args={[0.016, 0.03, 0.016]} />
        </mesh>
        {/* 표시등 */}
        <mesh position={[0.036, 0.032, 0]} raycast={() => null}>
          <boxGeometry args={[0.004, 0.008, 0.03]} />
          <meshBasicMaterial color={down ? '#ff3b30' : '#35e07a'} toneMapped={false} />
        </mesh>
      </group>
    )
  })
}

/** 인입 배관 끝까지 친 분전반 높이 */
const TOP = 2.7
/** 시선이 분전반 중심에서 이 거리(m) 안으로 지나면 가린다고 본다. 함체 반 대각선(약 0.36m)에 여유를 둔다. */
const BLOCKS = 0.5
/**
 * 문을 연 분전반을 볼 때 카메라(홀 좌표)와 그 분전반 사이 시선을 i번 분전반이 가로막는지.
 * 정해 둔 정면 시점에서는 가리는 것이 없지만, 카메라가 날아오는 도중이나 시점을 돌릴 때 다른 분전반이 앞을 막는다.
 */
function blocksView(i: number, open: number, [cx, cy, cz]: V3) {
  const [tx, tz] = panelAt(open)
  const [qx, qz] = panelAt(i)
  const [vx, vz] = [tx - cx, tz - cz]
  const len2 = vx * vx + vz * vz
  if (len2 < 1e-6) return false
  const t = ((qx - cx) * vx + (qz - cz) * vz) / len2
  if (t <= 0 || t >= 1) return false
  // 그 자리에서 시선이 분전반 위로 지나가면 가리지 않는다
  if (cy + t * (H / 2 - cy) > TOP) return false
  return Math.hypot(cx + t * vx - qx, cz + t * vz - qz) < BLOCKS
}

export function Panels({ hall, open, onPick }: { hall: number; open: number; onPick(hall: number, panel: number): void }) {
  const leaves = useRef<(THREE.Group | null)[]>([])
  const bodies = useRef<(THREE.Group | null)[]>([])
  const angle = useMemo(() => new Float32Array(PANELS.length), [])
  const still = useMemo(() => matchMedia('(prefers-reduced-motion: reduce)').matches, [])
  useFrame(({ camera }, dt) => {
    const eye = open >= 0 ? toLocal(hall, camera.position.toArray()) : null
    for (let i = 0; i < PANELS.length; i++) {
      // 랙이나 문을 연 분전반을 볼 때 카메라 앞을 가리는 분전반은 숨긴다
      const body = bodies.current[i]
      if (body) body.visible = i === open || !(panelHidden(hall, PANELS[i].row, TOP) || (eye !== null && blocksView(i, open, eye)))
      const goal = i === open ? OPEN : 0
      const a = still ? goal : angle[i] + THREE.MathUtils.clamp(goal - angle[i], -dt * 4, dt * 4)
      if (a === angle[i]) continue
      angle[i] = a
      const l = leaves.current[i * 2]
      const r = leaves.current[i * 2 + 1]
      if (l) l.rotation.y = a
      if (r) r.rotation.y = Math.PI - a
    }
  })
  return (
    <>
      {PANELS.map((p, i) => {
        const [x, z] = panelAt(i)
        const isOpen = i === open
        // 연 분전반은 차단기를 누를 수 있도록 누르는 자리를 차단기 뒤(안쪽 판)까지로 줄인다
        const hitBack = -D / 2 - 0.02
        const hitFront = isOpen ? PLATE + 0.005 : D / 2 + 0.02
        return (
          <group key={p.id} ref={(g) => { bodies.current[i] = g }} position={[x, 0, z]} rotation-y={panelTurn(i)}>
            <Batched built={panelShell()} />
            <mesh
              position={[(hitBack + hitFront) / 2, H / 2, 0]}
              onClick={(e: ThreeEvent<MouseEvent>) => {
                if (e.delta > 4 || isCut(e.point) || !e.eventObject.parent?.visible) return
                e.stopPropagation()
                onPick(hall, i)
              }}
            >
              <boxGeometry args={[hitFront - hitBack, H, W + 0.04]} />
              <meshBasicMaterial visible={false} />
            </mesh>
            {/* 왼쪽 문은 -z 끝, 오른쪽 문은 +z 끝에 경첩이 있다. 오른쪽은 뒤집어 같은 문짝을 쓴다. */}
            {[-1, 1].map((s, k) => (
              <group key={s} ref={(g) => { leaves.current[i * 2 + k] = g }} position={[D / 2 - T / 2, H / 2 + 0.05, s * (W / 2)]} rotation-y={k ? Math.PI : 0}>
                <Batched built={leaf()} />
              </group>
            ))}
            {isOpen && <Batched built={panelInterior()} cast={false} />}
            {isOpen && <Breakers hall={hall} panel={i} />}
          </group>
        )
      })}
      {open >= 0 && <Feeds hall={hall} panel={open} />}
    </>
  )
}
