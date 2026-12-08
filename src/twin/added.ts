/** 실장 가이드에서 새로 넣은 장비를 3D에서 찾기 */
import { CATALOG, RACK_U, type Device } from '../model/equipment'
import { DX, DY, DZ, RACKS, RACK_LEVELS } from '../model/layout'
import { useApp } from '../store'
import type { V3 } from './world'

/** 이 홀에 새로 넣었고 지금도 실장되어 있는 장비 */
export function useAdded(hall: number): Device[] {
  const added = useApp((s) => s.added)
  const layout = useApp((s) => s.halls[hall].snap.layout)
  const ids = new Set(added?.filter((d) => d.hall === hall).map((d) => d.id))
  return ids.size ? layout.devices.filter((d) => ids.has(d.id)) : []
}

/** 장비 앞면의 가운데(홀 좌표)와 크기 */
export function addedBox(d: Device): { center: V3; w: number; h: number } {
  const { x, row } = RACKS[d.rack]
  // 장비 앞면은 랙 위아래 틀(5cm)을 뺀 높이에 그려진다
  const per = (RACK_LEVELS * DY - 0.1) / RACK_U
  const u = CATALOG[d.type].u
  return { center: [(x + 0.5) * DX, 0.05 + (d.u - 1 + u / 2) * per, (row.z + 1) * DZ + row.facing * (DZ + 0.03)], w: 0.5, h: u * per }
}
