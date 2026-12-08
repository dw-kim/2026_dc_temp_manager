/** 3D 공간의 온습도계: 기기 모형, 값 카드, 설치할 위치 고르기, 목록 */
import { useFrame, useThree } from '@react-three/fiber'
import { useEffect, useMemo, useRef, useState } from 'react'
import * as THREE from 'three'
import { HALLS, ROOM } from '../model/layout'
import { HEIGHTS, clearPath, findSpot, read, useSensors, type Sensor, type Spot } from '../sensors'
import { useApp } from '../store'
import { Slider } from '../ui/parts'
import { Batch, Batched, once } from './batch'
import { Tag } from './Tags'
import { canvasTexture } from './textures'
import { hallOrigin, type Pose, type V3 } from './world'

const world = (s: Spot): V3 => hallOrigin(s.hall).map((o, i) => o + s.at[i]) as V3

/** 정면이 +z를 향하는 본체 */
const body = once(() =>
  new Batch()
    .box('white', 0, 0, 0, 0.2, 0.24, 0.035)
    .box('gray', 0, 0, -0.008, 0.214, 0.254, 0.026)
    .cyl('steel', [0, 0.12, 0], [0, 0.17, 0], 0.012, 10)
    .build(),
)

/** 값이 찍히는 액정 */
function Display({ t, rh }: { t: number; rh: number }) {
  const tex = useMemo(() => canvasTexture(256, 296, () => {}), [])
  useEffect(() => () => tex.dispose(), [tex])
  const [a, b] = [`${t.toFixed(1)}°C`, `${rh.toFixed(0)}%`]
  useEffect(() => {
    const g = (tex.image as HTMLCanvasElement).getContext('2d')!
    g.fillStyle = '#c9d6c4'
    g.fillRect(0, 0, 256, 296)
    g.fillStyle = '#141a14'
    g.textAlign = 'center'
    g.font = '500 30px system-ui, "Malgun Gothic", sans-serif'
    g.fillText('온도', 128, 42)
    g.fillText('습도', 128, 186)
    g.font = '700 74px system-ui, sans-serif'
    g.fillText(a, 128, 116, 240)
    g.fillText(b, 128, 260, 240)
    tex.needsUpdate = true
  }, [tex, a, b])
  return (
    <mesh position-z={0.019} raycast={() => null}>
      <planeGeometry args={[0.168, 0.194]} />
      <meshBasicMaterial map={tex} />
    </mesh>
  )
}

function Device({ spot, name, inside, selected, onSelect }: { spot: Spot; name: string; inside: boolean; selected?: boolean; onSelect?(): void }) {
  const snap = useApp((s) => s.halls[spot.hall].snap)
  const { t, rh } = read(snap, spot.at)
  const head = useRef<THREE.Group>(null)
  const [seen, setSeen] = useState(true)
  const at = world(spot)
  useFrame(({ camera }) => {
    // 옆면에 붙인 것은 바깥쪽을, 나머지는 보는 사람을 향한다
    const [x, z] = spot.mount === 'side' ? [spot.normal[0], spot.normal[2]] : [camera.position.x - at[0], camera.position.z - at[2]]
    head.current!.rotation.y = Math.atan2(x, z)
    // 통로에서는 랙 너머에 있는 카드를 감춘다
    const o = hallOrigin(spot.hall)
    const v = !inside || clearPath(camera.position.toArray().map((c, i) => c - o[i]) as V3, spot.at)
    if (v !== seen) setSeen(v)
  })
  const drop = spot.mount === 'stand' ? spot.at[1] : spot.mount === 'top' ? 0.2 : 0
  return (
    <>
      <group position={at}>
        <group ref={head}>
          <Batched built={body()} cast={false} />
          <Display t={t} rh={rh} />
        </group>
        {drop > 0 && (
          <mesh position={[0, -drop / 2, 0]} raycast={() => null}>
            <cylinderGeometry args={[0.012, 0.012, drop, 10]} />
            <meshStandardMaterial color="#b4babe" roughness={0.4} metalness={0.6} />
          </mesh>
        )}
        {spot.mount === 'stand' && (
          <mesh position={[0, 0.015 - spot.at[1], 0]} raycast={() => null}>
            <cylinderGeometry args={[0.15, 0.16, 0.03, 24]} />
            <meshStandardMaterial color="#626c74" roughness={0.5} />
          </mesh>
        )}
      </group>
      {seen && (
        <Tag at={[at[0], at[1] + 0.17, at[2]]} lift={26} small>
          <button className={selected ? 'meter on' : 'meter'} onClick={onSelect}>
            <span>{name}</span>
            <b>{t.toFixed(1)}°C</b>
            <b>{rh.toFixed(0)}%</b>
          </button>
        </Tag>
      )}
    </>
  )
}

/** halls: 온습도계를 보여주고 설치할 수 있는 홀 */
export function Sensors({ halls, inside, adding, onDone }: { halls: number[]; inside: boolean; adding: boolean; onDone(): void }) {
  const { sensors, selected, select } = useSensors()
  return (
    <>
      {sensors.filter((s) => halls.includes(s.hall)).map((s) => (
        <Device key={s.id} spot={s} name={s.name} inside={inside} selected={s.id === selected} onSelect={() => select(s.id)} />
      ))}
      {adding && <Placer halls={halls} inside={inside} onDone={onDone} />}
    </>
  )
}

/** 마우스가 가리키는 곳의 값을 미리 보여주고, 누르면 설치한다 */
function Placer({ halls, inside, onDone }: { halls: number[]; inside: boolean; onDone(): void }) {
  const el = useThree((s) => s.gl.domElement)
  const camera = useThree((s) => s.camera)
  const [spot, setSpot] = useState<Spot | null>(null)
  const latest = useRef({ halls, onDone })
  latest.current = { halls, onDone }
  useEffect(() => {
    const ray = new THREE.Raycaster()
    const find = (e: MouseEvent) => {
      const r = el.getBoundingClientRect()
      ray.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, 1 - ((e.clientY - r.top) / r.height) * 2), camera)
      const { origin, direction } = ray.ray
      return latest.current.halls
        .map((h) => findSpot(h, origin.toArray().map((v, i) => v - hallOrigin(h)[i]) as V3, direction.toArray()))
        .filter((s) => s !== null)
        .sort((a, b) => a.dist - b.dist)[0] ?? null
    }
    let down = [0, 0]
    const onDown = (e: PointerEvent) => (down = [e.clientX, e.clientY])
    const onMove = (e: PointerEvent) => setSpot(e.buttons ? null : find(e))
    const onLeave = () => setSpot(null)
    const onClick = (e: MouseEvent) => {
      // 설치하려고 누른 것이 랙 선택으로 이어지지 않게 한다
      e.stopPropagation()
      if (Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 4) return
      const s = find(e)
      if (!s) return
      useSensors.getState().add(s)
      latest.current.onDone()
    }
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && latest.current.onDone()
    el.addEventListener('pointerdown', onDown)
    el.addEventListener('pointermove', onMove)
    el.addEventListener('pointerleave', onLeave)
    el.addEventListener('click', onClick)
    window.addEventListener('keydown', onKey)
    const cursor = el.style.cursor
    el.style.cursor = 'crosshair'
    return () => {
      el.removeEventListener('pointerdown', onDown)
      el.removeEventListener('pointermove', onMove)
      el.removeEventListener('pointerleave', onLeave)
      el.removeEventListener('click', onClick)
      window.removeEventListener('keydown', onKey)
      el.style.cursor = cursor
    }
  }, [el, camera])
  return spot && <Device spot={spot} name="여기에 설치" inside={inside} />
}

/** 온습도계 하나를 가까이서 보는 시점 */
function closeUp(s: Sensor, inside: boolean): Pose {
  const [x, y, z] = s.at
  const t = world(s)
  const to = (p: V3): V3 => p.map((v, i) => v + t[i] - s.at[i]) as V3
  if (!inside) {
    const [nx, nz] = s.mount === 'side' ? [s.normal[0], s.normal[2]] : [0, 1]
    return { p: to([x + nx * 3 + 1, y + 4.6, z + nz * 3 + (nz ? 0 : 1)]), t, fov: 36 }
  }
  // 붙인 것은 통로 폭 안에서 정면으로, 세운 것은 가려지지 않는 쪽에서 본다
  const [nx, , nz] = s.normal
  const tries: V3[] = s.mount === 'side' ? [[nx * 0.9 + nz * 0.3, 0.1, nz * 0.9 + nx * 0.3], [nx * 0.9, 0.1, nz * 0.9], [nx * 0.5, 0.1, nz * 0.5]] : [[1.3, 0.1, 0], [-1.3, 0.1, 0], [0, 0.1, 1.3], [0, 0.1, -1.3]]
  const p = tries
    .map(([a, b, c]): V3 => [x + a, Math.min(ROOM.h - 0.2, y + b), z + c])
    .find((q) => q[0] > 0.1 && q[0] < ROOM.w - 0.1 && q[2] > 0.1 && q[2] < ROOM.d - 0.1 && clearPath(q, s.at))
  return { p: to(p ?? [x + 0.1, y + 0.5, z]), t, fov: 60 }
}

export function SensorPanel({ halls, inside, onLook }: { halls: number[]; inside: boolean; onLook(p: Pose): void }) {
  const { sensors, selected, select, update, remove } = useSensors()
  const state = useApp((s) => s.halls)
  const list = sensors.filter((s) => halls.includes(s.hall))
  const cur = list.find((s) => s.id === selected)
  if (!list.length) return <p className="muted">설치한 온습도계가 없습니다. 화면 왼쪽의 ‘온습도계 추가’를 누르고 원하는 위치를 고르세요.</p>
  return (
    <section className="sensors" aria-label="온습도계">
      <table>
        <thead>
          <tr><th>이름</th><th>온도</th><th>습도</th></tr>
        </thead>
        <tbody>
          {list.map((s) => {
            const { t, rh } = read(state[s.hall].snap, s.at)
            return (
              <tr key={s.id} className={s === cur ? 'sel' : ''}>
                <td className="wrap">
                  <button className="link" aria-pressed={s === cur} onClick={() => select(s === cur ? null : s.id)}>{s.name}</button>
                  {halls.length > 1 && ` ${HALLS[s.hall].id}`}
                </td>
                <td>{t.toFixed(1)}°C</td>
                <td>{rh.toFixed(0)}%</td>
              </tr>
            )
          })}
        </tbody>
      </table>
      {cur && (
        <div className="form">
          <label>
            이름
            <input type="text" maxLength={20} value={cur.name} onChange={(e) => update(cur.id, { name: e.target.value })} />
          </label>
          {cur.mount !== 'top' && (
            <Slider
              label="높이" unit="m" step={0.1} min={HEIGHTS[cur.mount][0]} max={HEIGHTS[cur.mount][1]} value={+cur.at[1].toFixed(1)}
              onChange={(y) => update(cur.id, { at: [cur.at[0], y, cur.at[2]] })}
            />
          )}
          <div className="actions">
            <button onClick={() => onLook(closeUp(cur, inside))}>가까이 보기</button>
            <button onClick={() => remove(cur.id)}>삭제</button>
          </div>
        </div>
      )}
    </section>
  )
}
