/** 전산홀 하나. 모든 좌표는 홀 안쪽 기준(이중마루 윗면이 y=0)이다. */
import { useFrame, type ThreeEvent } from '@react-three/fiber'
import { useEffect, useLayoutEffect, useMemo, useRef } from 'react'
import * as THREE from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { RACK_U } from '../model/equipment'
import { BLOCK, BLOCK_X0, COLD_AISLES, CRACS, DX, DY, DZ, HALLS_PER_AREA, LIMITS, NR, NX, NZ, RACKS, RACK_LEVELS, ROOM, ROWS, TILES } from '../model/layout'
import { useApp } from '../store'
import { EQUIP } from '../ui/format'
import { addedBox, useAdded } from './added'
import { Airflow, usePace } from './Airflow'
import { Batch, Batched, once } from './batch'
import { cuttable, isCut } from './cutaway'
import { HeatVolume, Slice, type SliceMode } from './HeatVolume'
import { materials } from './materials'
import { CABLE_VARIANTS, FACES, LABELS, createCableAtlas, createColormap, createFaceAtlas, createFloorTexture, createLabelAtlas, createRackMap, createTextTexture, fillRackMap } from './textures'
import { AREA_L, HALL_TURN, PLENUM_H, isInside, toWorld, type Place } from './world'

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
  cracLabels: CRACS.map((c) => createTextTexture(c.id)),
}))

// ── 랙 전면·후면: 물리 재질 위에 장비 그림과 열화상을 입힌다 ──────────
const FRAG_HEAD = /* glsl */ `
  uniform sampler2D uFaces, uCables, uRack, uMap;
  uniform float uMode, uMin, uMax, uRear, uTime;
  varying vec2 vFace;
  varying float vRack, vAlert;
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
  // LED는 랙마다 다른 박자로 깜박인다
  float led = smoothstep(0.35, 0.7, max(base.g, base.r) - base.b);
  float beat = fract(sin(dot(vec3(floor(faceUv * 260.0), vRack), vec3(12.99, 78.23, 37.7))) * 43758.5);
  led *= 0.35 + 0.65 * step(0.35, fract(uTime * (0.4 + beat * 1.7) + beat));
  float variant = floor(mod(vRack + 0.5, ${CABLE_VARIANTS}.0));
  vec4 cable = texture2D(uCables, vec2((variant + vFace.x) / ${CABLE_VARIANTS}.0, vFace.y));
  base = mix(base, cable.rgb, cable.a);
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
  diffuseColor.rgb = base * 1.6 * (1.0 - on);
`

interface FaceTextures {
  faces: THREE.Texture
  cables: THREE.Texture
  rack: THREE.Texture
  map: THREE.Texture
}
function RackFaces({ hall, rear, look, tex }: { hall: number; rear: boolean; look: Look; tex: FaceTextures }) {
  const ref = useRef<THREE.InstancedMesh>(null)
  const alert = useMemo(() => new THREE.InstancedBufferAttribute(new Float32Array(NR), 1), [])
  const geo = useMemo(() => {
    const g = new THREE.PlaneGeometry(DX - 0.06, RACK_H - 0.1)
    g.setAttribute('aRack', new THREE.InstancedBufferAttribute(Float32Array.from({ length: NR }, (_, i) => i), 1))
    g.setAttribute('aAlert', alert)
    return g
  }, [alert])
  const { mat, uniforms } = useMemo(() => {
    const uniforms = {
      uFaces: { value: tex.faces }, uCables: { value: tex.cables }, uRack: { value: tex.rack }, uMap: { value: tex.map },
      uMode: { value: 1 }, uMin: { value: EQUIP.min }, uMax: { value: EQUIP.max }, uRear: { value: rear ? 1 : 0 }, uTime: { value: 0 },
    }
    const mat = cuttable(new THREE.MeshStandardMaterial({ roughness: 0.5, metalness: 0.1 }))
    mat.onBeforeCompile = (s) => {
      Object.assign(s.uniforms, uniforms)
      s.vertexShader = s.vertexShader
        .replace('#include <common>', '#include <common>\nattribute float aRack, aAlert;\nvarying vec2 vFace;\nvarying float vRack, vAlert;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvFace = uv; vRack = aRack; vAlert = aAlert;')
      s.fragmentShader = s.fragmentShader
        .replace('#include <common>', `#include <common>\n${FRAG_HEAD}`)
        .replace('#include <color_fragment>', FRAG_COLOR)
        .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance += thermal * on + base * led * (1.0 - on) * 1.5;')
    }
    mat.customProgramCacheKey = () => 'rack-face'
    return { mat, uniforms }
  }, [tex, rear])
  useFrame((_, dt) => {
    uniforms.uTime.value += dt
    uniforms.uMode.value = { real: 0, thermal: 1, alert: 2 }[look]
  })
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
const rackOutline = once(() => new THREE.EdgesGeometry(new THREE.BoxGeometry(DX + 0.02, RACK_H + 0.02, 2 * DZ + 0.05)))

function RackBodies({ hall, selected, onPick }: { hall: number; selected: number; onPick(hall: number, rack: number): void }) {
  const ref = useRef<THREE.InstancedMesh>(null)
  useLayoutEffect(() => {
    const m = new THREE.Matrix4()
    for (const r of RACKS) ref.current!.setMatrixAt(r.index, m.makeTranslation((r.x + 0.5) * DX, RACK_H / 2, mid(r.row.z)))
    ref.current!.instanceMatrix.needsUpdate = true
    ref.current!.computeBoundingSphere()
  }, [])
  const s = RACKS[selected]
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
          onPick(hall, e.instanceId)
        }}
      />
      {s && (
        <lineSegments geometry={rackOutline()} dispose={null} position={[(s.x + 0.5) * DX, RACK_H / 2, mid(s.row.z)]}>
          <lineBasicMaterial color="#ffffff" toneMapped={false} />
        </lineSegments>
      )}
    </>
  )
}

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
/** 랙 위 상판과 CRAC 본체 */
const fixtures = once(() => {
  const b = new Batch()
  for (const r of ROWS) for (const x of BLOCK_X0) b.box('black', (x + BLOCK / 2) * DX, RACK_H + 0.065, mid(r.z), BLOCK * DX, 0.13, 2 * DZ)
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

function Floor({ clear }: { clear: boolean }) {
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
        <meshStandardMaterial key={String(clear)} map={floor} roughness={0.32} metalness={0.02} transparent={clear} opacity={clear ? 0.3 : 1} depthWrite={!clear} />
      </mesh>
      <instancedMesh ref={tiles} args={[undefined, undefined, TILES.length]} frustumCulled={false} receiveShadow raycast={() => null}>
        <planeGeometry args={[DX - 0.01, DZ - 0.01]} />
        <meshStandardMaterial key={String(clear)} map={perf} roughness={0.4} metalness={0.4} transparent={clear} opacity={clear ? 0.45 : 1} depthWrite={!clear} />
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
            <mesh position={[0, 1.76, 0]} rotation-y={(dir * Math.PI) / 2} raycast={() => null}>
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
function Added({ hall }: { hall: number }) {
  return useAdded(hall).map((d) => {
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

export function Hall({ hall, place, focus, layers, cracs, onPick, onCrac }: {
  hall: number
  place: Place
  /** 고른 랙을 가운데 두고 보는 중. 그 랙의 문을 연다. */
  focus: boolean
  layers: Layers
  /** 고른 CRAC들 */
  cracs: number[]
  onPick(hall: number, rack: number): void
  onCrac(hall: number, crac: number): void
}) {
  const inside = isInside(place)
  const snap = useApp((s) => s.halls[hall].snap)
  const tex = useMemo(() => ({ ...assets(), rack: createRackMap() }), [])
  const labelMaterial = useMemo(() => cuttable(new THREE.MeshBasicMaterial({ map: tex.labels })), [tex])
  const open = useApp((s) => (focus && s.hall === hall ? s.rack : -1))
  useEffect(() => {
    fillRackMap(tex.rack, snap.layout, snap.deviceT, (r, u) => snap.inletT[r * RACK_LEVELS + Math.floor((u * RACK_LEVELS) / RACK_U)])
  }, [snap, tex])
  return (
    <group position={toWorld(hall, [0, 0, 0])} rotation-y={HALL_TURN}>
      <Floor clear={layers.underfloor} />
      {inside && hall % HALLS_PER_AREA === 0 && <Shell />}
      <RackBodies hall={hall} selected={open} onPick={onPick} />
      <RackDoors rear={false} open={place === 'hot' ? -1 : open} />
      <RackDoors rear open={place === 'hot' ? open : -1} />
      <RackFaces hall={hall} rear={false} look={layers.look} tex={tex} />
      <RackFaces hall={hall} rear look={layers.look} tex={tex} />
      <mesh geometry={labelGeometry()} dispose={null} raycast={() => null}>
        <primitive object={labelMaterial} attach="material" />
      </mesh>
      <Added hall={hall} />
      <Batched built={fixtures()} />
      {layers.overhead && <Batched built={overhead()} />}
      {inside && <Batched built={ceiling()} cast={false} />}
      <Cracs hall={hall} selected={cracs} onPick={onCrac} />
      {snap.controls.containment && <Batched built={containment()} cast={false} />}
      {/* 랙을 정면에서 볼 때는 공기의 열이 장비를 뿌옇게 가린다 */}
      {layers.heat && !(focus && place === 'hall') && <HeatVolume hall={hall} inside={inside} map={tex.map} />}
      {layers.slice !== 'none' && <Slice hall={hall} mode={layers.slice} pos={layers.slicePos} map={tex.map} />}
      {layers.airflow && <Airflow key={place} hall={hall} place={place} map={tex.map} />}
    </group>
  )
}
