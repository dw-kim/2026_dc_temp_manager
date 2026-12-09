/** 고른 랙 표시: 빛나는 테두리와 바닥 조명을 두르고 같은 열의 다른 랙은 어둡게 덮는다. */
import { useFrame } from '@react-three/fiber'
import { useMemo } from 'react'
import * as THREE from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { BLOCK, BLOCK_X0, DX, DY, DZ, RACKS, RACK_LEVELS } from '../model/layout'
import { once } from './batch'

const COLOR = '#2fd6ff'
/** 이름판까지 포함한 높이와, 문틀보다 조금 바깥인 깊이 */
const H = RACK_LEVELS * DY + 0.14
const D = 2 * DZ + 0.04

/** 상자의 모서리 12개를 굵기가 있는 막대로 만든다. WebGL의 선은 늘 1픽셀이라 잘 보이지 않는다. */
function cage(t: number) {
  const parts: THREE.BufferGeometry[] = []
  for (const a of [-1, 1]) {
    for (const b of [-1, 1]) {
      parts.push(new THREE.BoxGeometry(DX + t, t, t).translate(0, (a * H) / 2, (b * D) / 2))
      parts.push(new THREE.BoxGeometry(t, H - t, t).translate((a * DX) / 2, 0, (b * D) / 2))
      parts.push(new THREE.BoxGeometry(t, t, D - t).translate((a * DX) / 2, (b * H) / 2, 0))
    }
  }
  return mergeGeometries(parts)
}
/** 안쪽부터 심지와 번지는 빛 두 겹. 통로 안에서는 가까워서 장비를 덮지 않게 가늘게 그린다. */
const wide = once(() => [cage(0.02), cage(0.045), cage(0.08)])
const thin = once(() => [cage(0.007), cage(0.016), cage(0.03)])

/** 랙 앞 바닥에 깔리는 빛. 더하기로 섞으므로 검은 쪽은 사라진다. */
const pool = once(() => {
  const g = new THREE.PlaneGeometry(DX * 1.5, 1).rotateX(-Math.PI / 2).translate(0, 0, 0.5)
  const z = g.attributes.position
  const c = new THREE.Color()
  g.setAttribute('color', new THREE.Float32BufferAttribute(Array.from({ length: z.count }, (_, i) => c.set(COLOR).multiplyScalar(z.getZ(i) < 0.5 ? 1 : 0).toArray()).flat(), 3))
  return g
})

export function SelectedRack({ rack, rear, inside }: { rack: number; rear: boolean; inside: boolean }) {
  const r = RACKS[rack]
  const still = useMemo(() => matchMedia('(prefers-reduced-motion: reduce)').matches, [])
  const glow = useMemo(() => {
    const light = (opacity: number, vertexColors = false) =>
      new THREE.MeshBasicMaterial({ color: vertexColors ? '#ffffff' : COLOR, vertexColors, transparent: true, opacity, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false })
    return [light(0.35), light(0.16), light(0.5, true)]
  }, [])
  useFrame(({ clock }) => {
    const k = still ? 1 : 0.75 + 0.25 * Math.sin(clock.elapsedTime * 3)
    glow[0].opacity = 0.35 * k
    glow[1].opacity = 0.16 * k
    glow[2].opacity = 0.5 * k
  })
  const [core, halo, outer] = (inside ? thin : wide)()
  const z = (r.row.z + 1) * DZ
  const dir = rear ? -r.row.facing : r.row.facing
  /** 같은 열에서 고른 랙을 뺀 나머지 구간(칸) */
  const rest = BLOCK_X0.flatMap((x0) => (r.x < x0 || r.x >= x0 + BLOCK ? [[x0, x0 + BLOCK]] : [[x0, r.x], [r.x + 1, x0 + BLOCK]])).filter(([a, b]) => b > a)
  return (
    <>
      <group position={[(r.x + 0.5) * DX, H / 2, z]}>
        <mesh geometry={core} dispose={null} raycast={() => null}>
          <meshBasicMaterial color={COLOR} toneMapped={false} />
        </mesh>
        <mesh geometry={halo} material={glow[0]} dispose={null} raycast={() => null} />
        <mesh geometry={outer} material={glow[1]} dispose={null} raycast={() => null} />
      </group>
      <mesh geometry={pool()} material={glow[2]} dispose={null} position={[(r.x + 0.5) * DX, 0.012, z + dir * DZ]} rotation-y={dir === 1 ? 0 : Math.PI} raycast={() => null} />
      {rest.map(([a, b]) => (
        <mesh key={a} position={[((a + b) / 2) * DX, H / 2, z]} raycast={() => null}>
          <boxGeometry args={[(b - a) * DX - 0.004, H + 0.01, 2 * DZ + 0.03]} />
          <meshBasicMaterial color="#050a10" transparent opacity={0.55} depthWrite={false} />
        </mesh>
      ))}
    </>
  )
}
