/** 고른 랙 표시: 빛나는 테두리와 바닥 조명을 두르고 같은 열의 다른 랙은 어둡게 덮는다. */
import { useMemo } from 'react'
import { BLOCK, BLOCK_X0, DX, DY, DZ, RACKS, RACK_LEVELS } from '../model/layout'
import { meshOf, once } from './batch'
import { useFrame, useNodes } from './engine'
import { box, Geo, plane } from './geo'
import { basic } from './materials'
import { perScene } from './textures'

const COLOR = '#2fd6ff'
/** 이름판까지 포함한 높이와, 문틀보다 조금 바깥인 깊이 */
const H = RACK_LEVELS * DY + 0.14
const D = 2 * DZ + 0.04

/** 상자의 모서리 12개를 굵기가 있는 막대로 만든다. WebGL의 선은 늘 1픽셀이라 잘 보이지 않는다. */
function cage(t: number) {
  const parts: Geo[] = []
  for (const a of [-1, 1]) {
    for (const b of [-1, 1]) {
      parts.push(box(DX + t, t, t).translate(0, (a * H) / 2, (b * D) / 2))
      parts.push(box(t, H - t, t).translate((a * DX) / 2, 0, (b * D) / 2))
      parts.push(box(t, t, D - t).translate((a * DX) / 2, (b * H) / 2, 0))
    }
  }
  return Geo.merge(parts)
}
/** 안쪽부터 심지와 번지는 빛 두 겹. 통로 안에서는 가까워서 장비를 덮지 않게 가늘게 그린다. */
const wide = once(() => [cage(0.02), cage(0.045), cage(0.08)])
const thin = once(() => [cage(0.007), cage(0.016), cage(0.03)])

/** 랙 앞 바닥에 깔리는 빛. 더하기로 섞으므로 검은 쪽은 사라진다. */
const pool = once(() => {
  const g = plane(DX * 1.5, 1).rotateX(-Math.PI / 2).translate(0, 0, 0.5)
  const z = (i: number) => g.pos[i * 3 + 2]
  g.extra.color = [Array.from({ length: g.count }, (_, i) => (z(i) < 0.5 ? [1, 1, 1, 1] : [0, 0, 0, 1])).flat(), 4]
  return g
})
const dim = once(() => box(1, 1, 1))

const mats = perScene((scene) => ({
  core: basic(scene, 'sel-core', COLOR),
  halo: basic(scene, 'sel-halo', COLOR, { opacity: 0.35, additive: true, depthWrite: false }),
  outer: basic(scene, 'sel-outer', COLOR, { opacity: 0.16, additive: true, depthWrite: false }),
  pool: basic(scene, 'sel-pool', COLOR, { opacity: 0.5, additive: true, depthWrite: false }),
  dim: basic(scene, 'sel-dim', '#050a10', { opacity: 0.55, depthWrite: false }),
}))

export function SelectedRack({ rack, rear, inside }: { rack: number; rear: boolean; inside: boolean }) {
  const r = RACKS[rack]
  const still = useMemo(() => matchMedia('(prefers-reduced-motion: reduce)').matches, [])
  const z = (r.row.z + 1) * DZ
  const dir = rear ? -r.row.facing : r.row.facing
  /** 같은 열에서 고른 랙을 뺀 나머지 구간(칸) */
  const rest = BLOCK_X0.flatMap((x0) => (r.x < x0 || r.x >= x0 + BLOCK ? [[x0, x0 + BLOCK]] : [[x0, r.x], [r.x + 1, x0 + BLOCK]])).filter(([a, b]) => b > a)
  const m = useNodes((scene) => {
    const k = mats(scene)
    const [core, halo, outer] = (inside ? thin : wide)()
    const at = (x: number) => [x, H / 2, z] as const
    const list = [
      Object.assign(meshOf(scene, 'sel', core), { material: k.core }),
      Object.assign(meshOf(scene, 'sel', halo), { material: k.halo }),
      Object.assign(meshOf(scene, 'sel', outer), { material: k.outer }),
    ]
    for (const c of list) c.position.set(...at((r.x + 0.5) * DX))
    // 심지만 빛 번짐 효과를 받는다
    list[0].metadata = { glow: true }
    const p = meshOf(scene, 'pool', pool())
    p.material = k.pool
    p.position.set((r.x + 0.5) * DX, 0.012, z + dir * DZ)
    p.rotation.y = dir === 1 ? 0 : Math.PI
    const dims = rest.map(([a, b]) => {
      const d = meshOf(scene, 'dim', dim())
      d.material = k.dim
      d.position.set(((a + b) / 2) * DX, H / 2, z)
      d.scaling.set((b - a) * DX - 0.004, H + 0.01, 2 * DZ + 0.03)
      return d
    })
    return [...list, p, ...dims]
  }, [rack, rear, inside])
  useFrame((_, time, { scene }) => {
    if (!m) return
    const k = still ? 1 : 0.75 + 0.25 * Math.sin(time * 3)
    const g = mats(scene)
    g.halo.alpha = 0.35 * k
    g.outer.alpha = 0.16 * k
    g.pool.alpha = 0.5 * k
  })
  return null
}
