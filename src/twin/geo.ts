/**
 * 메시가 되기 전의 형상. 좌표를 옮기고 돌리고 합친 뒤 Babylon 메시로 만든다.
 * 형상 안에서는 바깥에서 봤을 때 반시계 방향을 앞면으로 다루고, 만든 형상은 법선에 맞춰 감는 방향을 바로잡는다.
 * 오른손 좌표계의 Babylon은 시계 방향을 앞면으로 그리므로 메시로 내보낼 때 뒤집는다.
 */
import { Curve3, Mesh, Quaternion, Vector3, VertexData, type Scene } from './babylon'
import type { V3 } from './world'

export class Geo {
  constructor(
    public pos: number[] = [],
    public nrm: number[] = [],
    public uv: number[] = [],
    public idx: number[] = [],
    /** 꼭짓점마다 붙는 추가 값. 이름 → [값들, 성분 수] */
    public extra: Record<string, [number[], number]> = {},
  ) {}

  get count() {
    return this.pos.length / 3
  }

  static from(v: VertexData) {
    return new Geo(Array.from(v.positions!), Array.from(v.normals!), Array.from(v.uvs ?? new Array((v.positions!.length / 3) * 2).fill(0)), Array.from(v.indices!)).fixWinding()
  }

  clone() {
    return new Geo([...this.pos], [...this.nrm], [...this.uv], [...this.idx], Object.fromEntries(Object.entries(this.extra).map(([k, [a, n]]) => [k, [[...a], n]])))
  }

  translate(x: number, y: number, z: number) {
    for (let i = 0; i < this.pos.length; i += 3) {
      this.pos[i] += x
      this.pos[i + 1] += y
      this.pos[i + 2] += z
    }
    return this
  }

  scale(x: number, y = x, z = x) {
    for (let i = 0; i < this.pos.length; i += 3) {
      this.pos[i] *= x
      this.pos[i + 1] *= y
      this.pos[i + 2] *= z
      // 법선은 역비례로 늘인 뒤 다시 길이를 1로
      const [a, b, c] = [this.nrm[i] / x, this.nrm[i + 1] / y, this.nrm[i + 2] / z]
      const l = Math.hypot(a, b, c) || 1
      this.nrm[i] = a / l
      this.nrm[i + 1] = b / l
      this.nrm[i + 2] = c / l
    }
    if (x * y * z < 0) this.flip()
    return this
  }

  rotate(q: Quaternion) {
    const v = new Vector3()
    for (const a of [this.pos, this.nrm])
      for (let i = 0; i < a.length; i += 3) {
        v.set(a[i], a[i + 1], a[i + 2]).rotateByQuaternionToRef(q, v)
        a[i] = v.x
        a[i + 1] = v.y
        a[i + 2] = v.z
      }
    return this
  }

  /** 오른손 좌표계에서 축을 중심으로 반시계 방향(three.js와 같은 방향) */
  rotateX(a: number) {
    return this.rotate(Quaternion.RotationAxis(Vector3.Right(), a))
  }
  rotateY(a: number) {
    return this.rotate(Quaternion.RotationAxis(Vector3.Up(), a))
  }
  rotateZ(a: number) {
    return this.rotate(Quaternion.RotationAxis(new Vector3(0, 0, 1), a))
  }

  flip() {
    for (let i = 0; i < this.idx.length; i += 3) [this.idx[i + 1], this.idx[i + 2]] = [this.idx[i + 2], this.idx[i + 1]]
    return this
  }

  /** 삼각형마다 면 방향이 꼭짓점 법선과 같은 쪽이 되도록 감는 방향을 맞춘다 */
  fixWinding() {
    const p = this.pos
    const n = this.nrm
    for (let t = 0; t < this.idx.length; t += 3) {
      const [a, b, c] = [this.idx[t] * 3, this.idx[t + 1] * 3, this.idx[t + 2] * 3]
      const [ux, uy, uz] = [p[b] - p[a], p[b + 1] - p[a + 1], p[b + 2] - p[a + 2]]
      const [vx, vy, vz] = [p[c] - p[a], p[c + 1] - p[a + 1], p[c + 2] - p[a + 2]]
      const [fx, fy, fz] = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx]
      const dot = fx * (n[a] + n[b] + n[c]) + fy * (n[a + 1] + n[b + 1] + n[c + 1]) + fz * (n[a + 2] + n[b + 2] + n[c + 2])
      if (dot < 0) [this.idx[t + 1], this.idx[t + 2]] = [this.idx[t + 2], this.idx[t + 1]]
    }
    return this
  }

  /** 꼭짓점을 옮긴 뒤 법선을 면에서 다시 구한다. 감는 방향이 바깥 기준이어야 한다. */
  normals() {
    const p = this.pos
    const n = new Array(p.length).fill(0)
    for (let t = 0; t < this.idx.length; t += 3) {
      const [a, b, c] = [this.idx[t] * 3, this.idx[t + 1] * 3, this.idx[t + 2] * 3]
      const [ux, uy, uz] = [p[b] - p[a], p[b + 1] - p[a + 1], p[b + 2] - p[a + 2]]
      const [vx, vy, vz] = [p[c] - p[a], p[c + 1] - p[a + 1], p[c + 2] - p[a + 2]]
      const f = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx]
      for (const k of [a, b, c]) for (let j = 0; j < 3; j++) n[k + j] += f[j]
    }
    for (let k = 0; k < n.length; k += 3) {
      const l = Math.hypot(n[k], n[k + 1], n[k + 2]) || 1
      n[k] /= l
      n[k + 1] /= l
      n[k + 2] /= l
    }
    this.nrm = n
    return this
  }

  /** 모든 꼭짓점에 같은 추가 값을 붙인다 */
  attr(name: string, value: number[]) {
    this.extra[name] = [Array.from({ length: this.count }, () => value).flat(), value.length]
    return this
  }

  static merge(list: Geo[]) {
    const out = new Geo()
    const names = new Set(list.flatMap((g) => Object.keys(g.extra)))
    for (const k of names) out.extra[k] = [[], list.find((g) => g.extra[k])!.extra[k][1]]
    for (const g of list) {
      const base = out.count
      out.pos.push(...g.pos)
      out.nrm.push(...g.nrm)
      out.uv.push(...g.uv)
      for (const i of g.idx) out.idx.push(i + base)
      for (const k of names) {
        const [a, n] = out.extra[k]
        a.push(...(g.extra[k]?.[0] ?? new Array(g.count * n).fill(0)))
      }
    }
    return out
  }

  /** 큰 배열도 스택이 넘치지 않게 합친다 */
  static mergeMany(list: Geo[]) {
    const out = new Geo()
    let base = 0
    const pos: number[][] = [], nrm: number[][] = [], uv: number[][] = [], idx: number[][] = []
    for (const g of list) {
      pos.push(g.pos)
      nrm.push(g.nrm)
      uv.push(g.uv)
      idx.push(g.idx.map((i) => i + base))
      base += g.count
    }
    out.pos = pos.flat()
    out.nrm = nrm.flat()
    out.uv = uv.flat()
    out.idx = idx.flat()
    return out
  }

  /** 오른손 좌표계 장면에서 반시계 방향이 앞면이 되도록 넘긴다 */
  vertexData() {
    const v = new VertexData()
    v.positions = new Float32Array(this.pos)
    v.normals = new Float32Array(this.nrm)
    v.uvs = new Float32Array(this.uv)
    const idx = this.idx.slice()
    for (let i = 0; i < idx.length; i += 3) [idx[i + 1], idx[i + 2]] = [idx[i + 2], idx[i + 1]]
    v.indices = this.count > 65535 ? new Uint32Array(idx) : new Uint16Array(idx)
    return v
  }

  mesh(name: string, scene: Scene) {
    const m = new Mesh(name, scene)
    this.vertexData().applyToMesh(m, false)
    for (const [k, [a, n]] of Object.entries(this.extra)) m.setVerticesData(k, new Float32Array(a), false, n)
    return m
  }
}

// ── 기본 형상. 모두 원점 중심이다. ───────────────────────────────
export const box = (w: number, h: number, d: number) => Geo.from(VertexData.CreateBox({ width: w, height: h, depth: d }))

/** xy 평면, 법선 +z. uv는 왼쪽 아래가 (0, 0) */
export function plane(w: number, h: number) {
  const [x, y] = [w / 2, h / 2]
  return new Geo([-x, -y, 0, x, -y, 0, x, y, 0, -x, y, 0], [0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1], [0, 0, 1, 0, 1, 1, 0, 1], [0, 1, 2, 0, 2, 3])
}

/** y축을 따라 선 원기둥. top이 +y쪽 반지름 */
export const cylinder = (top: number, bottom: number, h: number, seg = 14, open = false) =>
  Geo.from(VertexData.CreateCylinder({ height: h, diameterTop: 2 * top, diameterBottom: 2 * bottom, tessellation: seg, cap: open ? Mesh.NO_CAP : Mesh.CAP_ALL } as Parameters<typeof VertexData.CreateCylinder>[0]))

export const sphere = (r: number, seg = 10) => Geo.from(VertexData.CreateSphere({ diameter: 2 * r, segments: Math.max(2, Math.round(seg / 2)) }))

/** xz 평면에 누운 고리 */
export const torus = (r: number, tube: number, seg = 32) => Geo.from(VertexData.CreateTorus({ diameter: 2 * r, thickness: 2 * tube, tessellation: seg }))

export const icosphere = (r: number, subdivisions: number) => Geo.from(VertexData.CreateIcoSphere({ radius: r, subdivisions, flat: false }))

/** 모서리를 둥글린 상자. 구를 상자 모양으로 펴서 만든다. */
export function roundedBox(w: number, h: number, d: number, r: number, seg = 12) {
  const g = sphere(1, seg * 2)
  const half = [w / 2, h / 2, d / 2]
  const inner = half.map((v) => Math.max(0, v - r))
  for (let i = 0; i < g.pos.length; i += 3) {
    const v = [g.pos[i], g.pos[i + 1], g.pos[i + 2]]
    const m = Math.max(...v.map(Math.abs)) || 1
    const c = v.map((x, k) => (x / m) * half[k])
    const q = c.map((x, k) => Math.max(-inner[k], Math.min(inner[k], x)))
    let n = c.map((x, k) => x - q[k])
    const l = Math.hypot(...n)
    n = l > 1e-6 ? n.map((x) => x / l) : v.map((x) => x / (Math.hypot(...v) || 1))
    for (let k = 0; k < 3; k++) {
      g.pos[i + k] = q[k] + n[k] * r
      g.nrm[i + k] = n[k]
    }
  }
  return g.fixWinding()
}

/** 점들을 지나는 부드러운 관 */
export function tube(points: V3[], samples: number, r: number, radial = 5) {
  const curve = Curve3.CreateCatmullRomSpline(points.map((p) => new Vector3(...p)), Math.ceil(samples / (points.length - 1)), false).getPoints()
  const g = new Geo()
  let normal = new Vector3(0, 1, 0)
  curve.forEach((p, i) => {
    const t = curve[Math.min(i + 1, curve.length - 1)].subtract(curve[Math.max(i - 1, 0)]).normalize()
    // 이전 고리의 방향을 이어 받아 비틀리지 않게 한다
    let side = Vector3.Cross(t, normal)
    if (side.length() < 1e-4) side = Vector3.Cross(t, new Vector3(1, 0, 0))
    side.normalize()
    normal = Vector3.Cross(side, t).normalize()
    for (let k = 0; k <= radial; k++) {
      const a = (k / radial) * Math.PI * 2
      const n = normal.scale(Math.cos(a)).add(side.scale(Math.sin(a)))
      g.pos.push(p.x + n.x * r, p.y + n.y * r, p.z + n.z * r)
      g.nrm.push(n.x, n.y, n.z)
      g.uv.push(k / radial, i / (curve.length - 1))
    }
  })
  const ring = radial + 1
  for (let i = 0; i < curve.length - 1; i++)
    for (let k = 0; k < radial; k++) {
      const a = i * ring + k
      g.idx.push(a, a + 1, a + ring, a + 1, a + ring + 1, a + ring)
    }
  return g.fixWinding()
}

/** 모서리만 선으로. 상자의 12개 모서리 */
export function boxEdges(w: number, h: number, d: number): V3[][] {
  const [x, y, z] = [w / 2, h / 2, d / 2]
  const c = (a: number, b: number, e: number): V3 => [a * x, b * y, e * z]
  const out: V3[][] = []
  for (const a of [-1, 1])
    for (const b of [-1, 1]) {
      out.push([c(-1, a, b), c(1, a, b)], [c(a, -1, b), c(a, 1, b)], [c(a, b, -1), c(a, b, 1)])
    }
  return out
}

/** a에서 b로 향하는 방향으로 y축을 돌리는 회전 */
export function alignY(dir: Vector3) {
  const up = Vector3.Up()
  const d = dir.normalizeToNew()
  const dot = Vector3.Dot(up, d)
  if (dot > 0.99999) return Quaternion.Identity()
  if (dot < -0.99999) return Quaternion.RotationAxis(Vector3.Right(), Math.PI)
  return Quaternion.RotationAxis(Vector3.Cross(up, d).normalize(), Math.acos(dot))
}
