import { Color3, PBRMaterial, type AbstractMesh, type BaseTexture, type GlowLayer, type Scene, type Texture } from './babylon'
import './cutaway'
import { canvasTexture, noiseTexture, perScene } from './textures'

export interface MatOptions {
  map?: Texture
  /** 질감 한 장이 덮는 길이(m) */
  size?: number
  opacity?: number
  depthWrite?: boolean
  doubleSided?: boolean
}

/** 금속·거칠기 방식의 물리 재질. 색은 sRGB로 받는다. */
export function std(scene: Scene, name: string, color: string, roughness = 0.7, metalness = 0, o: MatOptions = {}) {
  const m = new PBRMaterial(name, scene)
  // 하늘빛, 햇빛, 통로 조명 4개
  m.maxSimultaneousLights = 6
  m.albedoColor = Color3.FromHexString(color).toLinearSpace()
  m.roughness = roughness
  m.metallic = metalness
  if (o.map) {
    if (o.size) {
      o.map.uScale = o.map.vScale = 1 / o.size
    }
    m.albedoTexture = o.map
  }
  if (o.opacity !== undefined && o.opacity < 1) {
    m.alpha = o.opacity
    m.transparencyMode = PBRMaterial.MATERIAL_ALPHABLEND
  }
  if (o.depthWrite === false) m.disableDepthWrite = true
  if (o.doubleSided) m.backFaceCulling = false
  return m
}

/** 빛을 받지 않고 제 색으로 보이는 재질. 빛나는 띠와 표시등에 쓴다. */
export function basic(scene: Scene, name: string, color: string, o: { map?: BaseTexture; opacity?: number; additive?: boolean; depthWrite?: boolean } = {}) {
  const m = new PBRMaterial(name, scene)
  m.unlit = true
  m.albedoColor = Color3.FromHexString(color).toLinearSpace()
  if (o.map) m.albedoTexture = o.map
  if (o.opacity !== undefined && o.opacity < 1) {
    m.alpha = o.opacity
    m.transparencyMode = PBRMaterial.MATERIAL_ALPHABLEND
  }
  if (o.additive) {
    m.alphaMode = 1 // ALPHA_ADD
    m.transparencyMode = PBRMaterial.MATERIAL_ALPHABLEND
  }
  if (o.depthWrite === false) m.disableDepthWrite = true
  return m
}

function create(scene: Scene) {
  const s = (name: string, color: string, roughness = 0.7, metalness = 0, o: MatOptions = {}) => std(scene, name, color, roughness, metalness, o)
  const panel = (base: string, joint: string) =>
    canvasTexture(scene, 256, 256, (g) => {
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
  const louver = canvasTexture(scene, 64, 64, (g) => {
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
  const strata = canvasTexture(scene, 512, 256, (g) => {
    g.fillStyle = '#7a6248'
    g.fillRect(0, 0, 512, 256)
    for (let i = 0; i < 2600; i++) {
      const y = Math.random() * 256
      g.fillStyle = ['rgba(60,44,30,.25)', 'rgba(150,124,92,.22)', 'rgba(40,32,24,.2)'][i % 3]
      g.fillRect(Math.random() * 512, y, 4 + Math.random() * 40, 1 + Math.random() * 3)
    }
  })
  const paving = canvasTexture(scene, 256, 256, (g) => {
    g.fillStyle = '#b4b3ad'
    g.fillRect(0, 0, 256, 256)
    for (let y = 0; y < 8; y++)
      for (let x = 0; x < 4; x++) {
        const v = 168 + Math.floor(Math.random() * 20)
        g.fillStyle = `rgb(${v},${v - 1},${v - 6})`
        g.fillRect(x * 64 + (y % 2) * 32 + 1, y * 32 + 1, 62, 30)
        if (y % 2) g.fillRect(x * 64 - 32 + 1, y * 32 + 1, 62, 30)
      }
  })
  const noise = (base: string, amount: number) => noiseTexture(scene, base, amount)
  return {
    concrete: s('concrete', '#ffffff', 0.92, 0, { map: noise('#b9bab6', 0.1), size: 6 }),
    paving: s('paving', '#ffffff', 0.9, 0, { map: paving, size: 2.4 }),
    facade: s('facade', '#ffffff', 0.55, 0.15, { map: panel('#dfe2e3', '#a9afb3'), size: 2.7 }),
    facadeDark: s('facadeDark', '#ffffff', 0.5, 0.3, { map: panel('#7d8a94', '#4d5862'), size: 2.7 }),
    louver: s('louver', '#ffffff', 0.5, 0.4, { map: louver, size: 0.8 }),
    glass: s('glass', '#4f7488', 0.07, 0.7),
    clearGlass: s('clearGlass', '#bfe0ec', 0.05, 0.1, { opacity: 0.28, depthWrite: false }),
    steel: s('steel', '#b4babe', 0.38, 0.65),
    darkSteel: s('darkSteel', '#626c74', 0.5, 0.3),
    white: s('white', '#e9ebec', 0.45, 0.05),
    gray: s('gray', '#9ca3a8', 0.55, 0.1),
    black: s('black', '#191b1e', 0.6, 0.15),
    /** 랙 상판과 열 끝 옆판 */
    rackTop: s('rackTop', '#3b4148', 0.42, 0.35),
    partition: s('partition', '#8fb8d2', 0.04, 0.1, { opacity: 0.3, depthWrite: false }),
    /** 열 끝 옆판의 푸른 조명 띠 */
    strip: basic(scene, 'strip', '#2f8dff'),
    /** 배관 식별색: 냉수 공급, 냉수 환수, 냉각수, 소화, 가스·연료 */
    supply: s('supply', '#1767c4', 0.35, 0.1),
    ret: s('ret', '#6db4e4', 0.35, 0.1),
    condenser: s('condenser', '#2f8f5b', 0.35, 0.1),
    fire: s('fire', '#c2291f', 0.35, 0.1),
    fuel: s('fuel', '#e0a51b', 0.4, 0.1),
    copper: s('copper', '#b66a35', 0.35, 0.6),
    fiber: s('fiber', '#e8b21e', 0.6),
    cableDark: s('cableDark', '#2b2f33', 0.8),
    cableBlue: s('cableBlue', '#2b6cb0', 0.7),
    grass: s('grass', '#ffffff', 1, 0, { map: noise('#6f8f4c', 0.22), size: 14 }),
    asphalt: s('asphalt', '#ffffff', 0.95, 0, { map: noise('#5a5e62', 0.07), size: 9 }),
    gravel: s('gravel', '#ffffff', 1, 0, { map: noise('#a8a297', 0.3), size: 3 }),
    marking: s('marking', '#eef0ee', 0.8),
    soil: s('soil', '#ffffff', 1, 0, { map: strata, size: 9 }),
    epoxy: s('epoxy', '#ffffff', 0.28, 0.02, { map: noise('#8fa39b', 0.05), size: 8 }),
    vinyl: s('vinyl', '#ffffff', 0.4, 0, { map: noise('#98a3a9', 0.05), size: 5 }),
    carpet: s('carpet', '#ffffff', 0.95, 0, { map: noise('#74879a', 0.09), size: 4 }),
    wood: s('wood', '#c49a68', 0.6),
    wall: s('wall', '#d3d7d8', 0.85),
    wallCut: s('wallCut', '#59626a', 0.8),
    led: basic(scene, 'led', '#ffffff'),
  }
}
export type MatName = keyof ReturnType<typeof create>
export const materials = perScene(create)
/** 빛을 내는 것처럼 번지게 그릴 재질 */
export const GLOWING: MatName[] = ['strip', 'led']

/** 인스턴스마다 색이 다른 메시처럼 제 재질 그대로 빛 번짐을 그릴 메시 */
export function ownGlow(m: AbstractMesh) {
  m.metadata = { ...m.metadata, ownGlow: true }
  ;(m.getScene().getGlowLayerByName('glow') as GlowLayer | null)?.referenceMeshToUseItsOwnMaterial(m)
  return m
}
