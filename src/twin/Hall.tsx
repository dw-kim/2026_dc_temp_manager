/** 전산홀 하나. 모든 좌표는 홀 안쪽 기준(이중마루 윗면이 y=0)이다. */
import { useFrame, type ThreeEvent } from '@react-three/fiber'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import * as THREE from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { CATALOG, RACK_U, type Device } from '../model/equipment'
import { BLOCK, BLOCK_X0, COLD_AISLES, CRACS, DX, DY, DZ, HALLS_PER_AREA, LIMITS, NR, NX, NZ, RACKS, RACK_LEVELS, ROOM, ROWS, TILES } from '../model/layout'
import { useApp } from '../store'
import { EQUIP, inletStatus } from '../ui/format'
import { addedBox, deviceAt, useAdded } from './added'
import { Airflow, usePace } from './Airflow'
import { Batch, Batched, once } from './batch'
import { cuttable, isCut } from './cutaway'
import { HeatVolume, Slice, type SliceMode } from './HeatVolume'
import { materials } from './materials'
import { Panels, rackDead, useBreakers } from './Panels'
import { reflective } from './Mirror'
import { SelectedRack } from './Selected'
import { CABLE_VARIANTS, FACES, LABELS, createCableAtlas, createColormap, createFaceAtlas, createFloorTexture, createLabelAtlas, createRackMap, createRoofAtlas, createTextTexture, fillRackMap } from './textures'
import { CUT } from './walls'
import { AREA_L, HALL_TURN, PLENUM_H, isInside, toLocal, toWorld, type Place } from './world'

export type Look = 'real' | 'thermal' | 'alert'
export interface Layers {
  airflow: boolean
  heat: boolean
  /** 이중마루를 반투명하게 해서 바닥 아래 급기를 보여준다 */
  underfloor: boolean
  overhead: boolean
  look: Look
  slice: SliceMode
  slicePos: number
}

const RACK_H = RACK_LEVELS * DY
const ROW_LEN = (BLOCK_X0[BLOCK_X0.length - 1] + BLOCK - BLOCK_X0[0]) * DX
const ROW_CX = BLOCK_X0[0] * DX + ROW_LEN / 2
const mid = (z: number) => (z + 1) * DZ
/** 문틀이 튀어나온 깊이. 장비 전면은 그만큼 안쪽에 있다. */
const LIP = 0.045

const assets = once(() => ({
  faces: createFaceAtlas(),
  cables: createCableAtlas(),
  map: createColormap(),
  labels: createLabelAtlas(),
  roofs: createRoofAtlas(),
  cracLabels: CRACS.map((c) => createTextTexture(c.id)),
}))

// ── 랙 전면·후면: 물리 재질 위에 장비 그림과 열화상을 입힌다 ──────────
const FRAG_HEAD = /* glsl */ `
  uniform sampler2D uFaces, uCables, uRack, uMap;
  uniform float uMode, uMin, uMax, uRear, uTime, uDrawer;
  varying vec2 vFace;
  varying float vRack, vAlert, vDead;
  vec4 cellAt(float u) {
    return texelFetch(uRack, ivec2(int(vRack + 0.5), int(clamp(u, 0.0, ${RACK_U - 1}.0))), 0);
  }
`
const FRAG_COLOR = /* glsl */ `
  float u = vFace.y * ${RACK_U}.0;
  vec4 cell = cellAt(floor(u));
  // 종류별 그림에서 이 U에 해당하는 부분을 가져온다. 장비 경계에서 밉맵이 튀지 않도록 기울기를 직접 준다.
  float fx = (vFace.x - 0.055) / 0.89;
  vec2 fs = vec2(1.0 / (0.89 * ${FACES.cols}.0), ${RACK_U}.0 / ${FACES.maxU}.0);
  vec2 faceUv = vec2((cell.g + clamp(fx, 0.004, 0.996)) / ${FACES.cols}.0, (cell.b + fract(u)) / ${FACES.maxU}.0);
  vec3 base = textureGrad(uFaces, faceUv, dFdx(vFace) * fs, dFdy(vFace) * fs).rgb;
  if (fx < 0.0 || fx > 1.0) base = vec3(0.0086, 0.0097, 0.0116);
  // LED는 랙마다 다른 박자로 깜박인다. 전원이 끊긴 랙은 모두 꺼진다.
  float ledMask = smoothstep(0.35, 0.7, max(base.g, base.r) - base.b);
  // 전원이 끊긴 랙은 LED 자리를 꺼진 검은 점으로 바꾼다
  base = mix(base, vec3(0.008), ledMask * vDead);
  float led = ledMask * (1.0 - vDead);
  float beat = fract(sin(dot(vec3(floor(faceUv * 260.0), vRack), vec3(12.99, 78.23, 37.7))) * 43758.5);
  led *= 0.35 + 0.65 * step(0.35, fract(uTime * (0.4 + beat * 1.7) + beat));
  float variant = floor(mod(vRack + 0.5, ${CABLE_VARIANTS}.0));
  vec4 cable = texture2D(uCables, vec2((variant + vFace.x) / ${CABLE_VARIANTS}.0, vFace.y));
  base = mix(base, cable.rgb, cable.a * (1.0 - uDrawer));
  if (uRear > 0.5) base *= 0.6;

  // 장비 경계는 유지하면서 위아래로 열이 번지는 느낌을 섞는다
  float soft = 0.0, sw = 0.0;
  for (int i = -5; i <= 5; i++) {
    float k = exp(-float(i * i) / 9.0);
    soft += k * cellAt(floor(u) + float(i)).r;
    sw += k;
  }
  soft /= sw;
  float edge = smoothstep(0.0, 0.16, vFace.x) * smoothstep(0.0, 0.16, 1.0 - vFace.x);
  float temp = mix(soft - 2.5, mix(soft, cell.r, 0.72), edge);
  float tf = clamp((temp - uMin) / (uMax - uMin), 0.004, 0.996);
  vec3 heat = texture2D(uMap, vec2(tf, 0.5)).rgb;
  float lum = dot(base, vec3(0.3, 0.59, 0.11));
  float on = 0.94 * (uMode < 0.5 ? 0.0 : (uMode < 1.5 ? 1.0 : vAlert));
  vec3 thermal = heat * (0.42 + 2.6 * lum) + heat * smoothstep(0.6, 1.0, tf) * 0.35;
  // 실사에서는 장비가 검은 랙에 묻히지 않도록 푸른 기를 더해 밝힌다
  vec3 lit = uMode < 0.5 ? base * vec3(3.0, 3.5, 4.0) : base * 1.6;
  diffuseColor.rgb = min(lit, vec3(0.85)) * (1.0 - on);
  // 전원이 끊긴 랙은 장비가 어둡게 죽고 붉게 물든다
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.42, 0.03, 0.02) + base * 0.4, vDead);
`

interface FaceTextures {
  faces: THREE.Texture
  cables: THREE.Texture
  rack: THREE.Texture
  map: THREE.Texture
}
/** drawer: 앞으로 빼낸 장비 하나의 앞면. 랙에 늘어진 케이블은 그리지 않는다. */
function useFaceMaterial(tex: FaceTextures, rear: boolean, look: Look, drawer = false) {
  const { mat, uniforms } = useMemo(() => {
    const uniforms = {
      uFaces: { value: tex.faces }, uCables: { value: tex.cables }, uRack: { value: tex.rack }, uMap: { value: tex.map },
      uMode: { value: 1 }, uMin: { value: EQUIP.min }, uMax: { value: EQUIP.max }, uRear: { value: rear ? 1 : 0 }, uTime: { value: 0 }, uDrawer: { value: drawer ? 1 : 0 },
    }
    const mat = cuttable(new THREE.MeshStandardMaterial({ roughness: 0.5, metalness: 0.1 }))
    mat.onBeforeCompile = (s) => {
      Object.assign(s.uniforms, uniforms)
      s.vertexShader = s.vertexShader
        .replace('#include <common>', '#include <common>\nattribute float aRack, aAlert, aDead;\nvarying vec2 vFace;\nvarying float vRack, vAlert, vDead;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvFace = uv; vRack = aRack; vAlert = aAlert; vDead = aDead;')
      s.fragmentShader = s.fragmentShader
        .replace('#include <common>', `#include <common>\n${FRAG_HEAD}`)
        .replace('#include <color_fragment>', FRAG_COLOR)
        .replace(
          '#include <emissivemap_fragment>',
          // 전원이 끊긴 랙은 불빛 대신 천천히 맥동하는 붉은 빛만 낸다
          'vec3 glow = thermal * on + base * led * (1.0 - on) * 1.5 + (uMode < 0.5 ? lit * 0.16 : vec3(0.0));\ntotalEmissiveRadiance += mix(glow, vec3(0.5, 0.02, 0.01) * (0.55 + 0.45 * sin(uTime * 2.4)), vDead);',
        )
    }
    mat.customProgramCacheKey = () => 'rack-face'
    return { mat, uniforms }
  }, [tex, rear, drawer])
  useEffect(() => () => mat.dispose(), [mat])
  useFrame(({ clock }) => {
    uniforms.uTime.value = clock.elapsedTime
    uniforms.uMode.value = { real: 0, thermal: 1, alert: 2 }[look]
  })
  return mat
}

function RackFaces({ hall, rear, look, tex, dead }: { hall: number; rear: boolean; look: Look; tex: FaceTextures; dead: Uint8Array }) {
  const ref = useRef<THREE.InstancedMesh>(null)
  const alert = useMemo(() => new THREE.InstancedBufferAttribute(new Float32Array(NR), 1), [])
  const off = useMemo(() => new THREE.InstancedBufferAttribute(new Float32Array(NR), 1), [])
  const geo = useMemo(() => {
    const g = new THREE.PlaneGeometry(DX - 0.06, RACK_H - 0.1)
    g.setAttribute('aRack', new THREE.InstancedBufferAttribute(Float32Array.from({ length: NR }, (_, i) => i), 1))
    g.setAttribute('aAlert', alert)
    g.setAttribute('aDead', off)
    return g
  }, [alert, off])
  useEffect(() => {
    for (let r = 0; r < NR; r++) off.array[r] = dead[r]
    off.needsUpdate = true
  }, [dead, off])
  const mat = useFaceMaterial(tex, rear, look)
  useLayoutEffect(() => {
    const m = new THREE.Object3D()
    for (const r of RACKS) {
      const dir = rear ? -r.row.facing : r.row.facing
      m.position.set((r.x + 0.5) * DX, RACK_H / 2, mid(r.row.z) + dir * (DZ - LIP + 0.003))
      m.rotation.set(0, dir === 1 ? 0 : Math.PI, 0)
      m.updateMatrix()
      ref.current!.setMatrixAt(r.index, m.matrix)
    }
    ref.current!.instanceMatrix.needsUpdate = true
  }, [rear])
  const rackMax = useApp((s) => s.halls[hall].snap.rackMax)
  useEffect(() => {
    for (let r = 0; r < NR; r++) alert.array[r] = rackMax[r] > LIMITS.recHigh ? 1 : 0
    alert.needsUpdate = true
  }, [rackMax, alert])
  return <instancedMesh ref={ref} args={[geo, mat, NR]} frustumCulled={false} receiveShadow raycast={() => null} />
}

const box = (x: number, y: number, z: number, w: number, h: number, d: number) => new THREE.BoxGeometry(w, h, d).translate(x, y, z)
const rackGeometry = once(() => box(0, 0, 0, DX - 0.008, RACK_H, 2 * (DZ - LIP)))
/** 경첩이 원점인 문. 닫힌 상태에서 +x로 뻗고 바깥이 +z다. */
const doorGeometry = once(() => {
  const w = DX - 0.008
  const parts = [box(w - 0.045, 0, LIP / 2 + 0.008, 0.018, 0.22, 0.02)]
  for (const e of [0, 1]) {
    parts.push(box(0.014 + e * (w - 0.028), 0, 0, 0.028, RACK_H, LIP))
    parts.push(box(w / 2, (e ? 1 : -1) * (RACK_H / 2 - 0.028), 0, w, 0.056, LIP))
  }
  return mergeGeometries(parts)!
})
const paneGeometry = once(() => new THREE.PlaneGeometry(DX - 0.06, RACK_H - 0.1).translate((DX - 0.008) / 2, 0, 0.012))
/** 열화상 색이 흐려지지 않도록 반사만 살짝 보이는 유리 */
const paneMaterial = once(() => cuttable(new THREE.MeshStandardMaterial({ color: '#cfe3ee', roughness: 0.08, metalness: 0.2, transparent: true, opacity: 0.05, depthWrite: false, side: THREE.DoubleSide })))
const DOOR_OPEN = 1.95

/** 앞문과 뒷문. open인 랙의 문만 열리고, 다른 랙을 고르면 닫힌다. */
function RackDoors({ rear, open }: { rear: boolean; open: number }) {
  const frames = useRef<THREE.InstancedMesh>(null)
  const panes = useRef<THREE.InstancedMesh>(null)
  const swing = useMemo(() => new Float32Array(NR), [])
  const still = useMemo(() => matchMedia('(prefers-reduced-motion: reduce)').matches, [])
  const o = useMemo(() => new THREE.Object3D(), [])
  const place = (i: number) => {
    const r = RACKS[i]
    const dir = rear ? -r.row.facing : r.row.facing
    const k = swing[i]
    o.position.set((r.x + 0.5) * DX - dir * (DX / 2 - 0.004), RACK_H / 2, mid(r.row.z) + dir * (DZ - LIP / 2))
    o.rotation.y = (dir === 1 ? 0 : Math.PI) - DOOR_OPEN * k * k * (3 - 2 * k)
    o.updateMatrix()
    for (const m of [frames.current!, panes.current!]) {
      m.setMatrixAt(i, o.matrix)
      m.instanceMatrix.needsUpdate = true
    }
  }
  useLayoutEffect(() => RACKS.forEach((r) => place(r.index)), [rear])
  useFrame((_, dt) => {
    for (let i = 0; i < NR; i++) {
      const to = i === open ? 1 : 0
      if (swing[i] === to) continue
      const step = still ? 1 : Math.min(dt, 0.1) / 1.1
      swing[i] = to ? Math.min(1, swing[i] + step) : Math.max(0, swing[i] - step)
      place(i)
    }
  })
  return (
    <>
      <instancedMesh ref={frames} args={[doorGeometry(), materials().black, NR]} dispose={null} frustumCulled={false} receiveShadow raycast={() => null} />
      <instancedMesh ref={panes} args={[paneGeometry(), paneMaterial(), NR]} dispose={null} frustumCulled={false} raycast={() => null} />
    </>
  )
}
// ── 앞으로 빼낸 장비 ──────────────────────────────────────────
/** 빼내는 거리와 몸체 길이(m). 몸체 뒤쪽은 랙 안에 남아 빈 구멍이 보이지 않는다. */
const PULL = 0.26
const BODY = 0.7
/** 앞면 판에서 장비가 차지하는 폭. 셰이더의 fx와 같다. */
const FACE_W = (DX - 0.06) * 0.89

function Drawer({ device, rear, out, look, tex, alert, onClick, onGone }: {
  device: Device
  rear: boolean
  out: boolean
  look: Look
  tex: FaceTextures
  alert: boolean
  onClick(): void
  onGone(): void
}) {
  const ref = useRef<THREE.Group>(null)
  const k = useRef(0)
  const still = useMemo(() => matchMedia('(prefers-reduced-motion: reduce)').matches, [])
  const mat = useFaceMaterial(tex, rear, look, true)
  const { rack, type, u } = device
  const r = RACKS[rack]
  const dir = rear ? -r.row.facing : r.row.facing
  const { center: [x, y], h } = addedBox(device)
  const z0 = mid(r.row.z) + dir * (DZ - LIP + 0.006)
  const { face, body, edges } = useMemo(() => {
    // 랙 앞면 전체 그림에서 이 장비 부분만 잘라 쓴다
    const face = new THREE.PlaneGeometry(FACE_W, h - 0.004)
    const uv = face.attributes.uv
    for (let i = 0; i < uv.count; i++) uv.setXY(i, 0.055 + 0.89 * uv.getX(i), (u - 1 + 0.02 + uv.getY(i) * (CATALOG[type].u - 0.04)) / RACK_U)
    face.setAttribute('aRack', new THREE.Float32BufferAttribute(new Array(4).fill(rack), 1))
    face.setAttribute('aAlert', new THREE.Float32BufferAttribute(new Array(4).fill(alert ? 1 : 0), 1))
    const body = new THREE.BoxGeometry(FACE_W, h - 0.004, BODY).translate(0, 0, -BODY / 2 - 0.002)
    return { face, body, edges: new THREE.EdgesGeometry(face) }
  }, [h, rack, type, u, alert])
  useEffect(() => () => [face, body, edges].forEach((g) => g.dispose()), [face, body, edges])
  const move = () => {
    ref.current!.position.set(x, y, z0 + dir * PULL * k.current * k.current * (3 - 2 * k.current))
  }
  useLayoutEffect(move)
  useFrame((_, dt) => {
    const to = out ? 1 : 0
    if (k.current !== to) {
      const step = still ? 1 : Math.min(dt, 0.1) / 0.45
      k.current = out ? Math.min(1, k.current + step) : Math.max(0, k.current - step)
      move()
    }
    if (!out && k.current === 0) onGone()
  })
  return (
    <group ref={ref} rotation-y={dir === 1 ? 0 : Math.PI}>
      <mesh geometry={face} material={mat} raycast={() => null} />
      <mesh
        geometry={body}
        material={materials().gray}
        dispose={null}
        receiveShadow
        onClick={(e: ThreeEvent<MouseEvent>) => {
          if (e.delta > 4 || isCut(e.point)) return
          e.stopPropagation()
          onClick()
        }}
      />
      {/* 양옆 슬라이드 레일 */}
      {[-1, 1].map((e) => (
        <mesh key={e} material={materials().steel} dispose={null} position={[e * (FACE_W / 2 + 0.006), 0, -BODY / 2 - 0.02]} raycast={() => null}>
          <boxGeometry args={[0.01, 0.022, BODY]} />
        </mesh>
      ))}
      {out && (
        <lineSegments geometry={edges} position-z={0.003} raycast={() => null}>
          <lineBasicMaterial color="#4fd2f0" toneMapped={false} />
        </lineSegments>
      )}
    </group>
  )
}

/** 고른 장비는 나오고, 선택이 풀린 장비는 제자리로 들어간 뒤에 사라진다 */
function Drawers({ hall, id, rear, look, tex, onDevice }: { hall: number; id: string | null; rear: boolean; look: Look; tex: FaceTextures; onDevice(id: string): void }) {
  const snap = useApp((s) => s.halls[hall].snap)
  const [shown, setShown] = useState<{ id: string; rear: boolean }[]>([])
  useEffect(() => {
    if (id) setShown((l) => (l.some((d) => d.id === id && d.rear === rear) ? l : [...l, { id, rear }]))
  }, [id, rear])
  return shown.map((s) => {
    const device = snap.layout.devices.find((d) => d.id === s.id)
    return device && (
      <Drawer
        key={s.id + s.rear} device={device} rear={s.rear} out={s.id === id && s.rear === rear} look={look} tex={tex}
        alert={snap.rackMax[device.rack] > LIMITS.recHigh}
        onClick={() => onDevice(s.id)}
        onGone={() => setShown((l) => l.filter((d) => d !== s))}
      />
    )
  })
}

function RackBodies({ hall, selected, rear, inside, onPick, onDevice }: {
  hall: number
  selected: number
  /** 고른 랙의 뒷문이 열려 있는지 */
  rear: boolean
  /** 통로 안에서 보는 중인지 */
  inside: boolean
  onPick(hall: number, rack: number): void
  onDevice(id: string): void
}) {
  const ref = useRef<THREE.InstancedMesh>(null)
  useLayoutEffect(() => {
    const m = new THREE.Matrix4()
    for (const r of RACKS) ref.current!.setMatrixAt(r.index, m.makeTranslation((r.x + 0.5) * DX, RACK_H / 2, mid(r.row.z)))
    ref.current!.instanceMatrix.needsUpdate = true
    ref.current!.computeBoundingSphere()
  }, [])
  return (
    <>
      <instancedMesh
        ref={ref}
        args={[rackGeometry(), materials().black, NR]}
        dispose={null}
        castShadow
        receiveShadow
        onClick={(e: ThreeEvent<MouseEvent>) => {
          // 시점을 돌리려고 끈 경우는 선택으로 보지 않는다
          if (e.delta > 4 || e.instanceId === undefined || isCut(e.point)) return
          e.stopPropagation()
          // 문이 열린 랙은 열린 면의 장비를 고르고, 빈 자리나 옆면을 누르면 문을 닫는다
          if (e.instanceId === selected) {
            const { row } = RACKS[selected]
            const [, y, z] = toLocal(hall, e.point.toArray())
            const face = mid(row.z) + (rear ? -row.facing : row.facing) * (DZ - LIP)
            const d = Math.abs(z - face) < 0.01 && deviceAt(useApp.getState().halls[hall].snap.layout, selected, y)
            if (d) return onDevice(d.id)
          }
          onPick(hall, e.instanceId)
        }}
      />
      {selected >= 0 && <SelectedRack rack={selected} rear={rear} inside={inside} />}
    </>
  )
}

const stripGeometry = once(() => new THREE.BoxGeometry(0.014, RACK_H - 0.3, 0.008))
const STRIP_OFF = new THREE.Color('#1a1c1f')
const STRIP = { good: new THREE.Color('#2f8dff'), warning: new THREE.Color('#ffb020'), critical: new THREE.Color('#ff3b3b') }

/** 전원이 끊긴 랙 지붕 위의 붉은 경고판. 천천히 맥동해 멀리서도 눈에 띈다. */
function DeadTops({ dead }: { dead: Uint8Array }) {
  const ref = useRef<THREE.InstancedMesh>(null)
  const mat = useMemo(() => cuttable(new THREE.MeshBasicMaterial({ color: '#ff2a1f', transparent: true, opacity: 0.85, toneMapped: false })), [])
  const geo = useMemo(() => new THREE.BoxGeometry(DX - 0.05, 0.025, 2 * DZ - 0.1), [])
  useLayoutEffect(() => {
    if (!ref.current) return
    const m = new THREE.Matrix4()
    for (const r of RACKS) {
      m.makeTranslation((r.x + 0.5) * DX, RACK_H + 0.13 + 0.014, mid(r.row.z))
      if (!dead[r.index]) m.makeScale(0, 0, 0)
      ref.current.setMatrixAt(r.index, m)
    }
    ref.current.instanceMatrix.needsUpdate = true
  }, [dead])
  useFrame(({ clock }) => {
    mat.opacity = 0.55 + 0.4 * (0.5 + 0.5 * Math.sin(clock.elapsedTime * 2.4))
  })
  if (!dead.some((d) => d)) return null
  return <instancedMesh ref={ref} args={[geo, mat, NR]} frustumCulled={false} raycast={() => null} />
}

/** 문틀의 세로 표시등. 흡기온도가 정상이면 파랑, 권장 상한을 넘으면 노랑, 허용 상한을 넘으면 빨강 */
function RackStrips({ hall, open, dead }: { hall: number; open: number; dead: Uint8Array }) {
  const ref = useRef<THREE.InstancedMesh>(null)
  const rackMax = useApp((s) => s.halls[hall].snap.rackMax)
  const mat = useMemo(() => cuttable(new THREE.MeshBasicMaterial({ toneMapped: false })), [])
  useLayoutEffect(() => {
    const m = new THREE.Matrix4()
    for (const r of RACKS) {
      const f = r.row.facing
      m.makeTranslation((r.x + 0.5) * DX + f * (DX / 2 - 0.018), RACK_H / 2, mid(r.row.z) + f * (DZ + 0.003))
      // 문이 열린 랙은 표시등이 허공에 남지 않게 감춘다
      if (r.index === open) m.makeScale(0, 0, 0)
      ref.current!.setMatrixAt(r.index, m)
    }
    ref.current!.instanceMatrix.needsUpdate = true
  }, [open])
  useLayoutEffect(() => {
    // 전원이 끊긴 랙은 표시등도 꺼진다
    for (const r of RACKS) ref.current!.setColorAt(r.index, dead[r.index] ? STRIP_OFF : STRIP[inletStatus(rackMax[r.index])])
    ref.current!.instanceColor!.needsUpdate = true
  }, [rackMax, dead])
  return <instancedMesh ref={ref} args={[stripGeometry(), mat, NR]} dispose={null} frustumCulled={false} raycast={() => null} />
}

/** 랙 상판의 번호. 홀을 보는 기본 방향에서 바로 읽힌다. */
const roofGeometry = once(() =>
  mergeGeometries(RACKS.map((r) => {
    const g = new THREE.PlaneGeometry(0.4, 0.2).rotateX(-Math.PI / 2).translate((r.x + 0.5) * DX, ROOF_Y + 0.003, mid(r.row.z) + 0.02)
    const [c, v] = [r.index % LABELS.cols, r.row.index]
    const uv = g.attributes.uv
    for (let i = 0; i < uv.count; i++) uv.setXY(i, (c + uv.getX(i)) / LABELS.cols, 1 - (v + 1 - uv.getY(i)) / LABELS.rows)
    return g
  }))!,
)
const roofMaterial = once(() => cuttable(new THREE.MeshStandardMaterial({ map: assets().roofs, transparent: true, roughness: 0.6, depthWrite: false })))

/** 랙 위 이름표 */
const labelGeometry = once(() => {
  const pos: number[] = []
  const uvs: number[] = []
  const index: number[] = []
  const w = DX / 2 - 0.03
  for (const r of RACKS) {
    const z = mid(r.row.z) + r.row.facing * (DZ + 0.012)
    const cx = (r.x + 0.5) * DX
    const f = r.row.facing
    const [y0, y1] = [RACK_H + 0.005, RACK_H + 0.125]
    const base = pos.length / 3
    pos.push(cx - f * w, y0, z, cx + f * w, y0, z, cx + f * w, y1, z, cx - f * w, y1, z)
    const c = r.index % LABELS.cols
    const v = Math.floor(r.index / LABELS.cols)
    const [u0, u1] = [c / LABELS.cols, (c + 1) / LABELS.cols]
    const [v0, v1] = [1 - (v + 1) / LABELS.rows, 1 - v / LABELS.rows]
    uvs.push(u0, v0, u1, v0, u1, v1, u0, v1)
    index.push(base, base + 1, base + 2, base, base + 2, base + 3)
  }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2))
  g.setIndex(index)
  return g
})

// ── 고정 설비 형상 ────────────────────────────────────────────
/** 랙 상판 윗면 높이 */
const ROOF_Y = RACK_H + 0.13
/** 랙 위 상판, 열 끝 옆판, CRAC 본체, 소화기 */
const fixtures = once(() => {
  const b = new Batch()
  for (const r of RACKS) {
    const [x, z] = [(r.x + 0.5) * DX, mid(r.row.z)]
    b.box('black', x, RACK_H + 0.055, z, DX - 0.012, 0.11, 2 * DZ)
    b.box('rackTop', x, ROOF_Y - 0.01, z, DX - 0.05, 0.02, 2 * DZ - 0.08)
    // 앞뒤 케이블 인입구
    for (const e of [-1, 1]) b.box('black', x, ROOF_Y, z + e * 0.36, 0.34, 0.012, 0.16)
  }
  for (const r of ROWS)
    for (const x of BLOCK_X0)
      for (const [ex, e] of [[x * DX, -1], [(x + BLOCK) * DX, 1]]) {
        b.box('rackTop', ex + e * 0.004, RACK_H / 2 + 0.02, mid(r.z), 0.012, RACK_H - 0.16, 2 * DZ - 0.14)
        b.box('strip', ex + e * 0.012, RACK_H / 2 + 0.02, mid(r.z) + r.facing * 0.4, 0.01, RACK_H - 0.6, 0.022)
      }
  // 양쪽 벽의 소화기. CRAC 사이마다 두 개씩
  for (const x of [0.32, ROOM.w - 0.32])
    for (let i = 1; i < CRACS.length / 2; i++)
      for (const e of [-0.14, 0.14]) {
        const z = (mid(CRACS[i - 1].z) + mid(CRACS[i].z)) / 2 + e
        b.cyl('fire', [x, 0.03, z], [x, 0.46, z], 0.085, 16)
        b.cyl('fire', [x, 0.46, z], [x, 0.54, z], 0.085, 16, 0.03)
        b.cyl('black', [x, 0.54, z], [x, 0.6, z], 0.025, 8)
        b.box('black', x, 0.61, z, 0.16, 0.02, 0.03)
      }
  for (const c of CRACS) {
    const dir = c.x === 0 ? 1 : -1
    const [x, z] = [(c.x + 1) * DX, mid(c.z)]
    const [w, d] = [2 * DX - 0.06, 2 * DZ - 0.06]
    b.box('black', x, 0.04, z, w - 0.04, 0.08, d - 0.04)
    b.box('white', x, RACK_H / 2 + 0.02, z, w, RACK_H - 0.12, d)
    const fx = x + dir * (w / 2 + 0.004)
    // 점검문 이음매, 그릴, 표시창
    b.box('gray', fx, RACK_H / 2, z, 0.006, RACK_H - 0.2, 0.012)
    for (const e of [-1, 1]) {
      b.box('gray', fx, RACK_H / 2, z + e * (d / 2 - 0.02), 0.006, RACK_H - 0.2, 0.01)
      b.box('darkSteel', fx + dir * 0.01, 1.05, z + e * 0.05, 0.025, 0.16, 0.02)
      b.box('louver', fx, 0.45, z + e * 0.28, 0.01, 0.5, 0.46)
    }
    b.box('black', fx, 1.45, z - 0.28, 0.014, 0.17, 0.28)
    // 위쪽 그릴
    b.box('black', fx, 1.8, z, 0.012, 0.3, d - 0.14)
    for (let i = 0; i < 6; i++) b.box('gray', fx + dir * 0.008, 1.68 + i * 0.048, z, 0.016, 0.012, d - 0.16)
    // 상부 흡입구 테두리
    for (const e of [-1, 1]) {
      b.box('darkSteel', x, RACK_H + 0.02, z + e * (d / 2 - 0.03), w, 0.12, 0.06)
      b.box('darkSteel', x + e * (w / 2 - 0.03), RACK_H + 0.02, z, 0.06, 0.12, d)
    }
    b.box('darkSteel', x, RACK_H + 0.02, z, w, 0.1, 0.05)
    b.box('black', x, RACK_H - 0.035, z, w - 0.1, 0.01, d - 0.1)
  }
  return b.build()
})

/** 양쪽 긴 벽의 유리 칸막이. 낮게 자른 벽 위에 얹는다. */
const partitions = once(() => {
  const b = new Batch()
  const y0 = CUT - 0.31
  for (const x of [-0.075, ROOM.w + 0.075]) {
    b.span('partition', x - 0.01, y0, 0, x + 0.01, ROOM.h, ROOM.d)
    for (const y of [y0 + 0.03, 2.3, ROOM.h]) b.box('steel', x, y, ROOM.d / 2, 0.06, 0.05, ROOM.d)
    for (let z = 0; z < NZ; z += 4) b.box('steel', x, (y0 + ROOM.h) / 2, z * DZ, 0.06, ROOM.h - y0, 0.045)
  }
  return b.build()
})

/** 케이블 트레이, 버스덕트, 광케이블 덕트 */
const overhead = once(() => {
  const b = new Batch()
  const len = ROW_LEN + 1.6
  const x0 = ROW_CX - len / 2
  ROWS.forEach((r, t) => {
    const z = mid(r.z) + r.facing * 0.36
    for (const d of [-0.2, 0.2]) b.box('steel', ROW_CX, 2.66, z + d, len, 0.09, 0.015)
    for (let i = 0; i < 46; i++) b.box('steel', x0 + ((i + 0.5) * len) / 46, 2.62, z, 0.025, 0.02, 0.4)
    const colors = ['cableBlue', 'cableDark', 'cableDark', 'cableBlue', 'gray', 'cableDark', 'cableBlue'] as const
    colors.forEach((c, k) => {
      const pts = Array.from({ length: 9 }, (_, i) =>
        new THREE.Vector3(x0 + (i * len) / 8, 2.655 + 0.016 * ((k + i) % 3), z - 0.15 + k * 0.05 + 0.015 * Math.sin(i * 2.1 + k * 1.7 + t)),
      )
      b.add(c, new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 24, 0.02, 5))
    })
    // 버스덕트와 랙으로 내려가는 분기함
    const bz = mid(r.z) - r.facing * 0.3
    b.box('gray', ROW_CX, 2.72, bz, len, 0.14, 0.11)
    for (const x of BLOCK_X0)
      for (let i = 0; i < BLOCK; i += 2) {
        const cx = (x + i + 1) * DX
        b.box('darkSteel', cx, 2.6, bz, 0.22, 0.13, 0.15)
        b.cyl('cableDark', [cx, 2.54, bz], [cx, RACK_H + 0.12, bz], 0.02, 6)
      }
    for (const e of [-1, 1]) {
      const px = ROW_CX + e * (len / 2 - 0.9)
      b.cyl('steel', [px, RACK_H + 0.13, z], [px, 2.7, z], 0.015, 6)
    }
  })
  // 열을 가로지르는 노란 광케이블 덕트
  for (const x of [x0 + 0.2, ROW_CX]) {
    b.box('fiber', x, 2.86, ROOM.d / 2, 0.24, 0.012, ROOM.d - 3)
    for (const e of [-1, 1]) b.box('fiber', x + e * 0.12, 2.91, ROOM.d / 2, 0.012, 0.1, ROOM.d - 3)
  }
  return b.build()
})

/** 천장 바로 아래 조명과 소화 배관. 안에서 볼 때만 그린다. */
const ceiling = once(() => {
  const b = new Batch()
  for (const r of ROWS.slice(1)) b.box('led', ROW_CX, ROOM.h - 0.03, (r.z - 1) * DZ, ROW_LEN + 1.5, 0.03, 0.1)
  for (const x of [1.4, 5.9, 14.5, 19]) {
    b.pipe('fire', [[x, 3.12, 0.1], [x, 3.12, ROOM.d - 0.1]], 0.035, false)
    for (let z = 1.5; z < ROOM.d; z += 2.4) {
      b.cyl('fire', [x, 3.12, z], [x, 3, z], 0.015, 6)
      b.cyl('steel', [x, 2.985, z], [x, 3, z], 0.035, 8)
    }
  }
  b.pipe('fire', [[0.3, 3.12, 1], [ROOM.w - 0.3, 3.12, 1]], 0.055)
  return b.build()
})

/** 이중마루 아래: 지지대와 CRAC 냉수 배관 */
const plenumParts = once(() => {
  const b = new Batch()
  for (let x = 1; x < NX; x += 2)
    for (let z = 1; z < NZ; z += 2) {
      b.add('steel', new THREE.CylinderGeometry(0.014, 0.014, PLENUM_H - 0.03, 5, 1, true).translate(x * DX, -PLENUM_H / 2, z * DZ))
      b.box('steel', x * DX, -PLENUM_H + 0.015, z * DZ, 0.1, 0.01, 0.1)
    }
  for (const right of [false, true]) {
    const sx = (d: number) => (right ? ROOM.w - d : d)
    for (const [mat, dx, dz] of [['supply', 1.42, -0.3], ['ret', 1.66, 0.3]] as const) {
      b.pipe(mat, [[sx(dx), -0.42, 0.1], [sx(dx), -0.42, ROOM.d - 0.1]], 0.075)
      for (const c of CRACS.filter((c) => c.x > 0 === right)) {
        const z = mid(c.z) + dz
        b.pipe(mat, [[sx(dx), -0.42, z], [sx(dx), -0.24, z], [sx(0.8), -0.24, z], [sx(0.8), -0.02, z]], 0.038)
      }
    }
  }
  return b.build()
})

/** see: 분전반 전원선처럼 이중마루 밑을 또렷이 보여줄 때 바닥을 더 투명하게 한다 */
function Floor({ clear, see = false }: { clear: boolean; see?: boolean }) {
  const { floor, perf } = useMemo(() => {
    const f = createFloorTexture(false)
    f.repeat.set(NX, NZ)
    return { floor: f, perf: createFloorTexture(true) }
  }, [])
  const tiles = useRef<THREE.InstancedMesh>(null)
  useLayoutEffect(() => {
    const m = new THREE.Object3D()
    m.rotation.x = -Math.PI / 2
    TILES.forEach((t, i) => {
      m.position.set((t.x + 0.5) * DX, 0.004, (t.z + 0.5) * DZ)
      m.updateMatrix()
      tiles.current!.setMatrixAt(i, m.matrix)
    })
    tiles.current!.instanceMatrix.needsUpdate = true
  }, [])
  return (
    <>
      <mesh rotation-x={-Math.PI / 2} position={[ROOM.w / 2, 0, ROOM.d / 2]} receiveShadow raycast={() => null}>
        <planeGeometry args={[ROOM.w, ROOM.d]} />
        <meshStandardMaterial key={`${clear}${see}`} onBeforeCompile={reflective} map={floor} roughness={0.32} metalness={0.02} transparent={clear} opacity={see ? 0.1 : clear ? 0.3 : 1} depthWrite={!clear} />
      </mesh>
      <instancedMesh ref={tiles} args={[undefined, undefined, TILES.length]} frustumCulled={false} receiveShadow raycast={() => null}>
        <planeGeometry args={[DX - 0.01, DZ - 0.01]} />
        <meshStandardMaterial key={`${clear}${see}`} onBeforeCompile={reflective} map={perf} roughness={0.4} metalness={0.4} transparent={clear} opacity={see ? 0.16 : clear ? 0.45 : 1} depthWrite={!clear} />
      </instancedMesh>
      {clear && <Batched built={plenumParts()} cast={false} />}
    </>
  )
}

/** 안쪽에서만 보이는 구역의 벽과 천장. 구역의 첫 홀이 그린다. */
function Shell() {
  const mats = useMemo(() => {
    const tile = createFloorTexture(false)
    tile.repeat.set(NX / 2, AREA_L / DZ / 2)
    const wall = new THREE.MeshStandardMaterial({ color: '#d5d8d9', roughness: 0.9, side: THREE.BackSide })
    const top = new THREE.MeshStandardMaterial({ map: tile, color: '#e8eaeb', roughness: 0.95, side: THREE.BackSide })
    const bottom = new THREE.MeshBasicMaterial({ visible: false })
    return [wall, wall, top, bottom, wall, wall]
  }, [])
  return (
    <mesh material={mats} position={[ROOM.w / 2, ROOM.h / 2, AREA_L / 2]} raycast={() => null}>
      <boxGeometry args={[ROOM.w, ROOM.h, AREA_L]} />
    </mesh>
  )
}

const fanGeometry = once(() => {
  const blades = Array.from({ length: 7 }, (_, i) =>
    new THREE.BoxGeometry(0.17, 0.008, 0.085).rotateX(0.6).translate(0.125, 0, 0).rotateY((i * Math.PI * 2) / 7),
  )
  return mergeGeometries([...blades, new THREE.CylinderGeometry(0.055, 0.055, 0.05, 12)])!
})

const cracOutline = once(() => new THREE.EdgesGeometry(new THREE.BoxGeometry(2 * DX + 0.03, RACK_H + 0.12, 2 * DZ + 0.03)))

/** 풍량만큼 도는 흡입 팬과 운전 표시등 */
function Cracs({ hall, selected, onPick }: { hall: number; selected: number[]; onPick(hall: number, crac: number): void }) {
  const controls = useApp((s) => s.halls[hall].snap.controls.cracs)
  const units = useApp((s) => s.halls[hall].snap.cracs)
  // 너무 빠르면 날개가 거꾸로 도는 것처럼 보인다
  const pace = Math.min(2, usePace())
  const fans = useRef<THREE.InstancedMesh>(null)
  const angle = useMemo(() => new Float32Array(CRACS.length), [])
  const o = useMemo(() => new THREE.Object3D(), [])
  const still = useMemo(() => matchMedia('(prefers-reduced-motion: reduce)').matches, [])
  useFrame((_, dt) => {
    CRACS.forEach((c, i) => {
      if (!still) angle[i] += Math.min(dt, 0.1) * units[i].fan * 11 * pace
      for (const e of [0, 1]) {
        o.position.set((c.x + 1) * DX, RACK_H + 0.01, mid(c.z) + (e ? 0.28 : -0.28))
        o.rotation.y = -angle[i]
        o.updateMatrix()
        fans.current!.setMatrixAt(i * 2 + e, o.matrix)
      }
    })
    fans.current!.instanceMatrix.needsUpdate = true
  })
  return (
    <>
      <instancedMesh ref={fans} args={[fanGeometry(), materials().steel, CRACS.length * 2]} frustumCulled={false} dispose={null} raycast={() => null} />
      {CRACS.map((c, i) => {
        const dir = c.x === 0 ? 1 : -1
        return (
          <group key={c.id} position={[(c.x + 1) * DX + dir * (DX - 0.015), 0, mid(c.z)]}>
            <mesh
              position={[-dir * (DX - 0.015), RACK_H / 2 + 0.04, 0]}
              onClick={(e: ThreeEvent<MouseEvent>) => {
                if (e.delta > 4 || isCut(e.point)) return
                e.stopPropagation()
                onPick(hall, i)
              }}
            >
              <boxGeometry args={[2 * DX, RACK_H + 0.08, 2 * DZ]} />
              <meshBasicMaterial visible={false} />
              {selected.includes(i) && (
                <lineSegments geometry={cracOutline()} dispose={null}>
                  <lineBasicMaterial color="#1b64be" toneMapped={false} />
                </lineSegments>
              )}
            </mesh>
            <mesh position={[0, 1.25, 0]} rotation-y={(dir * Math.PI) / 2} raycast={() => null}>
              <planeGeometry args={[0.6, 0.15]} />
              <meshBasicMaterial map={assets().cracLabels[i]} />
            </mesh>
            <mesh position={[0, 1.45, 0.28]} raycast={() => null}>
              <boxGeometry args={[0.03, 0.06, 0.3]} />
              <meshBasicMaterial color={controls[i].on ? '#0aac23' : '#dc3c3d'} toneMapped={false} />
            </mesh>
          </group>
        )
      })}
    </>
  )
}

/** 냉복도 밀폐. 천장과 양 끝 문만 그린다. 옆면은 랙 전면이라 덮으면 열화상 색이 흐려진다. */
const containment = once(() => {
  const b = new Batch()
  const h = RACK_H + 0.14
  for (const a of COLD_AISLES)
    for (const x of BLOCK_X0) {
      const [cx, z, w] = [(x + BLOCK / 2) * DX, a.zs[1] * DZ, BLOCK * DX]
      b.box('clearGlass', cx, h, z, w, 0.02, 2 * DZ)
      for (let i = 0; i <= 6; i++) b.box('steel', cx - w / 2 + (i * w) / 6, h + 0.02, z, 0.04, 0.04, 2 * DZ)
      for (const e of [-1, 1]) {
        b.box('clearGlass', cx + (e * w) / 2, h / 2, z, 0.02, h, 2 * DZ)
        for (const d of [-0.58, 0, 0.58]) b.box('steel', cx + (e * w) / 2, h / 2, z + d, 0.04, h, 0.04)
      }
    }
  return b.build()
})

/** 새로 넣은 장비의 테두리. 막 넣은 장비는 차가워서 열화상 색만으로는 빈 자리와 구분되지 않는다. */
function Added({ hall, except }: { hall: number; except: string | null }) {
  return useAdded(hall).filter((d) => d.id !== except).map((d) => {
    const { center: [x, y, z], w, h } = addedBox(d)
    const T = 0.018
    return [[0, h / 2, w, T], [0, -h / 2, w, T], [w / 2, 0, T, h + T], [-w / 2, 0, T, h + T]].map(([dx, dy, sx, sy], i) => (
      <mesh key={d.id + i} position={[x + dx, y + dy, z]} raycast={() => null}>
        <boxGeometry args={[sx, sy, T]} />
        <meshBasicMaterial color="#ffffff" toneMapped={false} />
      </mesh>
    ))
  })
}

export function Hall({ hall, place, focus, device, layers, cracs, board, onPick, onDevice, onCrac, onBoard }: {
  hall: number
  place: Place
  /** 고른 랙을 가운데 두고 보는 중. 그 랙의 문을 연다. */
  focus: boolean
  /** 문을 연 랙에서 앞으로 빼낼 장비 */
  device: string | null
  layers: Layers
  /** 고른 CRAC들 */
  cracs: number[]
  onPick(hall: number, rack: number): void
  onDevice(id: string): void
  onCrac(hall: number, crac: number): void
  /** 문을 연 분전반, 없으면 -1 */
  board: number
  onBoard(hall: number, panel: number): void
}) {
  const inside = isInside(place)
  const snap = useApp((s) => s.halls[hall].snap)
  const tex = useMemo(() => ({ ...assets(), rack: createRackMap() }), [])
  const labelMaterial = useMemo(() => cuttable(new THREE.MeshBasicMaterial({ map: tex.labels })), [tex])
  const open = useApp((s) => (focus && s.hall === hall ? s.rack : -1))
  /** 분기 차단기가 내려가 전원이 끊긴 랙(1) */
  const off = useBreakers((s) => s.off)
  const dead = useMemo(() => Uint8Array.from({ length: NR }, (_, r) => (rackDead(off, hall, r) ? 1 : 0)), [off, hall])
  const pulled = device && snap.layout.devices.some((d) => d.id === device && d.rack === open) ? device : null
  useEffect(() => {
    fillRackMap(tex.rack, snap.layout, snap.deviceT, (r, u) => snap.inletT[r * RACK_LEVELS + Math.floor((u * RACK_LEVELS) / RACK_U)])
  }, [snap, tex])
  return (
    <group position={toWorld(hall, [0, 0, 0])} rotation-y={HALL_TURN}>
      {/* 분전반을 열면 랙까지 가는 전원선이 보이도록 이중마루를 투시한다 */}
      <Floor clear={layers.underfloor || board >= 0} see={board >= 0} />
      {inside && hall % HALLS_PER_AREA === 0 && <Shell />}
      <RackBodies hall={hall} selected={open} rear={place === 'hot'} inside={inside} onPick={onPick} onDevice={onDevice} />
      <Drawers hall={hall} id={pulled} rear={place === 'hot'} look={layers.look} tex={tex} onDevice={onDevice} />
      <RackDoors rear={false} open={place === 'hot' ? -1 : open} />
      <RackDoors rear open={place === 'hot' ? open : -1} />
      <RackFaces hall={hall} rear={false} look={layers.look} tex={tex} dead={dead} />
      <RackFaces hall={hall} rear look={layers.look} tex={tex} dead={dead} />
      <mesh geometry={labelGeometry()} dispose={null} raycast={() => null}>
        <primitive object={labelMaterial} attach="material" />
      </mesh>
      <mesh geometry={roofGeometry()} material={roofMaterial()} dispose={null} raycast={() => null} />
      {layers.look === 'real' && <RackStrips hall={hall} open={place === 'hot' ? -1 : open} dead={dead} />}
      {layers.look === 'real' && place === 'hall' && !focus && <Batched built={partitions()} cast={false} />}
      <Added hall={hall} except={pulled} />
      <Batched built={fixtures()} />
      <DeadTops dead={dead} />
      {layers.overhead && <Batched built={overhead()} />}
      {inside && <Batched built={ceiling()} cast={false} />}
      <Cracs hall={hall} selected={cracs} onPick={onCrac} />
      <Panels hall={hall} open={board} onPick={onBoard} />
      {/* 랙을 정면에서 볼 때는 밀폐문 기둥이 열 끝의 랙을 가린다 */}
      {snap.controls.containment && !(focus && place === 'hall') && <Batched built={containment()} cast={false} />}
      {/* 랙을 정면에서 볼 때는 공기의 열이 장비를 뿌옇게 가린다 */}
      {layers.heat && !(focus && place === 'hall') && <HeatVolume hall={hall} inside={inside} map={tex.map} />}
      {layers.slice !== 'none' && <Slice hall={hall} mode={layers.slice} pos={layers.slicePos} map={tex.map} />}
      {layers.airflow && <Airflow key={place} hall={hall} place={place} map={tex.map} />}
    </group>
  )
}
