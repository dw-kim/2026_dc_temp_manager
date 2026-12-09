/**
 * React와 Babylon.js를 잇는 얇은 층.
 * 장면은 오른손 좌표계로 두어 부지·홀 좌표와 회전을 그대로 쓴다.
 * 컴포넌트는 효과(effect) 안에서 노드를 만들고 정리할 때 지운다.
 */
import { ArcRotateCamera, Color4, Engine, Matrix, Node, Scene, TransformNode, Vector3, type PickingInfo } from './babylon'
import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import type { V3 } from './world'

export interface Stage {
  scene: Scene
  engine: Engine
  camera: ArcRotateCamera
  canvas: HTMLCanvasElement
}
const StageContext = createContext<Stage | null>(null)
export const useStage = () => useContext(StageContext)!
const ParentContext = createContext<TransformNode | null>(null)
/** 이 컴포넌트가 만든 노드를 붙일 부모 */
export const useParent = () => useContext(ParentContext)

/** 클릭을 받는 메시에 붙인다. true를 돌려주면 뒤에 가려진 메시로 넘기지 않는다. */
export type ClickHandler = (hit: PickingInfo) => boolean | void
/** 눌린 지점이 잘려서 보이지 않는 곳인지. cutaway가 정한다. */
let hidden: (p: Vector3) => boolean = () => false
export const setHiddenTest = (f: (p: Vector3) => boolean) => (hidden = f)

export function Viewport({ background, children, fallback }: { background: string; children: ReactNode; fallback: ReactNode }) {
  const holder = useRef<HTMLDivElement>(null)
  const [stage, setStage] = useState<Stage | null>(null)
  const [failed, setFailed] = useState(false)

  useLayoutEffect(() => {
    const canvas = document.createElement('canvas')
    canvas.style.cssText = 'width:100%;height:100%;display:block;outline:none;touch-action:none'
    holder.current!.appendChild(canvas)
    let engine: Engine
    try {
      engine = new Engine(canvas, false, { powerPreference: 'high-performance', stencil: true, preserveDrawingBuffer: false }, false)
    } catch {
      canvas.remove()
      setFailed(true)
      return
    }
    // 고해상도 화면에서도 1.5배까지만 그린다
    engine.setHardwareScalingLevel(1 / Math.min(1.5, Math.max(1, devicePixelRatio)))
    const scene = new Scene(engine)
    scene.useRightHandedSystem = true
    scene.skipPointerMovePicking = true
    // 겹쳐 그리는 표시(묶음 1)도 앞서 그린 물체에 가려지도록 깊이를 남긴다
    scene.setRenderingAutoClearDepthStencil(1, false, false, false)
    const camera = new ArcRotateCamera('camera', 0, 1, 300, Vector3.Zero(), scene)
    camera.fov = (36 * Math.PI) / 180
    camera.minZ = 1
    camera.maxZ = 1200
    camera.setPosition(new Vector3(165, 169, 220))
    // 왼쪽 끌기 = 회전, 오른쪽 끌기 = 이동, 휠 = 보는 거리에 비례해 확대
    camera.wheelDeltaPercentage = 0.01
    camera.panningSensibility = 0
    camera.inertia = 0.82
    camera.panningInertia = 0.82
    camera.attachControl(canvas, true)
    // 끈 만큼만 화면이 따라오도록 이동 감도를 거리마다 바꾼다.
    // 마우스 이동은 CSS 픽셀 단위이고, 관성은 이동을 1/(1-관성)배로 늘리므로 그만큼 나눈다
    scene.onBeforeRenderObservable.add(() => {
      const h = canvas.clientHeight || 1
      const glide = 1 / (1 - camera.panningInertia)
      camera.panningSensibility = (h * glide) / (camera.radius * 2 * Math.tan(camera.fov / 2))
      camera.angularSensibilityX = camera.angularSensibilityY = 900
    })
    const resize = new ResizeObserver(() => engine.resize())
    resize.observe(holder.current!)
    engine.runRenderLoop(() => scene.render())
    // 개발 중에는 브라우저 콘솔에서 장면을 들여다볼 수 있게 둔다
    if (import.meta.env.DEV) Object.assign(window, { scene })
    setStage({ scene, engine, camera, canvas })
    return () => {
      resize.disconnect()
      setStage(null)
      scene.dispose()
      engine.dispose()
      canvas.remove()
    }
  }, [])

  useEffect(() => {
    if (stage) stage.scene.clearColor = Color4.FromHexString(background + 'ff').toLinearSpace()
  }, [stage, background])

  // 누른 자리에서 4px 넘게 끌었으면 시점 조작으로 보고 고르지 않는다.
  // 캔버스를 감싼 요소에서 받으므로 캔버스에서 전파를 멈추면 여기까지 오지 않는다.
  useEffect(() => {
    if (!stage) return
    const el = holder.current!
    let down: [number, number] = [0, 0]
    const onDown = (e: PointerEvent) => (down = [e.clientX, e.clientY])
    const onClick = (e: MouseEvent) => {
      if (Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 4) return
      const r = stage.canvas.getBoundingClientRect()
      const k = stage.engine.getRenderWidth() / r.width
      const hits = stage.scene.multiPick((e.clientX - r.left) * k, (e.clientY - r.top) * k, (m) => !!m.metadata?.click && m.isEnabled() && m.isPickable) ?? []
      hits.sort((a, b) => a.distance - b.distance)
      for (const h of hits) {
        if (!h.pickedPoint || hidden(h.pickedPoint)) continue
        if ((h.pickedMesh!.metadata.click as ClickHandler)(h)) break
      }
    }
    el.addEventListener('pointerdown', onDown)
    el.addEventListener('click', onClick)
    return () => {
      el.removeEventListener('pointerdown', onDown)
      el.removeEventListener('click', onClick)
    }
  }, [stage])

  return (
    <div ref={holder} style={{ position: 'absolute', inset: 0 }}>
      {failed && fallback}
      {stage && <StageContext.Provider value={stage}>{children}</StageContext.Provider>}
      {stage && <Fps engine={stage.engine} />}
    </div>
  )
}

/** 초당 프레임 수. React를 다시 그리지 않도록 0.5초마다 글자만 바꾼다. */
function Fps({ engine }: { engine: Engine }) {
  const el = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const id = setInterval(() => {
      const fps = engine.getFps()
      if (!el.current || !Number.isFinite(fps)) return
      el.current.textContent = `${Math.round(fps)} FPS`
      el.current.dataset.level = fps < 30 ? 'low' : fps < 50 ? 'mid' : 'ok'
    }, 500)
    return () => clearInterval(id)
  }, [engine])
  return <div ref={el} className="fps" aria-hidden="true">– FPS</div>
}

/** 매 프레임 실행. dt는 초 단위, 너무 길면 0.1초로 자른다. */
export function useFrame(cb: (dt: number, time: number, stage: Stage) => void) {
  const stage = useStage()
  const ref = useRef(cb)
  ref.current = cb
  useEffect(() => {
    let time = 0
    const o = stage.scene.onBeforeRenderObservable.add(() => {
      const dt = Math.min(0.1, stage.engine.getDeltaTime() / 1000)
      time += dt
      ref.current(dt, time, stage)
    })
    return () => o.remove()
  }, [stage])
}

/** 노드를 만들어 부모에 붙이고 (이미 부모가 있는 노드는 그대로 둔다), 의존값이 바뀌거나 사라질 때 지운다. 공유 재질과 형상은 지우지 않는다. */
export function useNodes<T>(make: (scene: Scene, parent: TransformNode | null) => T, deps: unknown[]): T | null {
  const { scene } = useStage()
  const parent = useParent()
  const [made, setMade] = useState<T | null>(null)
  useLayoutEffect(() => {
    const n = make(scene, parent)
    // 노드 하나, 노드 배열, 또는 nodes 목록을 가진 객체를 받는다
    const raw = Array.isArray(n) ? n : n instanceof Node ? [n] : ((n as { nodes?: unknown[] } | null)?.nodes ?? [])
    const list = raw.filter((x): x is Node => x instanceof Node)
    for (const x of list) if (parent && !x.parent) x.parent = parent
    setMade(() => n)
    return () => {
      for (const x of list.slice().reverse()) x.dispose(false, false)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scene, parent, ...deps])
  return made
}

/** 아래에 놓는 노드의 위치와 y축 회전 */
export function Group({ position = [0, 0, 0], rotationY = 0, children }: { position?: V3; rotationY?: number; children: ReactNode }) {
  const { scene } = useStage()
  const parent = useParent()
  const [node, setNode] = useState<TransformNode | null>(null)
  useLayoutEffect(() => {
    const n = new TransformNode('group', scene)
    n.parent = parent
    setNode(n)
    return () => n.dispose()
  }, [scene, parent])
  useLayoutEffect(() => {
    if (!node) return
    node.position.set(...position)
    node.rotation.y = rotationY
  }, [node, position[0], position[1], position[2], rotationY])
  return node && <ParentContext.Provider value={node}>{children}</ParentContext.Provider>
}

/** 부모 노드를 직접 넘긴다 */
export function ParentProvider({ node, children }: { node: TransformNode | null; children: ReactNode }) {
  return node && <ParentContext.Provider value={node}>{children}</ParentContext.Provider>
}

const tmp = new Vector3()
/** 세계 좌표를 화면의 CSS 픽셀로. 카메라 뒤면 null */
export function project(stage: Stage, p: V3): [number, number, number] | null {
  const { scene, camera, engine } = stage
  tmp.set(...p)
  const view = Vector3.TransformCoordinates(tmp, camera.getViewMatrix())
  // 오른손 좌표계에서는 카메라 앞이 -z다
  if (view.z > -camera.minZ) return null
  const w = engine.getRenderWidth()
  const h = engine.getRenderHeight()
  const s = Vector3.Project(tmp, Matrix.IdentityReadOnly, scene.getTransformMatrix(), camera.viewport.toGlobal(w, h))
  const k = stage.canvas.clientWidth / w
  return [s.x * k, s.y * k, -view.z]
}
