/** 3D 공간의 온습도계: 기기 모형, 값 카드, 설치할 위치 고르기, 목록 */
import { Matrix, TransformNode, type DynamicTexture } from './babylon'
import { useEffect, useRef, useState } from 'react'
import { HALLS, ROOM } from '../model/layout'
import { HEIGHTS, clearPath, findSpot, read, useSensors, type Sensor, type Spot } from '../sensors'
import { useApp } from '../store'
import { Slider } from '../ui/parts'
import { Batch, meshOf, once } from './batch'
import { useFrame, useNodes, useStage } from './engine'
import { cylinder, plane } from './geo'
import { basic, materials, std } from './materials'
import { Tag } from './Tags'
import { canvasTexture, perScene, redraw } from './textures'
import { toLocal, toWorld, turn, unturn, type Pose, type V3 } from './world'

/** 정면이 +z를 향하는 본체 */
const body = once(() =>
  new Batch()
    .box('white', 0, 0, 0, 0.2, 0.24, 0.035)
    .box('gray', 0, 0, -0.008, 0.214, 0.254, 0.026)
    .cyl('steel', [0, 0.12, 0], [0, 0.17, 0], 0.012, 10)
    .build(),
)
const screen = once(() => plane(0.168, 0.194))
const stand = once(() => cylinder(0.15, 0.16, 0.03, 24))
const pole = once(() => cylinder(0.012, 0.012, 1, 10))
const poleMats = perScene((scene) => ({
  pole: std(scene, 'pole', '#b4babe', 0.4, 0.6),
  base: std(scene, 'stand', '#626c74', 0.5),
}))

/** 값이 찍히는 액정 */
function drawDisplay(t: DynamicTexture, a: string, b: string) {
  redraw(t, (g) => {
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
  })
}

function Device({ spot, name, inside, selected, onSelect }: { spot: Spot; name: string; inside: boolean; selected?: boolean; onSelect?(): void }) {
  const snap = useApp((s) => s.halls[spot.hall].snap)
  const { t, rh } = read(snap, spot.at)
  const [seen, setSeen] = useState(true)
  const at = toWorld(spot.hall, spot.at)
  const normal = turn(spot.normal)
  const drop = spot.mount === 'stand' ? spot.at[1] : spot.mount === 'top' ? 0.2 : 0
  const made = useNodes((scene) => {
    const root = new TransformNode('meter', scene)
    const head = new TransformNode('meter-head', scene)
    head.parent = root
    const m = materials(scene)
    const parts = body().map(({ mat, geo }) => {
      const x = meshOf(scene, mat, geo)
      x.material = m[mat]
      x.parent = head
      return x
    })
    const tex = canvasTexture(scene, 256, 296, () => {}, false)
    const lcd = meshOf(scene, 'lcd', screen())
    lcd.material = basic(scene, 'lcd', '#ffffff', { map: tex })
    lcd.position.z = 0.019
    lcd.parent = head
    const k = poleMats(scene)
    const extra = []
    if (drop > 0) {
      const p = meshOf(scene, 'pole', pole())
      p.material = k.pole
      p.scaling.y = drop
      p.position.y = -drop / 2
      p.parent = root
      extra.push(p)
    }
    if (spot.mount === 'stand') {
      const b = meshOf(scene, 'stand', stand())
      b.material = k.base
      b.position.y = 0.015 - spot.at[1]
      b.parent = root
      extra.push(b)
    }
    root.onDisposeObservable.addOnce(() => {
      lcd.material?.dispose()
      tex.dispose()
    })
    return { root, head, tex, nodes: [root, head, ...parts, lcd, ...extra] }
  }, [drop, spot.mount])
  const [a, b] = [`${t.toFixed(1)}°C`, `${rh.toFixed(0)}%`]
  useEffect(() => {
    if (made) drawDisplay(made.tex, a, b)
  }, [made, a, b])
  useEffect(() => {
    made?.root.position.set(...at)
  }, [made, at[0], at[1], at[2]])
  useFrame((_, __, { camera }) => {
    if (!made) return
    // 옆면에 붙인 것은 바깥쪽을, 나머지는 보는 사람을 향한다
    const [x, z] = spot.mount === 'side' ? [normal[0], normal[2]] : [camera.position.x - at[0], camera.position.z - at[2]]
    made.head.rotation.y = Math.atan2(x, z)
    // 통로에서는 랙 너머에 있는 카드를 감춘다
    const v = !inside || clearPath(toLocal(spot.hall, [camera.position.x, camera.position.y, camera.position.z]), spot.at)
    if (v !== seen) setSeen(v)
  })
  return (
    seen && (
      <Tag at={[at[0], at[1] + 0.17, at[2]]} lift={26} small>
        <button className={selected ? 'meter on' : 'meter'} onClick={onSelect}>
          <span>{name}</span>
          <b>{t.toFixed(1)}°C</b>
          <b>{rh.toFixed(0)}%</b>
        </button>
      </Tag>
    )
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
  const { scene, camera, canvas: el, engine } = useStage()
  const [spot, setSpot] = useState<Spot | null>(null)
  const latest = useRef({ halls, onDone })
  latest.current = { halls, onDone }
  useEffect(() => {
    const find = (e: MouseEvent) => {
      const r = el.getBoundingClientRect()
      const k = engine.getRenderWidth() / r.width
      const ray = scene.createPickingRay((e.clientX - r.left) * k, (e.clientY - r.top) * k, Matrix.Identity(), camera)
      const o: V3 = [ray.origin.x, ray.origin.y, ray.origin.z]
      const d: V3 = [ray.direction.x, ray.direction.y, ray.direction.z]
      return latest.current.halls
        .map((h) => findSpot(h, toLocal(h, o), unturn(d)))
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
  }, [el, camera, scene, engine])
  return spot && <Device spot={spot} name="여기에 설치" inside={inside} />
}

/** 온습도계 하나를 가까이서 보는 시점 */
function closeUp(s: Sensor, inside: boolean): Pose {
  const [x, y, z] = s.at
  const t = toWorld(s.hall, s.at)
  const to = (p: V3) => toWorld(s.hall, p)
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
