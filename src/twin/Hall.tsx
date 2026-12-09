/** 전산홀 하나. 모든 좌표는 홀 안쪽 기준(이중마루 윗면이 y=0)이다. */
import { Color3, Matrix, Quaternion, TransformNode, Vector3, type PickingInfo, type Scene } from './babylon'
import { useEffect, useMemo, useRef, useState } from 'react'
import { CATALOG, RACK_U, type Device } from '../model/equipment'
import { BLOCK, BLOCK_X0, COLD_AISLES, CRACS, DX, DY, DZ, HALLS_PER_AREA, LIMITS, NR, NX, NZ, RACKS, RACK_LEVELS, ROOM, ROWS, TILES } from '../model/layout'
import { useApp } from '../store'
import { inletStatus } from '../ui/format'
import { addedBox, deviceAt, useAdded } from './added'
import { Airflow, usePace } from './Airflow'
import { Batch, Batched, castShadow, freeze, meshOf, once } from './batch'
import { Group, useFrame, useNodes, useStage, type ClickHandler } from './engine'
import { box, cylinder, Geo, plane, tube } from './geo'
import { HeatVolume, Slice, type SliceMode } from './HeatVolume'
import { basic, materials, ownGlow, std } from './materials'
import { reflective } from './Mirror'
import { faceMaterial, type FacePlugin, type FaceTextures } from './rackFace'
import { Mist } from './Mist'
import { SelectedRack } from './Selected'
import { Streamlines } from './Streamlines'
import { LABELS, createCableAtlas, createColormap, createFaceAtlas, createFloorTexture, createLabelAtlas, createRackMap, createRoofAtlas, createTextTexture, fillRackMap, perScene, type RackMap } from './textures'
import { CUT } from './walls'
import { AREA_L, HALL_TURN, PLENUM_H, isInside, toLocal, toWorld, type Place, type V3 } from './world'

export type Look = 'real' | 'thermal' | 'alert'
export interface Layers {
  airflow: boolean
  /** 기류를 바람길(유선)로 그릴지, 흐르는 화살표로 그릴지 */
  flow: 'lines' | 'arrows'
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
const MODE = { real: 0, thermal: 1, alert: 2 }

const assets = perScene((scene) => ({
  faces: createFaceAtlas(scene),
  cables: createCableAtlas(scene),
  map: createColormap(scene),
  labels: createLabelAtlas(scene),
  roofs: createRoofAtlas(scene),
  cracLabels: CRACS.map((c) => createTextTexture(scene, c.id)),
}))

// ── 인스턴스 배치 도구 ────────────────────────────────────────
const tmpQ = new Quaternion()
const tmpS = new Vector3()
const tmpT = new Vector3()
/** 위치·y회전·크기로 만든 행렬을 i번째 자리에 쓴다 */
function put(buf: Float32Array, i: number, x: number, y: number, z: number, ry = 0, s = 1) {
  Quaternion.RotationYawPitchRollToRef(ry, 0, 0, tmpQ)
  tmpS.set(s, s, s)
  tmpT.set(x, y, z)
  Matrix.Compose(tmpS, tmpQ, tmpT).copyToArray(buf, i * 16)
}
/** 형상 하나를 n번 그리는 메시. 인스턴스 버퍼는 메시마다 따로 가져야 하므로 형상도 따로 올린다. */
function instanced(scene: Scene, name: string, geo: Geo, n: number) {
  const m = geo.mesh(name, scene)
  m.isPickable = false
  m.alwaysSelectAsActiveMesh = true
  const buf = new Float32Array(n * 16)
  m.thinInstanceSetBuffer('matrix', buf, 16, false)
  return { m, buf, done: () => m.thinInstanceBufferUpdated('matrix') }
}

// ── 랙 전면·후면 ──────────────────────────────────────────────
const faceGeometry = once(() => {
  const g = plane(DX - 0.06, RACK_H - 0.1)
  g.extra.aUv = [[...g.uv], 2]
  return g
})

function RackFaces({ hall, rear, look, tex }: { hall: number; rear: boolean; look: Look; tex: FaceTextures }) {
  const plugin = useRef<FacePlugin | null>(null)
  const alert = useMemo(() => new Float32Array(NR), [])
  const made = useNodes((scene) => {
    const { m, buf, done } = instanced(scene, 'rack-face', faceGeometry(), NR)
    for (const r of RACKS) {
      const dir = rear ? -r.row.facing : r.row.facing
      put(buf, r.index, (r.x + 0.5) * DX, RACK_H / 2, mid(r.row.z) + dir * (DZ - LIP + 0.003), dir === 1 ? 0 : Math.PI)
    }
    done()
    m.thinInstanceSetBuffer('aRack', Float32Array.from({ length: NR }, (_, i) => i), 1, true)
    m.thinInstanceSetBuffer('aAlert', alert, 1, false)
    const { material, plugin: p } = faceMaterial(scene, tex, rear)
    m.material = material
    m.receiveShadows = true
    plugin.current = p
    m.onDisposeObservable.addOnce(() => material.dispose())
    return m
  }, [rear, tex])
  const rackMax = useApp((s) => s.halls[hall].snap.rackMax)
  useEffect(() => {
    if (!made) return
    for (let r = 0; r < NR; r++) alert[r] = rackMax[r] > LIMITS.recHigh ? 1 : 0
    made.thinInstanceBufferUpdated('aAlert')
  }, [rackMax, alert, made])
  useFrame((_, time) => {
    const p = plugin.current
    if (!p) return
    p.time = time
    p.mode = MODE[look]
  })
  return null
}

const rackGeometry = once(() => box(DX - 0.008, RACK_H, 2 * (DZ - LIP)))
/** 경첩이 원점인 문. 닫힌 상태에서 +x로 뻗고 바깥이 +z다. */
const doorGeometry = once(() => {
  const w = DX - 0.008
  const parts = [box(0.018, 0.22, 0.02).translate(w - 0.045, 0, LIP / 2 + 0.008)]
  for (const e of [0, 1]) {
    parts.push(box(0.028, RACK_H, LIP).translate(0.014 + e * (w - 0.028), 0, 0))
    parts.push(box(w, 0.056, LIP).translate(w / 2, (e ? 1 : -1) * (RACK_H / 2 - 0.028), 0))
  }
  return Geo.merge(parts)
})
const paneGeometry = once(() => plane(DX - 0.06, RACK_H - 0.1).translate((DX - 0.008) / 2, 0, 0.012))
/** 열화상 색이 흐려지지 않도록 반사만 살짝 보이는 유리 */
const paneMaterial = perScene((scene) => std(scene, 'pane', '#cfe3ee', 0.08, 0.2, { opacity: 0.05, depthWrite: false, doubleSided: true }))
const DOOR_OPEN = 1.95

/** 앞문과 뒷문. open인 랙의 문만 열리고, 다른 랙을 고르면 닫힌다. */
function RackDoors({ rear, open }: { rear: boolean; open: number }) {
  const swing = useMemo(() => new Float32Array(NR), [])
  const still = useMemo(() => matchMedia('(prefers-reduced-motion: reduce)').matches, [])
  const made = useNodes((scene) => {
    const frames = instanced(scene, 'door', doorGeometry(), NR)
    frames.m.material = materials(scene).black
    frames.m.receiveShadows = true
    const panes = instanced(scene, 'pane', paneGeometry(), NR)
    panes.m.material = paneMaterial(scene)
    return { frames, panes, nodes: [frames.m, panes.m] }
  }, [])
  const place = (i: number) => {
    const r = RACKS[i]
    const dir = rear ? -r.row.facing : r.row.facing
    const k = swing[i]
    for (const p of [made!.frames, made!.panes])
      put(p.buf, i, (r.x + 0.5) * DX - dir * (DX / 2 - 0.004), RACK_H / 2, mid(r.row.z) + dir * (DZ - LIP / 2), (dir === 1 ? 0 : Math.PI) - DOOR_OPEN * k * k * (3 - 2 * k))
  }
  useEffect(() => {
    if (!made) return
    RACKS.forEach((r) => place(r.index))
    made.frames.done()
    made.panes.done()
  }, [made, rear])
  useFrame((dt) => {
    if (!made) return
    let moved = false
    for (let i = 0; i < NR; i++) {
      const to = i === open ? 1 : 0
      if (swing[i] === to) continue
      const step = still ? 1 : dt / 1.1
      swing[i] = to ? Math.min(1, swing[i] + step) : Math.max(0, swing[i] - step)
      place(i)
      moved = true
    }
    if (moved) {
      made.frames.done()
      made.panes.done()
    }
  })
  return null
}

// ── 앞으로 빼낸 장비 ──────────────────────────────────────────
/** 빼내는 거리와 몸체 길이(m). 몸체 뒤쪽은 랙 안에 남아 빈 구멍이 보이지 않는다. */
const PULL = 0.26
const BODY = 0.7
/** 앞면 판에서 장비가 차지하는 폭. 셰이더의 fx와 같다. */
const FACE_W = (DX - 0.06) * 0.89
const DRAWER_EDGE = '#4fd2f0'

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
  const k = useRef(0)
  const still = useMemo(() => matchMedia('(prefers-reduced-motion: reduce)').matches, [])
  const { rack, type, u } = device
  const r = RACKS[rack]
  const dir = rear ? -r.row.facing : r.row.facing
  const { center: [x, y], h } = addedBox(device)
  const z0 = mid(r.row.z) + dir * (DZ - LIP + 0.006)
  const latest = useRef({ onClick, onGone })
  latest.current = { onClick, onGone }
  const made = useNodes((scene) => {
    const group = new TransformNode('drawer', scene)
    group.rotation.y = dir === 1 ? 0 : Math.PI
    // 랙 앞면 전체 그림에서 이 장비 부분만 잘라 쓴다
    const fg = plane(FACE_W, h - 0.004)
    fg.extra.aUv = [fg.uv.flatMap((v, i) => (i % 2 ? [(u - 1 + 0.02 + v * (CATALOG[type].u - 0.04)) / RACK_U] : [0.055 + 0.89 * v])), 2]
    fg.attr('aRack', [rack]).attr('aAlert', [alert ? 1 : 0])
    const face = fg.mesh('drawer-face', scene)
    const fm = faceMaterial(scene, tex, rear, true)
    face.material = fm.material
    face.isPickable = false
    const body = box(FACE_W, h - 0.004, BODY).translate(0, 0, -BODY / 2 - 0.002).mesh('drawer-body', scene)
    body.material = materials(scene).gray
    body.receiveShadows = true
    body.metadata = {
      click: (() => {
        latest.current.onClick()
        return true
      }) as ClickHandler,
    }
    const rails = [-1, 1].map((e) => {
      const m = box(0.01, 0.022, BODY).translate(e * (FACE_W / 2 + 0.006), 0, -BODY / 2 - 0.02).mesh('rail', scene)
      m.material = materials(scene).steel
      m.isPickable = false
      return m
    })
    // 빼낸 장비 테두리. 빛 번짐을 받아 눈에 잘 띈다.
    const t = 0.004
    const edgeMat = basic(scene, 'drawer-edge', DRAWER_EDGE)
    const edges = [[0, h / 2, FACE_W, t], [0, -h / 2, FACE_W, t], [FACE_W / 2, 0, t, h], [-FACE_W / 2, 0, t, h]].map(([ex, ey, sx, sy]) => {
      const m = box(sx, sy, t).translate(ex, ey, 0.003).mesh('drawer-edge', scene)
      m.material = edgeMat
      m.isPickable = false
      m.metadata = { glow: true }
      return m
    })
    for (const n of [face, body, ...rails, ...edges]) n.parent = group
    group.onDisposeObservable.addOnce(() => {
      fm.material.dispose()
      edgeMat.dispose()
    })
    return { group, plugin: fm.plugin, edges, nodes: [group, face, body, ...rails, ...edges] }
  }, [h, rack, type, u, alert, dir, tex, rear])
  const move = () => made?.group.position.set(x, y, z0 + dir * PULL * k.current * k.current * (3 - 2 * k.current))
  useEffect(() => void move(), [made, x, y, z0])
  useFrame((dt, time) => {
    if (!made) return
    made.plugin.time = time
    made.plugin.mode = MODE[look]
    for (const e of made.edges) e.setEnabled(out)
    const to = out ? 1 : 0
    if (k.current !== to) {
      const step = still ? 1 : dt / 0.45
      k.current = out ? Math.min(1, k.current + step) : Math.max(0, k.current - step)
      move()
    }
    if (!out && k.current === 0) latest.current.onGone()
  })
  return null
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
  const latest = useRef({ selected, rear, onPick, onDevice })
  latest.current = { selected, rear, onPick, onDevice }
  useNodes((scene) => {
    const { m, buf, done } = instanced(scene, 'rack', rackGeometry(), NR)
    for (const r of RACKS) put(buf, r.index, (r.x + 0.5) * DX, RACK_H / 2, mid(r.row.z))
    done()
    m.material = materials(scene).black
    m.receiveShadows = true
    castShadow(m)
    m.isPickable = true
    m.thinInstanceEnablePicking = true
    m.metadata = {
      click: ((hit: PickingInfo) => {
        const i = hit.thinInstanceIndex
        if (i === undefined || i < 0) return false
        const { selected, rear, onPick, onDevice } = latest.current
        // 문이 열린 랙은 열린 면의 장비를 고르고, 빈 자리나 옆면을 누르면 문을 닫는다
        if (i === selected) {
          const { row } = RACKS[selected]
          const p = hit.pickedPoint!
          const [, y, z] = toLocal(hall, [p.x, p.y, p.z])
          const face = mid(row.z) + (rear ? -row.facing : row.facing) * (DZ - LIP)
          const d = Math.abs(z - face) < 0.01 && deviceAt(useApp.getState().halls[hall].snap.layout, selected, y)
          if (d) {
            onDevice(d.id)
            return true
          }
        }
        onPick(hall, i)
        return true
      }) as ClickHandler,
    }
    return m
  }, [hall])
  return selected >= 0 ? <SelectedRack rack={selected} rear={rear} inside={inside} /> : null
}

const stripGeometry = once(() => box(0.014, RACK_H - 0.3, 0.008))
const STRIP = { good: '#2f8dff', warning: '#ffb020', critical: '#ff3b3b' }

/** 문틀의 세로 표시등. 흡기온도가 정상이면 파랑, 권장 상한을 넘으면 노랑, 허용 상한을 넘으면 빨강. 빛 번짐을 받는다. */
function RackStrips({ hall, open }: { hall: number; open: number }) {
  const rackMax = useApp((s) => s.halls[hall].snap.rackMax)
  const colors = useMemo(() => new Float32Array(NR * 4), [])
  const made = useNodes((scene) => {
    const s = instanced(scene, 'strip', stripGeometry(), NR)
    s.m.material = stripMaterial(scene)
    s.m.thinInstanceSetBuffer('color', colors, 4, false)
    ownGlow(s.m)
    return { ...s, nodes: [s.m] }
  }, [])
  useEffect(() => {
    if (!made) return
    for (const r of RACKS) {
      const f = r.row.facing
      // 문이 열린 랙은 표시등이 허공에 남지 않게 감춘다
      put(made.buf, r.index, (r.x + 0.5) * DX + f * (DX / 2 - 0.018), RACK_H / 2, mid(r.row.z) + f * (DZ + 0.003), 0, r.index === open ? 0 : 1)
    }
    made.done()
  }, [made, open])
  useEffect(() => {
    if (!made) return
    for (const r of RACKS) {
      const c = Color3.FromHexString(STRIP[inletStatus(rackMax[r.index])]).toLinearSpace()
      colors.set([c.r, c.g, c.b, 1], r.index * 4)
    }
    made.m.thinInstanceBufferUpdated('color')
  }, [made, rackMax, colors])
  return null
}
const stripMaterial = perScene((scene) => basic(scene, 'rack-strip', '#ffffff'))

/** 랙 상판 윗면 높이 */
const ROOF_Y = RACK_H + 0.13

/** 랙 상판의 번호. 홀을 보는 기본 방향에서 바로 읽힌다. */
const roofGeometry = once(() =>
  Geo.mergeMany(RACKS.map((r) => {
    const g = plane(0.4, 0.2).rotateX(-Math.PI / 2).translate((r.x + 0.5) * DX, ROOF_Y + 0.003, mid(r.row.z) + 0.02)
    const [c, v] = [r.index % LABELS.cols, r.row.index]
    for (let i = 0; i < g.count; i++) [g.uv[i * 2], g.uv[i * 2 + 1]] = [(c + g.uv[i * 2]) / LABELS.cols, 1 - (v + 1 - g.uv[i * 2 + 1]) / LABELS.rows]
    return g
  })),
)
const roofMaterial = perScene((scene) => {
  const m = std(scene, 'rack-roof', '#ffffff', 0.6, 0, { map: assets(scene).roofs, depthWrite: false })
  m.useAlphaFromAlbedoTexture = true
  m.transparencyMode = 2 // 알파 블렌드
  return m
})

/** 랙 위 이름표 */
const labelGeometry = once(() =>
  Geo.mergeMany(RACKS.map((r) => {
    const w = DX - 0.06
    const f = r.row.facing
    const g = plane(w, 0.12).rotateY(f === 1 ? 0 : Math.PI).translate((r.x + 0.5) * DX, RACK_H + 0.065, mid(r.row.z) + f * (DZ + 0.012))
    const c = r.index % LABELS.cols
    const v = Math.floor(r.index / LABELS.cols)
    for (let i = 0; i < g.count; i++) [g.uv[i * 2], g.uv[i * 2 + 1]] = [(c + g.uv[i * 2]) / LABELS.cols, 1 - (v + 1 - g.uv[i * 2 + 1]) / LABELS.rows]
    return g
  })),
)

// ── 고정 설비 형상 ────────────────────────────────────────────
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
      const pts = Array.from({ length: 9 }, (_, i): V3 => [x0 + (i * len) / 8, 2.655 + 0.016 * ((k + i) % 3), z - 0.15 + k * 0.05 + 0.015 * Math.sin(i * 2.1 + k * 1.7 + t)])
      b.add(c, tube(pts, 24, 0.02, 5))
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
      b.add('steel', cylinder(0.014, 0.014, PLENUM_H - 0.03, 5, true).translate(x * DX, -PLENUM_H / 2, z * DZ))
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

const floorMats = perScene((scene) => {
  const make = (perforated: boolean, clear: boolean) => {
    const tex = createFloorTexture(scene, perforated)
    if (!perforated) {
      tex.uScale = NX
      tex.vScale = NZ
    }
    return reflective(std(scene, 'floor', '#ffffff', perforated ? 0.4 : 0.32, perforated ? 0.4 : 0.02, { map: tex, opacity: clear ? (perforated ? 0.45 : 0.3) : 1, depthWrite: !clear }))
  }
  return { floor: [make(false, false), make(false, true)], perf: [make(true, false), make(true, true)] }
})

function Floor({ clear }: { clear: boolean }) {
  useNodes((scene) => {
    const k = floorMats(scene)
    const floor = plane(ROOM.w, ROOM.d).rotateX(-Math.PI / 2).translate(ROOM.w / 2, 0, ROOM.d / 2).mesh('floor', scene)
    floor.material = k.floor[clear ? 1 : 0]
    floor.receiveShadows = true
    floor.isPickable = false
    freeze(floor)
    const tiles = instanced(scene, 'tiles', plane(DX - 0.01, DZ - 0.01).rotateX(-Math.PI / 2), TILES.length)
    TILES.forEach((t, i) => put(tiles.buf, i, (t.x + 0.5) * DX, 0.004, (t.z + 0.5) * DZ))
    tiles.done()
    tiles.m.material = k.perf[clear ? 1 : 0]
    tiles.m.receiveShadows = true
    return [floor, tiles.m]
  }, [clear])
  return clear ? <Batched built={plenumParts()} cast={false} /> : null
}

/** 안쪽에서만 보이는 구역의 벽과 천장. 구역의 첫 홀이 그린다. */
const shellMats = perScene((scene) => {
  const tile = createFloorTexture(scene, false)
  tile.uScale = NX / 2
  tile.vScale = AREA_L / DZ / 2
  return { wall: std(scene, 'shell-wall', '#d5d8d9', 0.9), top: std(scene, 'shell-top', '#e8eaeb', 0.95, 0, { map: tile }) }
})
function Shell() {
  useNodes((scene) => {
    const k = shellMats(scene)
    const [w, h, d] = [ROOM.w, ROOM.h, AREA_L]
    // 안쪽을 향한 판 다섯 장
    const walls = Geo.merge([
      plane(w, h).translate(w / 2, h / 2, 0),
      plane(w, h).rotateY(Math.PI).translate(w / 2, h / 2, d),
      plane(d, h).rotateY(Math.PI / 2).translate(0, h / 2, d / 2),
      plane(d, h).rotateY(-Math.PI / 2).translate(w, h / 2, d / 2),
    ]).mesh('shell', scene)
    walls.material = k.wall
    const top = plane(w, d).rotateX(Math.PI / 2).translate(w / 2, h, d / 2).mesh('shell-top', scene)
    top.material = k.top
    for (const m of [walls, top]) {
      m.isPickable = false
      freeze(m)
    }
    return [walls, top]
  }, [])
  return null
}

const fanGeometry = once(() => {
  const blades = Array.from({ length: 7 }, (_, i) => box(0.17, 0.008, 0.085).rotateX(0.6).translate(0.125, 0, 0).rotateY((i * Math.PI * 2) / 7))
  return Geo.merge([...blades, cylinder(0.055, 0.055, 0.05, 12)])
})
const cracBox = once(() => box(2 * DX, RACK_H + 0.08, 2 * DZ))
const cracLabel = once(() => plane(0.6, 0.15))
const lamp = once(() => box(0.03, 0.06, 0.3))
const cracMats = perScene((scene) => ({
  hit: basic(scene, 'crac-hit', '#1b64be', { opacity: 0.001, depthWrite: false }),
  on: basic(scene, 'lamp-on', '#0aac23'),
  off: basic(scene, 'lamp-off', '#dc3c3d'),
  labels: assets(scene).cracLabels.map((t) => basic(scene, 'crac-label', '#ffffff', { map: t })),
}))
const OUTLINE = Color3.FromHexString('#1b64be').toColor4(1)

/** 풍량만큼 도는 흡입 팬과 운전 표시등. 고른 CRAC은 굵은 윤곽선으로 두른다. */
function Cracs({ hall, selected, onPick }: { hall: number; selected: number[]; onPick(hall: number, crac: number): void }) {
  const controls = useApp((s) => s.halls[hall].snap.controls.cracs)
  const units = useApp((s) => s.halls[hall].snap.cracs)
  // 너무 빠르면 날개가 거꾸로 도는 것처럼 보인다
  const pace = Math.min(2, usePace())
  const angle = useMemo(() => new Float32Array(CRACS.length), [])
  const still = useMemo(() => matchMedia('(prefers-reduced-motion: reduce)').matches, [])
  const latest = useRef(onPick)
  latest.current = onPick
  const made = useNodes((scene) => {
    const k = cracMats(scene)
    const fans = instanced(scene, 'fan', fanGeometry(), CRACS.length * 2)
    fans.m.material = materials(scene).steel
    const per = CRACS.map((c, i) => {
      const dir = c.x === 0 ? 1 : -1
      const g = new TransformNode('crac', scene)
      g.position.set((c.x + 1) * DX + dir * (DX - 0.015), 0, mid(c.z))
      const hit = meshOf(scene, 'crac-hit', cracBox())
      hit.material = k.hit
      hit.position.set(-dir * (DX - 0.015), RACK_H / 2 + 0.04, 0)
      hit.isPickable = true
      hit.metadata = {
        click: (() => {
          latest.current(hall, i)
          return true
        }) as ClickHandler,
      }
      hit.edgesWidth = 2.4
      hit.edgesColor = OUTLINE
      const label = meshOf(scene, 'crac-label', cracLabel())
      label.material = k.labels[i]
      label.position.set(0, 1.25, 0)
      label.rotation.y = (dir * Math.PI) / 2
      const light = meshOf(scene, 'lamp', lamp())
      light.position.set(0, 1.45, 0.28)
      light.metadata = { glow: true }
      for (const m of [hit, label, light]) m.parent = g
      return { g, hit, light }
    })
    return { fans, per, nodes: [fans.m, ...per.flatMap((p) => [p.g, p.hit, p.light])] }
  }, [hall])
  useEffect(() => {
    if (!made) return
    made.per.forEach((p, i) => {
      // Babylon의 윤곽선 렌더러는 굵기가 있는 선을 그려 1픽셀 선보다 잘 보인다
      if (selected.includes(i)) p.hit.enableEdgesRendering()
      else p.hit.disableEdgesRendering()
    })
  }, [made, selected])
  useEffect(() => {
    if (!made) return
    const k = cracMats(made.fans.m.getScene())
    made.per.forEach((p, i) => (p.light.material = controls[i].on ? k.on : k.off))
  }, [made, controls])
  useFrame((dt) => {
    if (!made) return
    CRACS.forEach((c, i) => {
      if (!still) angle[i] += dt * units[i].fan * 11 * pace
      for (const e of [0, 1]) put(made.fans.buf, i * 2 + e, (c.x + 1) * DX, RACK_H + 0.01, mid(c.z) + (e ? 0.28 : -0.28), -angle[i])
    })
    made.fans.done()
  })
  return null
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
const addedMat = perScene((scene) => basic(scene, 'added', '#ffffff'))
function Added({ hall, except }: { hall: number; except: string | null }) {
  const list = useAdded(hall).filter((d) => d.id !== except)
  const key = list.map((d) => `${d.id}:${d.rack}:${d.u}`).join(',')
  useNodes((scene) => {
    if (!list.length) return null
    const T = 0.018
    const g = Geo.mergeMany(list.flatMap((d) => {
      const { center: [x, y, z], w, h } = addedBox(d)
      return [[0, h / 2, w, T], [0, -h / 2, w, T], [w / 2, 0, T, h + T], [-w / 2, 0, T, h + T]].map(([dx, dy, sx, sy]) => box(sx, sy, T).translate(x + dx, y + dy, z))
    }))
    const m = g.mesh('added', scene)
    m.material = addedMat(scene)
    m.isPickable = false
    return m
  }, [key])
  return null
}

const labelMaterial = perScene((scene) => basic(scene, 'rack-label', '#ffffff', { map: assets(scene).labels }))

/** 홀마다 따로 갖는 랙×U 온도표 */
function useRackMap(hall: number, scene: Scene): RackMap {
  const snap = useApp((s) => s.halls[hall].snap)
  const map = useMemo(() => createRackMap(scene), [scene])
  useEffect(() => () => map.tex.dispose(), [map])
  useEffect(() => {
    fillRackMap(map, snap.layout, snap.deviceT, (r, u) => snap.inletT[r * RACK_LEVELS + Math.floor((u * RACK_LEVELS) / RACK_U)])
  }, [snap, map])
  return map
}

function HallBody({ hall, place, focus, device, layers, cracs, onPick, onDevice, onCrac }: HallProps) {
  const inside = isInside(place)
  const snap = useApp((s) => s.halls[hall].snap)
  const { scene } = useStage()
  useNodes((scene) => {
    const labels = meshOf(scene, 'labels', labelGeometry())
    labels.material = labelMaterial(scene)
    const roofs = meshOf(scene, 'roofs', roofGeometry())
    roofs.material = roofMaterial(scene)
    return [labels, roofs].map(freeze)
  }, [])
  const rack = useRackMap(hall, scene)
  const tex = useMemo<FaceTextures>(() => ({ ...assets(scene), rack: rack.tex }), [scene, rack])
  const open = useApp((s) => (focus && s.hall === hall ? s.rack : -1))
  const pulled = device && snap.layout.devices.some((d) => d.id === device && d.rack === open) ? device : null
  return (
    <>
      <Floor clear={layers.underfloor} />
      {inside && hall % HALLS_PER_AREA === 0 && <Shell />}
      <RackBodies hall={hall} selected={open} rear={place === 'hot'} inside={inside} onPick={onPick} onDevice={onDevice} />
      <Drawers hall={hall} id={pulled} rear={place === 'hot'} look={layers.look} tex={tex} onDevice={onDevice} />
      <RackDoors rear={false} open={place === 'hot' ? -1 : open} />
      <RackDoors rear open={place === 'hot' ? open : -1} />
      <RackFaces hall={hall} rear={false} look={layers.look} tex={tex} />
      <RackFaces hall={hall} rear look={layers.look} tex={tex} />
      {layers.look === 'real' && <RackStrips hall={hall} open={place === 'hot' ? -1 : open} />}
      {layers.look === 'real' && place === 'hall' && !focus && <Batched built={partitions()} cast={false} />}
      <Added hall={hall} except={pulled} />
      <Batched built={fixtures()} />
      {layers.overhead && <Batched built={overhead()} />}
      {inside && <Batched built={ceiling()} cast={false} />}
      <Cracs hall={hall} selected={cracs} onPick={onCrac} />
      {/* 랙을 정면에서 볼 때는 밀폐문 기둥이 열 끝의 랙을 가린다 */}
      {snap.controls.containment && !(focus && place === 'hall') && <Batched built={containment()} cast={false} />}
      {/* 랙을 정면에서 볼 때는 공기의 열이 장비를 뿌옇게 가린다 */}
      {layers.heat && !(focus && place === 'hall') && <HeatVolume hall={hall} inside={inside} />}
      {layers.slice !== 'none' && <Slice hall={hall} mode={layers.slice} pos={layers.slicePos} />}
      {layers.airflow && (layers.flow === 'lines' ? <Streamlines key={place} hall={hall} place={place} /> : <Airflow key={place} hall={hall} place={place} />)}
      {/* 냉복도에서는 타공 타일에서 피어오르는 찬 공기를 안개로 함께 보여 준다 */}
      {layers.airflow && place === 'aisle' && <Mist hall={hall} />}
    </>
  )
}

interface HallProps {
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
}

export function Hall(props: HallProps) {
  return (
    <Group position={toWorld(props.hall, [0, 0, 0])} rotationY={HALL_TURN}>
      <HallBody {...props} />
    </Group>
  )
}
