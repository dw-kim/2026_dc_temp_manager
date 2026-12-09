/** 같은 재질의 작은 부품들을 하나의 메시로 합쳐 그리는 도구 */
import { Geometry, Mesh, Vector3, type AbstractMesh, type Scene } from './babylon'
import { useNodes } from './engine'
import { alignY, box, cylinder, Geo, sphere } from './geo'
import { materials, type MatName } from './materials'
import type { V3 } from './world'

export class Batch {
  private parts = new Map<MatName, Geo[]>()

  private dx = 0
  private dz = 0

  /** 이후에 놓는 부품의 원점. 같은 설비를 여러 자리에 되풀이할 때 쓴다. */
  at(dx: number, dz = 0) {
    this.dx = dx
    this.dz = dz
    return this
  }

  add(mat: MatName, g: Geo) {
    if (this.dx || this.dz) g.translate(this.dx, 0, this.dz)
    const list = this.parts.get(mat)
    if (list) list.push(g)
    else this.parts.set(mat, [g])
    return this
  }

  /** 중심과 크기로 상자를 놓는다. UV는 미터 단위라 크기가 달라도 질감의 축척이 같다. */
  box(mat: MatName, x: number, y: number, z: number, w: number, h: number, d: number, ry = 0) {
    const g = box(w, h, d)
    const { pos: p, nrm: n, uv } = g
    for (let i = 0; i < g.count; i++) {
      const [px, py, pz] = [p[i * 3] + x, p[i * 3 + 1] + y, p[i * 3 + 2] + z]
      const [nx, ny] = [n[i * 3], n[i * 3 + 1]]
      if (Math.abs(ny) > 0.5) [uv[i * 2], uv[i * 2 + 1]] = [px, pz]
      else [uv[i * 2], uv[i * 2 + 1]] = [Math.abs(nx) > 0.5 ? pz : px, py]
    }
    if (ry) g.rotateY(ry)
    return this.add(mat, g.translate(x, y, z))
  }

  /** 양 끝 모서리로 상자를 놓는다 */
  span(mat: MatName, x0: number, y0: number, z0: number, x1: number, y1: number, z1: number) {
    return this.box(mat, (x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2, Math.abs(x1 - x0), Math.abs(y1 - y0), Math.abs(z1 - z0))
  }

  /** a에서 b까지의 원기둥. r2는 b쪽 반지름 */
  cyl(mat: MatName, a: V3, b: V3, r: number, seg = 14, r2 = r) {
    const d = new Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2])
    const g = cylinder(r2, r, d.length(), seg).rotate(alignY(d))
    return this.add(mat, g.translate(a[0] + d.x / 2, a[1] + d.y / 2, a[2] + d.z / 2))
  }

  ball(mat: MatName, at: V3, r: number, seg = 10) {
    return this.add(mat, sphere(r, seg).translate(...at))
  }

  /** 꺾이는 배관. 이음매마다 플랜지를 단다. */
  pipe(mat: MatName, pts: V3[], r: number, flange = true) {
    for (let i = 1; i < pts.length; i++) {
      this.cyl(mat, pts[i - 1], pts[i], r)
      if (i < pts.length - 1) this.ball(mat, pts[i], r * 1.04)
      if (!flange) continue
      const a = new Vector3(...pts[i - 1])
      const d = new Vector3(...pts[i]).subtract(a)
      const len = d.length()
      if (len < r * 8) continue
      d.normalize()
      for (const s of [r * 2, len - r * 2]) {
        const c = a.add(d.scale(s - r * 0.15))
        const e = a.add(d.scale(s + r * 0.15))
        this.cyl('steel', [c.x, c.y, c.z], [e.x, e.y, e.z], r * 1.35)
      }
    }
    return this
  }

  build() {
    return [...this.parts].map(([mat, list]) => ({ mat, geo: Geo.mergeMany(list) }))
  }
}

const NO_SHADOW: MatName[] = ['led', 'strip', 'partition']
export type Built = ReturnType<Batch['build']>

/** 한 번만 만들어 여러 홀이 나눠 쓰는 형상 */
export function once<T>(make: () => T) {
  let v: T | undefined
  return () => (v ??= make())
}

/** 형상은 장면마다 한 벌만 올리고 여러 메시가 함께 쓴다. 마지막 메시가 사라지며 함께 버려졌으면 다시 올린다. */
const uploaded = new WeakMap<Scene, WeakMap<Geo, Geometry>>()
export function shared(scene: Scene, geo: Geo) {
  let map = uploaded.get(scene)
  if (!map) uploaded.set(scene, (map = new WeakMap()))
  let g = map.get(geo)
  if (!g || g.isDisposed()) {
    g = new Geometry(`g${Math.random()}`, scene, geo.vertexData(), false)
    for (const [k, [a, n]] of Object.entries(geo.extra)) g.setVerticesData(k, new Float32Array(a), false, n)
    map.set(geo, g)
  }
  return g
}

/** 형상 하나를 공유하는 메시를 만든다 */
export function meshOf(scene: Scene, name: string, geo: Geo) {
  const m = new Mesh(name, scene)
  shared(scene, geo).applyToMesh(m)
  m.isPickable = false
  return m
}

/** 움직이지 않는 메시. 부모 위치가 정해진 뒤 첫 프레임에 세계 행렬을 굳혀 매 프레임 다시 계산하지 않는다. */
export function freeze(m: AbstractMesh) {
  m.getScene().onBeforeRenderObservable.addOnce(() => {
    if (!m.isDisposed()) m.freezeWorldMatrix()
  })
  return m
}

export function Batched({ built, cast = true }: { built: Built; cast?: boolean }) {
  useNodes((scene) => built.map(({ mat, geo }) => {
    const m = meshOf(scene, mat, geo)
    m.material = materials(scene)[mat]
    m.receiveShadows = true
    if (cast && !NO_SHADOW.includes(mat)) castShadow(m)
    return freeze(m)
  }), [built, cast])
  return null
}

// ── 그림자를 드리우는 메시 목록. Lights가 그림자 생성기에 넘긴다. ──────────
interface Shadows {
  casters: Set<AbstractMesh>
  add?(m: AbstractMesh): void
  remove?(m: AbstractMesh): void
}
const shadows = new WeakMap<Scene, Shadows>()
export function shadowsOf(scene: Scene) {
  let s = shadows.get(scene)
  if (!s) shadows.set(scene, (s = { casters: new Set() }))
  return s
}
export function castShadow(m: AbstractMesh) {
  const s = shadowsOf(m.getScene())
  s.casters.add(m)
  s.add?.(m)
  m.onDisposeObservable.addOnce(() => {
    s.casters.delete(m)
    s.remove?.(m)
  })
  return m
}
