/** 랙 하나를 정면에서 볼 때 마주 보는 앞줄이 가리지 않도록 바닥 위쪽만 잘라낸다. */
import * as THREE from 'three'
import { DZ, RACKS } from '../model/layout'
import { materials } from './materials'
import { toWorld, turn } from './world'

const FAR = 1e6
/** 직접 만든 셰이더에서 쓰는 앞쪽 평면 (법선, 상수). 값이 음수인 쪽이 잘린다. */
export const cutUniform = { value: new THREE.Vector4(0, 0, 0, FAR) }
/** 두 평면의 바깥쪽에 함께 들어가는 부분(통로 건너편이면서 바닥보다 위)만 사라진다 */
const front = new THREE.Plane(new THREE.Vector3(0, 0, -1), FAR)
const above = new THREE.Plane(new THREE.Vector3(0, -1, 0), FAR)

export function cuttable<T extends THREE.Material>(m: T) {
  m.clippingPlanes = [front, above]
  m.clipIntersection = true
  return m
}
let ready = false
/** 잘라낸 바닥 높이. 다시 보여줄 때 여기서부터 잘린 높이를 올린다. */
let floorY = 0
/** 지금 잘라낸 곳이 있는지 */
export const cutActive = () => front.constant !== FAR
/** 이 높이까지 보이면 잘린 것(랙·분전반·배관)이 모두 드러난다 */
export const CUT_TOP = 3.2
/** 잘라낸 부분을 바닥에서부터 h(m)까지 다시 보여준다. 다 보이면 자르기를 끈다. */
export function raiseCutaway(h: number) {
  if (!cutActive()) return
  if (h >= CUT_TOP) return setCutaway(null)
  above.constant = floorY + h
}
export function setCutaway(at: { hall: number; rack: number } | null) {
  if (!ready) Object.values(materials()).forEach(cuttable)
  ready = true
  if (!at) {
    front.constant = above.constant = cutUniform.value.w = FAR
    return
  }
  const { row } = RACKS[at.rack]
  // 통로 폭(2칸)보다 조금 앞에서 자른다
  const edge = new THREE.Vector3(...toWorld(at.hall, [0, 0, (row.z + 1) * DZ + row.facing * 2.9 * DZ]))
  front.setFromNormalAndCoplanarPoint(new THREE.Vector3(...turn([0, 0, -row.facing])), edge)
  floorY = edge.y - 0.005
  above.constant = floorY
  cutUniform.value.set(front.normal.x, front.normal.y, front.normal.z, front.constant)
}
/** 잘려서 보이지 않는 지점인지. 보이지 않는 랙이 눌리지 않게 한다. */
export const isCut = (p: THREE.Vector3) => front.distanceToPoint(p) < 0 && above.distanceToPoint(p) < 0
