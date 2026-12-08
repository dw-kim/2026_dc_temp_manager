import { LIMITS } from '../model/layout'

export const clock = (t: number) => {
  const m = Math.floor(t / 60)
  return `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`
}
export const day = (t: number) => Math.floor(t / 86400) + 1
export const signed = (v: number, d = 1) =>
  Math.abs(v) < 0.5 * 10 ** -d ? (0).toFixed(d) : (v > 0 ? '+' : '−') + Math.abs(v).toFixed(d)

export interface Scale {
  min: number
  max: number
}
export const INLET: Scale = { min: 18, max: 34 }
export const EQUIP: Scale = { min: 20, max: 46 }

/** 열화상 카메라식 색상. 값은 항상 숫자로도 함께 표시한다. */
const STOPS: [number, [number, number, number]][] = [
  [0, [22, 42, 110]],
  [0.2, [26, 104, 176]],
  [0.4, [32, 160, 130]],
  [0.56, [214, 206, 60]],
  [0.75, [244, 130, 32]],
  [1, [222, 30, 28]],
]
export function thermalRGB(f: number): [number, number, number] {
  const x = Math.min(1, Math.max(0, f))
  for (let i = 1; i < STOPS.length; i++)
    if (x <= STOPS[i][0]) {
      const [a, ca] = STOPS[i - 1]
      const [b, cb] = STOPS[i]
      const k = (x - a) / (b - a)
      return [0, 1, 2].map((c) => Math.round(ca[c] + (cb[c] - ca[c]) * k)) as [number, number, number]
    }
  return STOPS[STOPS.length - 1][1]
}
export const toF = (v: number, s: Scale) => (v - s.min) / (s.max - s.min)
export const thermal = (v: number, s: Scale) => `rgb(${thermalRGB(toF(v, s)).join(',')})`
export const inkOn = (v: number, s: Scale) => {
  const [r, g, b] = thermalRGB(toF(v, s))
  return 0.299 * r + 0.587 * g + 0.114 * b > 125 ? '#0b0b0b' : '#ffffff'
}
/** 차이 지도: 파랑(낮아짐) – 회색 – 빨강(높아짐) */
export function divergingRGB(f: number): [number, number, number] {
  const x = Math.min(1, Math.max(-1, f))
  const pole = x < 0 ? [51, 140, 237] : [235, 98, 99]
  return [56, 56, 56].map((m, i) => Math.round(m + (pole[i] - m) * Math.abs(x))) as [number, number, number]
}

/** 흡기온도가 권장·허용 상한을 넘었는지 */
export const inletStatus = (v: number) => (v > LIMITS.allowHigh ? 'critical' : v > LIMITS.recHigh ? 'warning' : 'good')
