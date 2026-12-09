/** 카메라, 조명, 환경광, 후처리 */
import {
  Color3, Constants, DefaultRenderingPipeline, DirectionalLight, GlowLayer, HDRFiltering, HemisphericLight, ImageProcessingConfiguration, Light, Mesh,
  MeshBuilder, PBRMaterial, PointLight, ReflectionProbe, RenderTargetTexture, SSAO2RenderingPipeline, ShadowGenerator, TransformNode, Vector3, type AbstractMesh, type Scene,
} from './babylon'
import { useEffect, useImperativeHandle, useRef, type Ref } from 'react'
import { DZ, ROOM, ROWS } from '../model/layout'
import { useApp } from '../store'
import { shadowsOf } from './batch'
import { setCutaway } from './cutaway'
import { useFrame, useStage } from './engine'
import { GLOWING, materials } from './materials'
import { HALL_TURN, isInside, poseFor, rackPose, toLocal, toWorld, type Angle, type Place, type Pose } from './world'

export interface CameraHandle {
  zoom(k: number): void
  look(to: Pose): void
}

const DEG = Math.PI / 180

export function CameraRig({ place, angle, nonce, focus, ref }: {
  place: Place
  angle: Angle
  nonce: number
  /** 고른 랙을 가운데 두고 본다 */
  focus: boolean
  ref: Ref<CameraHandle>
}) {
  const hall = useApp((s) => s.hall)
  const rack = useApp((s) => s.rack)
  const { camera, engine, canvas } = useStage()
  const move = useRef<{ k: number; p0: Vector3; t0: Vector3; f0: number; to: Pose } | null>(null)
  const first = useRef(true)
  const inside = isInside(place)

  const start = (to: Pose) => {
    move.current = { k: 0, p0: camera.position.clone(), t0: camera.target.clone(), f0: camera.fov / DEG, to }
    if (first.current || matchMedia('(prefers-reduced-motion: reduce)').matches) move.current.k = 1
    first.current = false
  }
  useEffect(() => {
    const to = focus ? rackPose(place, hall, rack) : poseFor(place, angle, hall, useApp.getState().rack)
    // 세로로 긴 화면에서도 좌우가 잘리지 않게 물러난다
    const aspect = engine.getAspectRatio(camera)
    if (!inside && aspect < 1.5) to.p = to.p.map((v, i) => to.t[i] + ((v - to.t[i]) * 1.5) / aspect) as Pose['p']
    start(to)
    // 창 크기를 바꿀 때마다 시점이 되돌아가지 않도록 화면비는 넣지 않는다
    // focus와 rack이 바뀐 것만으로는 옮기지 않는다. 옮길 때는 nonce를 올린다.
  }, [place, angle, nonce, hall, camera])
  useEffect(() => {
    setCutaway(focus && place === 'hall' ? { hall, rack } : null)
    return () => setCutaway(null)
  }, [focus, place, hall, rack])
  useEffect(() => {
    camera.upperBetaLimit = inside ? Math.PI / 2 + 0.25 : Math.PI / 2 - 0.04
    camera.lowerRadiusLimit = 0.5
    camera.upperRadiusLimit = 450
  }, [camera, inside])
  // 사용자가 직접 돌리거나 확대하면 진행 중인 이동을 멈춘다
  useEffect(() => {
    const stop = () => (move.current = null)
    canvas.addEventListener('pointerdown', stop)
    canvas.addEventListener('wheel', stop, { passive: true })
    return () => {
      canvas.removeEventListener('pointerdown', stop)
      canvas.removeEventListener('wheel', stop)
    }
  }, [canvas])
  useImperativeHandle(ref, () => ({
    look: start,
    zoom(k) {
      const t = camera.target
      const p = t.add(camera.position.subtract(t).scale(k))
      start({ p: [p.x, p.y, p.z], t: [t.x, t.y, t.z], fov: camera.fov / DEG })
    },
  }))
  useFrame((dt) => {
    // 가까이서는 앞이 잘리지 않고 멀리서는 깊이가 정밀하도록 근평면을 거리에 맞춘다
    camera.minZ = Math.min(1.5, Math.max(0.05, camera.radius * 0.02))
    const m = move.current
    if (!m) return
    m.k = Math.min(1, m.k + dt / 1.3)
    const e = m.k * m.k * (3 - 2 * m.k)
    const t = Vector3.Lerp(m.t0, new Vector3(...m.to.t), e)
    const p = Vector3.Lerp(m.p0, new Vector3(...m.to.p), e)
    camera.inertialAlphaOffset = camera.inertialBetaOffset = camera.inertialRadiusOffset = 0
    camera.inertialPanningX = camera.inertialPanningY = 0
    camera.setTarget(t)
    camera.setPosition(p)
    camera.fov = (m.f0 + (m.to.fov - m.f0) * e) * DEG
    if (m.k === 1) move.current = null
  })
  return null
}

/** 장소별 햇빛 그림자 범위(반지름, m) */
const SPAN: Record<Place, number> = { site: 140, office: 84, plant: 44, power: 44, floor: 84, area: 68, hall: 24, aisle: 1, hot: 1 }
const lin = (hex: string) => Color3.FromHexString(hex).toLinearSpace()

/**
 * 밝은 조명판이 달린 방을 한 번 찍어 환경광으로 쓴다. 외부 HDR 파일 없이 금속과 유리에 비칠 주변을 만든다.
 * 찍은 뒤 거칠기별로 미리 흐려 두어 매 프레임 계산하지 않는다.
 */
const AWAY = -6000
function makeEnvironment(scene: Scene) {
  const room: Mesh[] = []
  const panel = (w: number, h: number, d: number, at: [number, number, number], color: string, k: number) => {
    const m = MeshBuilder.CreateBox('env', { width: w, height: h, depth: d, sideOrientation: Mesh.DOUBLESIDE }, scene)
    // 화면 카메라가 닿지 않는 먼 곳에 두고 환경광만 찍는다
    m.position.set(at[0], at[1] + AWAY, at[2])
    const mat = new PBRMaterial('env', scene)
    mat.unlit = true
    mat.albedoColor = lin(color).scale(k)
    m.material = mat
    m.isPickable = false
    room.push(m)
  }
  panel(30, 18, 30, [0, 6, 0], '#7f8790', 1)
  panel(30, 0.2, 30, [0, -2.9, 0], '#5d6064', 1)
  panel(4, 0.2, 10, [-6, 14.9, 0], '#ffffff', 14)
  panel(4, 0.2, 10, [6, 14.9, 0], '#ffffff', 10)
  panel(0.2, 6, 10, [-14.9, 6, 0], '#ffffff', 6)
  panel(0.2, 6, 14, [14.9, 6, -4], '#fff2e0', 8)
  panel(14, 6, 0.2, [0, 8, 14.9], '#eef6ff', 5)
  const probe = new ReflectionProbe('env', 256, scene, true, true, true)
  probe.position.set(0, AWAY + 4, 0)
  probe.renderList!.push(...room)
  probe.refreshRate = 0
  const tex = probe.cubeTexture
  let gone = false
  // 방 재질이 준비되면 한 번만 찍고 방은 치운다
  const shoot = () => {
    if (gone) return
    if (!room.every((m) => m.isReady(true))) return void setTimeout(shoot, 50)
    tex.render()
    for (const m of room) m.setEnabled(false)
    new HDRFiltering(scene.getEngine(), { quality: Constants.TEXTURE_FILTERING_QUALITY_HIGH }).prefilter(tex).then(() => {
      if (!gone) scene.environmentTexture = tex
    })
  }
  shoot()
  return () => {
    gone = true
    if (scene.environmentTexture === tex) scene.environmentTexture = null
    probe.dispose()
    for (const m of room) {
      m.material?.dispose()
      m.dispose()
    }
  }
}

export function Lights({ place }: { place: Place }) {
  const hall = useApp((s) => s.hall)
  const { scene } = useStage()
  const inside = isInside(place)
  const parts = useRef<{ hemi: HemisphericLight; sun: DirectionalLight; shadow: ShadowGenerator; lamps: TransformNode; points: PointLight[] } | null>(null)

  useEffect(() => {
    const undo = makeEnvironment(scene)
    const hemi = new HemisphericLight('sky', new Vector3(0, 1, 0), scene)
    const sun = new DirectionalLight('sun', new Vector3(-1, -1, -1), scene)
    sun.autoUpdateExtends = false
    const shadow = new ShadowGenerator(4096, sun)
    shadow.usePercentageCloserFiltering = true
    shadow.filteringQuality = ShadowGenerator.QUALITY_MEDIUM
    shadow.bias = 0.0006
    shadow.normalBias = 0.04
    // 고정된 물체뿐이라 장소가 바뀌거나 물체가 늘 때만 그림자를 다시 그린다
    const map = shadow.getShadowMap()!
    map.refreshRate = RenderTargetTexture.REFRESHRATE_RENDER_ONCE
    const casters = shadowsOf(scene)
    const refresh = () => map.resetRefreshCounter()
    casters.add = (m: AbstractMesh) => {
      shadow.addShadowCaster(m, false)
      refresh()
    }
    casters.remove = (m: AbstractMesh) => {
      shadow.removeShadowCaster(m, false)
      refresh()
    }
    for (const m of casters.casters) shadow.addShadowCaster(m, false)
    const lamps = new TransformNode('lamps', scene)
    lamps.rotation.y = HALL_TURN
    const points = [-6, -2, 2, 6].map((x) => {
      const l = new PointLight('lamp', new Vector3(x, 0, 0), scene)
      l.parent = lamps
      l.range = 9
      l.falloffType = Light.FALLOFF_GLTF
      l.diffuse = lin('#f2f6ff')
      l.specular = l.diffuse
      return l
    })
    parts.current = { hemi, sun, shadow, lamps, points }
    return () => {
      casters.add = casters.remove = undefined
      for (const p of points) p.dispose()
      lamps.dispose()
      shadow.dispose()
      sun.dispose()
      hemi.dispose()
      undo()
      parts.current = null
    }
  }, [scene])

  useEffect(() => {
    const { hemi, sun, shadow, points } = parts.current!
    // three.js의 물리 단위 조명(π로 나눈 밝기)과 맞춘 값
    scene.environmentIntensity = inside ? 0.55 : 0.45
    hemi.intensity = inside ? 0.42 : 0.36
    hemi.diffuse = lin(inside ? '#f4f8ff' : '#dcebfa')
    hemi.groundColor = lin(inside ? '#8a8f93' : '#8b8674')
    hemi.specular = Color3.Black()
    sun.intensity = inside ? 0 : 1.15
    sun.diffuse = lin('#fff3e0')
    sun.shadowEnabled = !inside
    for (const p of points) p.intensity = inside ? 1.6 : 0
    for (const p of points) p.setEnabled(inside)
    const c = poseFor(place, 'iso', hall, 0).t
    const far = place === 'site' ? 1.8 : 1
    sun.position.set(c[0] - 70 * far, c[1] + 115 * far, c[2] + 48 * far)
    sun.direction = new Vector3(c[0], c[1], c[2]).subtract(sun.position).normalize()
    const s = SPAN[place]
    Object.assign(sun, { orthoLeft: -s, orthoRight: s, orthoTop: s, orthoBottom: -s, shadowMinZ: 20, shadowMaxZ: 260 * far })
    shadow.getShadowMap()!.resetRefreshCounter()
  }, [scene, place, hall, inside])

  useFrame((_, __, { camera }) => {
    const p = parts.current
    if (!p || !inside) return
    // 실내등은 카메라가 있는 통로를 따라다닌다
    const eye = toLocal(hall, [camera.position.x, camera.position.y, camera.position.z])[2]
    const aisles = ROWS.slice(1).map((r) => (r.z - 1) * DZ)
    const z = aisles.reduce((a, b) => (Math.abs(b - eye) < Math.abs(a - eye) ? b : a))
    p.lamps.position.set(...toWorld(hall, [ROOM.w / 2, ROOM.h - 0.45, z]))
  })
  return null
}

/**
 * 음영(SSAO) → 톤매핑 → 계단현상 제거(MSAA)와, 표시등·조명 띠가 번져 보이는 빛 번짐.
 * 빛 번짐은 three.js 버전에는 없던 Babylon 기본 기능이다.
 */
export function Effects({ place }: { place: Place }) {
  const { scene, camera } = useStage()
  const ao = useRef<SSAO2RenderingPipeline | null>(null)
  useEffect(() => {
    const ssao = new SSAO2RenderingPipeline('ssao', scene, { ssaoRatio: 0.5, blurRatio: 1 }, [camera], false, Constants.TEXTURETYPE_HALF_FLOAT)
    ssao.samples = 16
    ssao.expensiveBlur = true
    ssao.maxZ = 400
    const pipe = new DefaultRenderingPipeline('post', true, scene, [camera])
    pipe.samples = 4
    pipe.fxaaEnabled = false
    pipe.imageProcessingEnabled = true
    pipe.imageProcessing.toneMappingEnabled = true
    pipe.imageProcessing.toneMappingType = ImageProcessingConfiguration.TONEMAPPING_KHR_PBR_NEUTRAL
    pipe.imageProcessing.exposure = 1.05
    const glow = new GlowLayer('glow', scene, { mainTextureRatio: 0.5, blurKernelSize: 24 })
    glow.intensity = 0.55
    // 표시등처럼 빛나야 하는 메시만 제 재질로 번지게 그리고 나머지는 가리개로만 쓴다
    const m = materials(scene)
    const shine = new Set(GLOWING.map((k) => m[k]))
    glow.customEmissiveColorSelector = (mesh, _sub, mat, out) => {
      if (mesh.metadata?.glow || shine.has(mat as PBRMaterial)) {
        const c = (mat as PBRMaterial).albedoColor
        out.set(c.r, c.g, c.b, 1)
      } else out.set(0, 0, 0, 0)
    }
    for (const mesh of scene.meshes) if (mesh.metadata?.ownGlow) glow.referenceMeshToUseItsOwnMaterial(mesh)
    ao.current = ssao
    return () => {
      glow.dispose()
      pipe.dispose()
      ssao.dispose()
      ao.current = null
    }
  }, [scene, camera])
  useEffect(() => {
    const [radius, strength] = { site: [3.2, 1.6], office: [1, 1.4], plant: [1.4, 1.7], power: [1.4, 1.7], floor: [1.4, 1.4], area: [1.4, 1.4], hall: [1, 1.4], aisle: [0.5, 1.3], hot: [0.5, 1.3] }[place]
    const s = ao.current!
    s.radius = radius
    s.totalStrength = strength
    s.base = 0.1
  }, [place])
  return null
}
