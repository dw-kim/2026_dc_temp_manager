/** 카메라, 조명, 후처리 */
import { OrbitControls } from '@react-three/drei'
import { useFrame, useThree } from '@react-three/fiber'
import { N8AOPass } from 'n8ao'
import { useEffect, useImperativeHandle, useMemo, useRef, type ElementRef, type Ref } from 'react'
import * as THREE from 'three'
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js'
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js'
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js'
import { SMAAPass } from 'three/examples/jsm/postprocessing/SMAAPass.js'
import { DZ, ROOM, ROWS } from '../model/layout'
import { useApp } from '../store'
import { CUT_TOP, cutActive, raiseCutaway, setCutaway } from './cutaway'

/** 잘라낸 랙을 다시 보여주기 전에 카메라 이동(1.3초)을 기다리는 시간과, 바닥부터 다 차오르는 데 걸리는 시간(초) */
const REVEAL_WAIT = 1.3
const REVEAL_TIME = 1.6
import { HALL_TURN, isInside, poseFor, rackPose, toLocal, toWorld, type Angle, type Place, type Pose } from './world'

export interface CameraHandle {
  zoom(k: number): void
  look(to: Pose): void
}

export function CameraRig({ place, angle, nonce, focus, pose, ref }: {
  place: Place
  angle: Angle
  nonce: number
  /** 고른 랙을 가운데 두고 본다 */
  focus: boolean
  /** 정해 둔 시점(문을 연 분전반 등). 있으면 장소·방향보다 앞선다. */
  pose?: Pose | null
  ref: Ref<CameraHandle>
}) {
  const hall = useApp((s) => s.hall)
  const rack = useApp((s) => s.rack)
  const gl = useThree((s) => s.gl)
  const camera = useThree((s) => s.camera) as THREE.PerspectiveCamera
  const aspect = useThree((s) => s.size.width / s.size.height)
  const controls = useRef<ElementRef<typeof OrbitControls>>(null)
  const move = useRef<{ k: number; p0: THREE.Vector3; t0: THREE.Vector3; f0: number; to: Pose } | null>(null)
  const first = useRef(true)
  const inside = isInside(place)

  const start = (to: Pose) => {
    move.current = { k: 0, p0: camera.position.clone(), t0: controls.current!.target.clone(), f0: camera.fov, to }
    if (first.current || matchMedia('(prefers-reduced-motion: reduce)').matches) move.current.k = 1
    first.current = false
  }
  useEffect(() => {
    // 시점 이동은 이 한 곳에서 정한다. 3D 장면은 화면과 따로 반영되므로 바깥에서 옮기면 이 이동에 덮인다.
    const to = pose ? { ...pose } : focus ? rackPose(place, hall, rack) : poseFor(place, angle, hall, useApp.getState().rack)
    // 세로로 긴 화면에서도 좌우가 잘리지 않게 물러난다
    if (!inside && aspect < 1.5) to.p = to.p.map((v, i) => to.t[i] + ((v - to.t[i]) * 1.5) / aspect) as Pose['p']
    start(to)
    // 창 크기를 바꿀 때마다 시점이 되돌아가지 않도록 aspect는 넣지 않는다
    // focus와 rack이 바뀐 것만으로는 옮기지 않는다. 옮길 때는 nonce를 올린다.
  }, [place, angle, nonce, hall, camera, pose])
  /**
   * 잘라낸 앞줄을 다시 보여주는 진행(초). 음수면 아직 기다리는 중이다.
   * 랙을 보다가 홀 안의 다른 곳(분전반 등)으로 옮길 때 잘린 랙이 한꺼번에 나타나 이동하는 카메라를 가리지 않도록,
   * 카메라가 도착할 때까지 기다렸다가 바닥에서부터 천천히 차오르게 한다.
   */
  const reveal = useRef<number | null>(null)
  useEffect(() => {
    gl.localClippingEnabled = true
    if (focus && place === 'hall') {
      reveal.current = null
      setCutaway({ hall, rack })
    } else if (place === 'hall' && cutActive() && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
      reveal.current = -REVEAL_WAIT
    } else {
      reveal.current = null
      setCutaway(null)
    }
  }, [gl, focus, place, hall, rack])
  useEffect(() => () => setCutaway(null), [])
  useImperativeHandle(ref, () => ({
    look: start,
    zoom(k) {
      const t = controls.current!.target
      const p = t.clone().addScaledVector(camera.position.clone().sub(t), k)
      start({ p: p.toArray(), t: t.toArray(), fov: camera.fov })
    },
  }))
  useFrame((_, dt) => {
    const t = controls.current!.target
    // 가까이서는 앞이 잘리지 않고 멀리서는 깊이가 정밀하도록 근평면을 거리에 맞춘다
    const near = THREE.MathUtils.clamp(camera.position.distanceTo(t) * 0.02, 0.05, 1.5)
    if (Math.abs(near - camera.near) > camera.near * 0.2) {
      camera.near = near
      camera.updateProjectionMatrix()
    }
    if (reveal.current !== null) {
      reveal.current += dt
      if (reveal.current > 0) raiseCutaway((reveal.current / REVEAL_TIME) * CUT_TOP)
      if (!cutActive()) reveal.current = null
    }
    const m = move.current
    if (!m) return
    m.k = Math.min(1, m.k + dt / 1.3)
    const e = m.k * m.k * (3 - 2 * m.k)
    camera.position.lerpVectors(m.p0, new THREE.Vector3(...m.to.p), e)
    t.lerpVectors(m.t0, new THREE.Vector3(...m.to.t), e)
    camera.fov = m.f0 + (m.to.fov - m.f0) * e
    camera.updateProjectionMatrix()
    controls.current!.update()
    if (m.k === 1) move.current = null
  })
  return (
    <OrbitControls
      ref={controls}
      makeDefault
      maxPolarAngle={inside ? Math.PI / 2 + 0.25 : Math.PI / 2 - 0.04}
      minDistance={0.5}
      maxDistance={450}
      onStart={() => (move.current = null)}
    />
  )
}

/** 장소별 햇빛 그림자 범위(반지름, m) */
const SPAN: Record<Place, number> = { site: 140, office: 84, plant: 44, power: 44, floor: 84, area: 68, hall: 24, aisle: 1, hot: 1 }

export function Lights({ place }: { place: Place }) {
  const hall = useApp((s) => s.hall)
  const gl = useThree((s) => s.gl)
  const scene = useThree((s) => s.scene)
  const sun = useRef<THREE.DirectionalLight>(null)
  const lamps = useRef<THREE.Group>(null)
  const inside = isInside(place)

  useEffect(() => {
    const pmrem = new THREE.PMREMGenerator(gl)
    const env = pmrem.fromScene(new RoomEnvironment(), 0.04)
    scene.environment = env.texture
    return () => {
      scene.environment = null
      env.dispose()
      pmrem.dispose()
    }
  }, [gl, scene])

  useEffect(() => {
    scene.environmentIntensity = inside ? 0.5 : 0.42
    const c = poseFor(place, 'iso', hall, 0).t
    const l = sun.current!
    l.target.position.set(c[0], c[1], c[2])
    l.target.updateMatrixWorld()
    const far = place === 'site' ? 1.8 : 1
    l.position.set(c[0] - 70 * far, c[1] + 115 * far, c[2] + 48 * far)
    const s = SPAN[place]
    Object.assign(l.shadow.camera, { left: -s, right: s, top: s, bottom: -s, near: 20, far: 260 * far })
    l.shadow.camera.updateProjectionMatrix()
    l.shadow.autoUpdate = false
    l.shadow.needsUpdate = true
  }, [place, hall, inside, scene])
  // 고정된 물체뿐이라 장소가 바뀐 직후에만 그림자를 다시 그린다
  const frames = useRef(0)
  useEffect(() => {
    frames.current = 4
  })
  useFrame(({ camera }) => {
    if (frames.current > 0) {
      frames.current--
      sun.current!.shadow.needsUpdate = true
    }
    if (!inside) return
    // 실내등은 카메라가 있는 통로를 따라다닌다
    const eye = toLocal(hall, camera.position.toArray())[2]
    const aisles = ROWS.slice(1).map((r) => (r.z - 1) * DZ)
    const z = aisles.reduce((a, b) => (Math.abs(b - eye) < Math.abs(a - eye) ? b : a))
    lamps.current!.position.set(...toWorld(hall, [ROOM.w / 2, ROOM.h - 0.45, z]))
  })
  return (
    <>
      <hemisphereLight args={inside ? ['#f4f8ff', '#8a8f93', 0.9] : ['#dcebfa', '#8b8674', 0.75]} />
      <directionalLight ref={sun} castShadow intensity={inside ? 0 : 2.7} color="#fff3e0" shadow-mapSize={[4096, 4096]} shadow-bias={-0.0004} shadow-normalBias={0.05} />
      <group ref={lamps} rotation-y={HALL_TURN}>
        {[-6, -2, 2, 6].map((x) => (
          <pointLight key={x} position={[x, 0, 0]} intensity={inside ? 4.2 : 0} distance={9} decay={1.7} color="#f2f6ff" />
        ))}
      </group>
    </>
  )
}

/** 음영(AO) → 톤매핑 → 계단현상 제거. 화면 그리기를 직접 맡는다. */
export function Effects({ place }: { place: Place }) {
  const gl = useThree((s) => s.gl)
  const scene = useThree((s) => s.scene)
  const camera = useThree((s) => s.camera)
  const size = useThree((s) => s.size)
  const dpr = useThree((s) => s.viewport.dpr)
  const { composer, ao } = useMemo(() => {
    const composer = new EffectComposer(gl)
    const ao = new N8AOPass(scene, camera, 1, 1)
    ao.configuration.gammaCorrection = false
    ao.configuration.halfRes = true
    ao.configuration.color = new THREE.Color('#1b2430')
    ao.setQualityMode('Medium')
    composer.addPass(ao)
    composer.addPass(new OutputPass())
    composer.addPass(new SMAAPass())
    return { composer, ao }
  }, [gl, scene, camera])
  useEffect(() => {
    composer.setPixelRatio(dpr)
    composer.setSize(size.width, size.height)
  }, [composer, size, dpr])
  useEffect(() => () => composer.dispose(), [composer])
  useEffect(() => {
    const [radius, intensity] = { site: [3.2, 2.6], office: [1, 2.4], plant: [1.4, 2.8], power: [1.4, 2.8], floor: [1.4, 2.4], area: [1.4, 2.4], hall: [1, 2.4], aisle: [0.5, 2.4], hot: [0.5, 2.4] }[place]
    Object.assign(ao.configuration, { aoRadius: radius, intensity, distanceFalloff: 1 })
  }, [ao, place])
  useFrame((_, dt) => composer.render(dt), 1)
  return null
}
