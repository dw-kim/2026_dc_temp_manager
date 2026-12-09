/** 같은 재질의 작은 부품들을 하나의 메시로 합쳐 그리는 도구 */
import { useMemo } from 'react'
import * as THREE from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { materials, type MatName } from './materials'
import type { V3 } from './world'

const UP = new THREE.Vector3(0, 1, 0)

export class Batch {
  private parts = new Map<MatName, THREE.BufferGeometry[]>()

  private dx = 0
  private dz = 0

  /** 이후에 놓는 부품의 원점. 같은 설비를 여러 자리에 되풀이할 때 쓴다. */
  at(dx: number, dz = 0) {
    this.dx = dx
    this.dz = dz
    return this
  }

  add(mat: MatName, g: THREE.BufferGeometry) {
    if (this.dx || this.dz) g.translate(this.dx, 0, this.dz)
    const list = this.parts.get(mat)
    if (list) list.push(g)
    else this.parts.set(mat, [g])
    return this
  }

  /** 중심과 크기로 상자를 놓는다. UV는 미터 단위라 크기가 달라도 질감의 축척이 같다. */
  box(mat: MatName, x: number, y: number, z: number, w: number, h: number, d: number, ry = 0) {
    const g = new THREE.BoxGeometry(w, h, d)
    const p = g.attributes.position
    const n = g.attributes.normal
    const uv = g.attributes.uv
    for (let i = 0; i < p.count; i++) {
      const [px, py, pz] = [p.getX(i) + x, p.getY(i) + y, p.getZ(i) + z]
      if (Math.abs(n.getY(i)) > 0.5) uv.setXY(i, px, pz)
      else uv.setXY(i, Math.abs(n.getX(i)) > 0.5 ? pz : px, py)
    }
    if (ry) g.rotateY(ry)
    return this.add(mat, g.translate(x, y, z))
  }

  /** 양 끝 모서리로 상자를 놓는다 */
  span(mat: MatName, x0: number, y0: number, z0: number, x1: number, y1: number, z1: number) {
    return this.box(mat, (x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2, Math.abs(x1 - x0), Math.abs(y1 - y0), Math.abs(z1 - z0))
  }

  cyl(mat: MatName, a: V3, b: V3, r: number, seg = 14, r2 = r) {
    const va = new THREE.Vector3(...a)
    const d = new THREE.Vector3(...b).sub(va)
    const g = new THREE.CylinderGeometry(r2, r, d.length(), seg)
    g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(UP, d.clone().normalize()))
    return this.add(mat, g.translate(a[0] + d.x / 2, a[1] + d.y / 2, a[2] + d.z / 2))
  }

  ball(mat: MatName, at: V3, r: number, seg = 10) {
    return this.add(mat, new THREE.SphereGeometry(r, seg, Math.ceil(seg * 0.7)).translate(...at))
  }

  /** 꺾이는 배관. 이음매마다 플랜지를 단다. */
  pipe(mat: MatName, pts: V3[], r: number, flange = true) {
    for (let i = 1; i < pts.length; i++) {
      this.cyl(mat, pts[i - 1], pts[i], r)
      if (i < pts.length - 1) this.ball(mat, pts[i], r * 1.04)
      if (!flange) continue
      const a = new THREE.Vector3(...pts[i - 1])
      const d = new THREE.Vector3(...pts[i]).sub(a)
      const len = d.length()
      if (len < r * 8) continue
      d.normalize()
      for (const s of [r * 2, len - r * 2]) {
        const c = a.clone().addScaledVector(d, s - r * 0.15)
        const e = a.clone().addScaledVector(d, s + r * 0.15)
        this.cyl('steel', c.toArray(), e.toArray(), r * 1.35)
      }
    }
    return this
  }

  build() {
    return [...this.parts].map(([mat, list]) => ({ mat, geo: mergeGeometries(list)! }))
  }
}

const NO_SHADOW: MatName[] = ['led', 'strip', 'partition']
export type Built = ReturnType<Batch['build']>

/** 한 번만 만들어 여러 홀이 나눠 쓰는 형상 */
export function once<T>(make: () => T) {
  let v: T | undefined
  return () => (v ??= make())
}

export function Batched({ built, cast = true }: { built: Built; cast?: boolean }) {
  const mats = useMemo(materials, [])
  return built.map(({ mat, geo }) => (
    <mesh key={mat} geometry={geo} material={mats[mat]} castShadow={cast && !NO_SHADOW.includes(mat)} receiveShadow raycast={() => null} dispose={null} />
  ))
}
