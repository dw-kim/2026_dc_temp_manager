import * as THREE from 'three'
import { canvasTexture, noiseTexture } from './textures'

function create() {
  const std = (color: string, roughness = 0.7, metalness = 0, extra: THREE.MeshStandardMaterialParameters = {}) =>
    new THREE.MeshStandardMaterial({ color, roughness, metalness, ...extra })
  /** size: 질감 한 장이 덮는 길이(m) */
  const tex = (t: THREE.Texture, size: number) => {
    t.repeat.set(1 / size, 1 / size)
    return t
  }
  const panel = (base: string, joint: string) =>
    canvasTexture(256, 256, (g) => {
      g.fillStyle = base
      g.fillRect(0, 0, 256, 256)
      // 골이 잡힌 금속 패널: 얕은 세로 골과 이음매
      for (let i = 0; i < 16; i++) {
        g.fillStyle = i % 2 ? 'rgba(0,0,0,0.035)' : 'rgba(255,255,255,0.05)'
        g.fillRect(i * 16, 0, 16, 256)
      }
      g.fillStyle = joint
      g.fillRect(0, 0, 256, 3)
      g.fillRect(0, 128, 256, 2)
      g.fillRect(0, 0, 3, 256)
    })
  const louver = canvasTexture(64, 64, (g) => {
    for (let i = 0; i < 4; i++) {
      const grad = g.createLinearGradient(0, i * 16, 0, i * 16 + 16)
      grad.addColorStop(0, '#9aa2a8')
      grad.addColorStop(0.55, '#5d656b')
      grad.addColorStop(0.6, '#22272b')
      grad.addColorStop(1, '#2c3236')
      g.fillStyle = grad
      g.fillRect(0, i * 16, 64, 16)
    }
  })
  const strata = canvasTexture(512, 256, (g) => {
    g.fillStyle = '#7a6248'
    g.fillRect(0, 0, 512, 256)
    for (let i = 0; i < 2600; i++) {
      const y = Math.random() * 256
      g.fillStyle = ['rgba(60,44,30,.25)', 'rgba(150,124,92,.22)', 'rgba(40,32,24,.2)'][i % 3]
      g.fillRect(Math.random() * 512, y, 4 + Math.random() * 40, 1 + Math.random() * 3)
    }
  })
  return {
    concrete: std('#ffffff', 0.92, 0, { map: tex(noiseTexture('#b9bab6', 0.1), 6) }),
    paving: std('#ffffff', 0.9, 0, {
      map: tex(
        canvasTexture(256, 256, (g) => {
          g.fillStyle = '#b4b3ad'
          g.fillRect(0, 0, 256, 256)
          for (let y = 0; y < 8; y++)
            for (let x = 0; x < 4; x++) {
              const v = 168 + Math.floor(Math.random() * 20)
              g.fillStyle = `rgb(${v},${v - 1},${v - 6})`
              g.fillRect(x * 64 + (y % 2) * 32 + 1, y * 32 + 1, 62, 30)
              if (y % 2) g.fillRect(x * 64 - 32 + 1, y * 32 + 1, 62, 30)
            }
        }),
        2.4,
      ),
    }),
    facade: std('#ffffff', 0.55, 0.15, { map: tex(panel('#dfe2e3', '#a9afb3'), 2.7) }),
    facadeDark: std('#ffffff', 0.5, 0.3, { map: tex(panel('#7d8a94', '#4d5862'), 2.7) }),
    louver: std('#ffffff', 0.5, 0.4, { map: tex(louver, 0.8) }),
    glass: std('#4f7488', 0.07, 0.7),
    clearGlass: std('#bfe0ec', 0.05, 0.1, { transparent: true, opacity: 0.28, depthWrite: false }),
    steel: std('#b4babe', 0.38, 0.65),
    darkSteel: std('#626c74', 0.5, 0.3),
    white: std('#e9ebec', 0.45, 0.05),
    gray: std('#9ca3a8', 0.55, 0.1),
    black: std('#191b1e', 0.6, 0.15),
    /** 랙 상판과 열 끝 옆판 */
    rackTop: std('#3b4148', 0.42, 0.35),
    partition: std('#8fb8d2', 0.04, 0.1, { transparent: true, opacity: 0.3, depthWrite: false }),
    /** 열 끝 옆판의 푸른 조명 띠 */
    strip: new THREE.MeshBasicMaterial({ color: '#2f8dff', toneMapped: false }),
    /** 배관 식별색: 냉수 공급, 냉수 환수, 냉각수, 소화, 가스·연료 */
    supply: std('#1767c4', 0.35, 0.1),
    ret: std('#6db4e4', 0.35, 0.1),
    condenser: std('#2f8f5b', 0.35, 0.1),
    fire: std('#c2291f', 0.35, 0.1),
    fuel: std('#e0a51b', 0.4, 0.1),
    copper: std('#b66a35', 0.35, 0.6),
    fiber: std('#e8b21e', 0.6),
    cableDark: std('#2b2f33', 0.8),
    cableBlue: std('#2b6cb0', 0.7),
    grass: std('#ffffff', 1, 0, { map: tex(noiseTexture('#6f8f4c', 0.22), 14) }),
    asphalt: std('#ffffff', 0.95, 0, { map: tex(noiseTexture('#5a5e62', 0.07), 9) }),
    gravel: std('#ffffff', 1, 0, { map: tex(noiseTexture('#a8a297', 0.3), 3) }),
    marking: std('#eef0ee', 0.8),
    soil: std('#ffffff', 1, 0, { map: tex(strata, 9) }),
    epoxy: std('#ffffff', 0.28, 0.02, { map: tex(noiseTexture('#8fa39b', 0.05), 8) }),
    vinyl: std('#ffffff', 0.4, 0, { map: tex(noiseTexture('#98a3a9', 0.05), 5) }),
    carpet: std('#ffffff', 0.95, 0, { map: tex(noiseTexture('#74879a', 0.09), 4) }),
    wood: std('#c49a68', 0.6),
    wall: std('#d3d7d8', 0.85),
    wallCut: std('#59626a', 0.8),
    led: new THREE.MeshBasicMaterial({ color: '#ffffff' }),
  }
}
export type MatName = keyof ReturnType<typeof create>
let cache: Record<MatName, THREE.Material> | undefined
export const materials = () => (cache ??= create())
