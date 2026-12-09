/** 외부 이미지 없이 캔버스로 그리는 텍스처들 */
import * as THREE from 'three'
import { CATALOG, RACK_U, hash, type EquipType, type Layout } from '../model/equipment'
import { NR, RACKS, RACKS_PER_ROW, ROWS } from '../model/layout'
import { thermalRGB } from '../ui/format'

/** 랙 이름표 아틀라스 격자 */
export const LABELS = { cols: RACKS_PER_ROW, rows: ROWS.length }
/** 장비 종류별 그림 한 벌. 마지막 두 칸은 블랭킹 패널과 빈 U. */
const TYPES = Object.keys(CATALOG) as EquipType[]
const BLANK = TYPES.length
const EMPTY = BLANK + 1
export const FACES = { cols: EMPTY + 1, maxU: 10 }
export const CABLE_VARIANTS = 4
const CW = 256
const CH = 840
const U = CH / RACK_U

function canvas(w: number, h: number) {
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  return [c, c.getContext('2d')!] as const
}

function drawDevice(g: CanvasRenderingContext2D, type: EquipType, x: number, y: number, w: number, h: number, seed: number) {
  const rect = (c: string, a: number, b: number, ww: number, hh: number) => {
    g.fillStyle = c
    g.fillRect(x + a, y + b, ww, hh)
  }
  rect('#3a3f45', 0, 1, w, h - 2)
  rect('#50565d', 0, 1, w, 1.5)
  rect('#15171a', 0, h - 2.5, w, 1.5)
  rect('#6a7077', 2, 4, 5, h - 8)
  rect('#6a7077', w - 7, 4, 5, h - 8)
  const led = (a: number, b: number, k: number) => rect(hash(seed + k) > 0.12 ? '#4dff88' : '#ffb43a', a, b, 3, 3)
  if (type === 'switch') {
    for (let i = 0; i < 24; i++) {
      rect('#0b0c0d', 16 + i * 8, 5, 6, 8)
      if (hash(seed + i) > 0.4) led(17 + i * 8, 14, i)
    }
  } else if (type === 'gpu' || type === 'ai') {
    const rows = Math.max(1, Math.round(h / 40))
    for (let r = 0; r < rows; r++)
      for (let i = 0; i < 5; i++) {
        const cx = x + 34 + i * ((w - 68) / 4)
        const cy = y + ((r + 0.5) * h) / rows
        const R = Math.min(17, h / rows / 2 - 3)
        g.fillStyle = '#0c0d0f'
        g.beginPath()
        g.arc(cx, cy, R, 0, 7)
        g.fill()
        g.strokeStyle = '#70777f'
        g.lineWidth = 1.5
        for (const k of [1, 0.6, 0.25]) {
          g.beginPath()
          g.arc(cx, cy, R * k, 0, 7)
          g.stroke()
        }
      }
    led(w - 14, 5, 1)
    led(w - 14, 11, 2)
  } else if (type === 'blade') {
    const n = 8
    for (let i = 0; i < n; i++) {
      const bw = (w - 24) / n
      rect('#22262a', 12 + i * bw, 6, bw - 2, h - 12)
      for (let k = 0; k < 14; k++) rect('#0d0e10', 16 + i * bw, 14 + k * 11, bw - 10, 5)
      led(16 + i * bw, h - 14, i)
    }
  } else {
    // 드라이브 베이와 통풍구
    const n = type === 'storage' ? 12 : 8
    const bw = (w - 60) / n
    for (let i = 0; i < n; i++) {
      rect('#16181b', 12 + i * bw, 4, bw - 2, h - 8)
      rect('#5a6067', 13 + i * bw, h / 2 - 1, bw - 5, 1.5)
      if (h > 25 || i % 2) led(13 + i * bw, h - 9, i)
    }
    for (let i = 0; i < 5; i++) rect('#0f1012', w - 42 + i * 6, 5, 3, h - 10)
  }
}

export function createFaceAtlas() {
  const K = 2 // 확대 배율
  const [c, g] = canvas(FACES.cols * CW * K, FACES.maxU * U * K)
  g.scale(K, K)
  const H = FACES.maxU * U
  g.fillStyle = '#08090a'
  g.fillRect(0, 0, FACES.cols * CW, H)
  TYPES.forEach((t, i) => drawDevice(g, t, i * CW, H - CATALOG[t].u * U, CW, CATALOG[t].u * U, i * 13))
  g.fillStyle = '#1b1e21'
  g.fillRect(BLANK * CW, H - U + 1, CW, U - 2)
  const t = new THREE.CanvasTexture(c)
  t.colorSpace = THREE.SRGBColorSpace
  t.anisotropy = 8
  return t
}

/** 랙 옆으로 늘어진 케이블. 투명 배경의 몇 가지 변형을 랙마다 돌려 쓴다. */
export function createCableAtlas() {
  const [c, g] = canvas(CABLE_VARIANTS * CW, CH)
  for (let v = 0; v < CABLE_VARIANTS; v++)
    for (let k = 0; k < 6; k++) {
      const ox = v * CW
      const side = k % 2 ? CW - 18 : 18
      const y = CH * (0.06 + 0.85 * hash(v * 9 + k + 3))
      g.strokeStyle = ['#2f6fb0', '#8a8f94', '#b99a3a', '#2f8f63'][(k + v) % 4]
      g.lineWidth = 2.5
      g.beginPath()
      g.moveTo(ox + side, 10)
      g.lineTo(ox + side + (k - 3) * 1.2, y - 30)
      g.quadraticCurveTo(ox + side, y, ox + side + (k % 2 ? -34 : 34), y)
      g.stroke()
    }
  const t = new THREE.CanvasTexture(c)
  t.colorSpace = THREE.SRGBColorSpace
  t.anisotropy = 8
  return t
}

/** 랙×U마다 [온도, 그림 번호, 장비 안에서의 U 순번, 장비 높이]. 가로 = 랙, 세로 = U(아래→위) */
export function createRackMap() {
  const t = new THREE.DataTexture(new Float32Array(NR * RACK_U * 4), NR, RACK_U, THREE.RGBAFormat, THREE.FloatType)
  t.needsUpdate = true
  return t
}
export function fillRackMap(tex: THREE.DataTexture, layout: Layout, deviceT: Float32Array, inletAt: (rack: number, u: number) => number) {
  const a = tex.image.data as unknown as Float32Array
  for (let r = 0; r < NR; r++)
    for (let u = 0; u < RACK_U; u++) {
      const o = (r + u * NR) * 4
      a[o] = inletAt(r, u)
      a[o + 1] = layout.blanking[r] ? BLANK : EMPTY
      a[o + 2] = 0
      a[o + 3] = 1
    }
  layout.devices.forEach((d, i) => {
    const h = CATALOG[d.type].u
    for (let k = 0; k < h; k++) {
      const o = (d.rack + (d.u - 1 + k) * NR) * 4
      a[o] = deviceT[i]
      a[o + 1] = TYPES.indexOf(d.type)
      a[o + 2] = k
      a[o + 3] = h
    }
  })
  tex.needsUpdate = true
}

export function createColormap() {
  const a = new Uint8Array(256 * 4)
  for (let i = 0; i < 256; i++) a.set([...thermalRGB(i / 255), 255], i * 4)
  const t = new THREE.DataTexture(a, 256, 1)
  t.colorSpace = THREE.SRGBColorSpace
  t.minFilter = t.magFilter = THREE.LinearFilter
  t.needsUpdate = true
  return t
}

export function createLabelAtlas() {
  const [c, g] = canvas(LABELS.cols * 128, LABELS.rows * 32)
  g.fillStyle = '#16181b'
  g.fillRect(0, 0, c.width, c.height)
  g.fillStyle = '#e8eaec'
  g.font = '600 20px system-ui, sans-serif'
  g.textAlign = 'center'
  g.textBaseline = 'middle'
  for (const r of RACKS) g.fillText(`RACK ${r.id}`, ((r.index % LABELS.cols) + 0.5) * 128, (r.row.index + 0.5) * 32 + 1)
  const t = new THREE.CanvasTexture(c)
  t.colorSpace = THREE.SRGBColorSpace
  t.anisotropy = 8
  return t
}

/** 위에서 내려다볼 때 읽는 랙 상판 번호. 투명 배경 */
export function createRoofAtlas() {
  return canvasTexture(LABELS.cols * 128, LABELS.rows * 64, (g) => {
    g.fillStyle = '#dfe6ec'
    g.font = '700 50px system-ui, sans-serif'
    g.textAlign = 'center'
    g.textBaseline = 'middle'
    for (const r of RACKS) g.fillText(r.id, ((r.index % LABELS.cols) + 0.5) * 128, (r.row.index + 0.5) * 64 + 3)
  })
}

/** 표지판·이름표. 높이에 맞춰 글자 크기를 정한다. */
export function createTextTexture(text: string, ink = '#111', paper: string | null = '#eceef0') {
  return canvasTexture(
    512, 128,
    (g) => {
      if (paper) {
        g.fillStyle = paper
        g.fillRect(0, 0, 512, 128)
      }
      g.fillStyle = ink
      g.font = '700 68px system-ui, "Malgun Gothic", sans-serif'
      g.textAlign = 'center'
      g.textBaseline = 'middle'
      g.fillText(text, 256, 68, 490)
    },
  )
}

export function canvasTexture(w: number, h: number, draw: (g: CanvasRenderingContext2D) => void) {
  const [c, g] = canvas(w, h)
  draw(g)
  const t = new THREE.CanvasTexture(c)
  t.colorSpace = THREE.SRGBColorSpace
  t.wrapS = t.wrapT = THREE.RepeatWrapping
  t.anisotropy = 8
  return t
}

/** 이어 붙여도 이음매가 없는 얼룩 질감 */
export function noiseTexture(base: string, amount: number) {
  return canvasTexture(512, 512, (g) => {
    g.fillStyle = base
    g.fillRect(0, 0, 512, 512)
    const blob = (x: number, y: number, r: number, a: number, light: boolean) => {
      g.fillStyle = light ? `rgba(255,255,255,${a})` : `rgba(0,0,0,${a})`
      for (const ox of [-512, 0, 512])
        for (const oy of [-512, 0, 512]) {
          if (x + ox + r < 0 || x + ox - r > 512 || y + oy + r < 0 || y + oy - r > 512) continue
          g.beginPath()
          g.arc(x + ox, y + oy, r, 0, 7)
          g.fill()
        }
    }
    for (let i = 0; i < 260; i++) blob(hash(i) * 512, hash(i + 900) * 512, 20 + hash(i + 50) * 60, amount * 0.13, i % 2 === 0)
    for (let i = 0; i < 9000; i++) blob(hash(i + 3000) * 512, hash(i + 20000) * 512, 0.6 + hash(i + 7) * 1.4, amount * 0.8, i % 2 === 0)
  })
}

export function createFloorTexture(perforated: boolean) {
  return canvasTexture(128, 128, (g) => {
    g.fillStyle = perforated ? '#9a9fa3' : '#c3c7c9'
    g.fillRect(0, 0, 128, 128)
    if (!perforated)
      for (let i = 0; i < 500; i++) {
        g.fillStyle = i % 2 ? 'rgba(0,0,0,.05)' : 'rgba(255,255,255,.1)'
        g.fillRect(hash(i) * 128, hash(i + 600) * 128, 2, 2)
      }
    g.strokeStyle = '#7d8387'
    g.lineWidth = 2.5
    g.strokeRect(0, 0, 128, 128)
    if (perforated) {
      g.fillStyle = '#202326'
      for (let y = 0; y < 12; y++) for (let x = 0; x < 8; x++) g.fillRect(12 + x * 13.5, 10 + y * 9.2, 9, 4.5)
    }
  })
}
