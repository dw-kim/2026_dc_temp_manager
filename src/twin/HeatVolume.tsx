/** 실내 공기 온도: 공간 전체에 퍼진 열(볼륨)과 한 면만 자른 단면 */
import { Constants, Mesh, RawTexture, RawTexture3D, ShaderMaterial, Texture, Vector3, VertexData, type Scene } from './babylon'
import { useEffect, useMemo, useRef } from 'react'
import { DX, DY, N, NX, NY, NZ, ROOM, idx } from '../model/layout'
import { solid } from '../sim/engine'
import { useApp } from '../store'
import { EQUIP, toF } from '../ui/format'
import { useFrame, useNodes, useStage } from './engine'
import { plane } from './geo'
import { createColormap } from './textures'
import { toWorld } from './world'

export type SliceMode = 'none' | 'horizontal' | 'vertical'
const SLICES = 40
/** 부지 방향으로 잰 홀의 반쪽 크기 */
const HALF = new Vector3(ROOM.d / 2, ROOM.h / 2, ROOM.w / 2)

/** 판 여러 장. 꼭짓점마다 판 번호(aId)를 붙여 한 번에 그린다. */
function slabs(scene: Scene) {
  const pos: number[] = [], id: number[] = [], index: number[] = []
  for (let i = 0; i < SLICES; i++) {
    pos.push(-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0)
    id.push(i, i, i, i)
    const b = i * 4
    index.push(b, b + 1, b + 2, b, b + 2, b + 3)
  }
  const m = new Mesh('heat', scene)
  const v = new VertexData()
  v.positions = pos
  v.indices = index
  v.applyToMesh(m)
  m.setVerticesData('aId', id, false, 1)
  m.alwaysSelectAsActiveMesh = true
  m.isPickable = false
  return m
}

const VOLUME_VS = /* glsl */ `
  precision highp float;
  attribute vec3 position;
  attribute float aId;
  uniform mat4 viewProjection;
  uniform vec3 uCenter, uHalf, uCam, uRight, uUp, uFwd;
  uniform float uFar, uStep, uLevel;
  varying vec3 vW;
  varying vec3 vFwd;
  void main() {
    float d = uFar - (aId + 0.5) * uStep;
    vW = uCenter + uFwd * (d - dot(uCenter - uCam, uFwd)) + (uRight * position.x + uUp * position.y) * length(uHalf);
    vFwd = uFwd;
    if (uLevel > 0.5) {
      vW = uCenter + vec3(position.x * uHalf.x, (aId + 0.5) * uStep - uHalf.y, position.y * uHalf.z);
      vFwd = vec3(0.0, 1.0, 0.0);
    }
    gl_Position = viewProjection * vec4(vW, 1.0);
  }`
const VOLUME_FS = /* glsl */ `
  precision highp float;
  precision highp sampler3D;
  uniform sampler3D uT;
  uniform sampler2D uMap;
  uniform vec3 uCenter, uHalf, uCam;
  uniform float uStep, uGain, uLevel, uClear;
  varying vec3 vW;
  varying vec3 vFwd;
  void main() {
    // 판 사이 간격이 줄무늬로 보이지 않도록 픽셀마다 깊이를 조금씩 흩는다
    float n = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
    vec3 p = (vW + vFwd * (n - 0.5) * uStep - uCenter) / uHalf * 0.5 + 0.5;
    if (any(lessThan(p, vec3(0.0))) || any(greaterThan(p, vec3(1.0)))) discard;
    // 격자는 홀 안의 축을 따른다
    vec4 s = texture(uT, vec3(1.0 - p.z, p.y, p.x));
    if (s.g < 0.1) discard;
    float f = clamp(s.r / s.g, 0.004, 0.996);
    // 더운 공기는 짙게, 찬 공기는 옅게 보인다
    float k = 0.05 + 0.75 * smoothstep(0.3, 0.75, f) + 0.10 * smoothstep(0.14, 0.02, f);
    vec3 eye = vW - uCam;
    float dist = length(eye);
    float path = uStep * (uLevel > 0.5 ? min(6.0, dist / abs(eye.y)) : 1.0);
    // 통로에서는 가까운 랙의 열화상 색이 흐려지지 않게 눈앞을 비운다
    k *= mix(1.0, smoothstep(2.0, 8.0, dist), uClear);
    gl_FragColor = vec4(texture2D(uMap, vec2(f, 0.5)).rgb, 1.0 - exp(-k * path * uGain));
  }`

/** 투명하게 겹쳐 그리는 셰이더 재질 */
/**
 * 겹쳐 그리는 표시(단면 1 → 열 2 → 기류 3)는 유리 같은 반투명 물체까지 다 그린 뒤에 그린다.
 * 그리기 묶음 1은 깊이를 지우지 않으므로 랙에는 그대로 가려진다.
 */
export function onTop(m: Mesh, order: number) {
  m.renderingGroupId = 1
  m.alphaIndex = order
}

export function overlay(scene: Scene, name: string, vertex: string, fragment: string, attributes: string[], uniforms: string[], samplers: string[]) {
  const m = new ShaderMaterial(name, scene, { vertexSource: vertex, fragmentSource: fragment }, { attributes, uniforms, samplers, needAlphaBlending: true })
  m.backFaceCulling = false
  m.disableDepthWrite = true
  m.alphaMode = Constants.ALPHA_COMBINE
  return m
}

/**
 * 판 여러 장을 뒤에서부터 겹친다. 판마다 깊이 검사를 하므로 랙에 가려진 열은 보이지 않는다.
 * 홀은 납작하므로 위에서 내려다볼 때는 수평으로, 그 밖에는 시선에 수직으로 썬다.
 */
export function HeatVolume({ hall, inside }: { hall: number; inside: boolean }) {
  const air = useApp((s) => s.halls[hall].snap.air)
  const { scene } = useStage()
  const data = useMemo(() => new Uint8Array(N * 4), [])
  // R: 온도, G: 공기 여부. 랙 안쪽을 0으로 두고 나눠서 경계가 번지지 않게 한다.
  const tex = useMemo(() => new RawTexture3D(data, NX, NY, NZ, Constants.TEXTUREFORMAT_RGBA, scene, false, false, Texture.BILINEAR_SAMPLINGMODE), [scene, data])
  useEffect(() => () => tex.dispose(), [tex])
  useEffect(() => {
    for (let i = 0; i < N; i++) {
      if (solid[i]) continue
      data[i * 4] = Math.min(255, Math.max(0, 255 * toF(air[i], EQUIP)))
      data[i * 4 + 1] = 255
    }
    tex.update(data)
  }, [air, tex, data])
  const center = useMemo(() => new Vector3(...toWorld(hall, [ROOM.w / 2, ROOM.h / 2, ROOM.d / 2])), [hall])
  const mat = useRef<ShaderMaterial | null>(null)
  useNodes((scene) => {
    const m = slabs(scene)
    const s = overlay(scene, 'heat', VOLUME_VS, VOLUME_FS, ['position', 'aId'], ['viewProjection', 'uCenter', 'uHalf', 'uCam', 'uRight', 'uUp', 'uFwd', 'uFar', 'uStep', 'uLevel', 'uGain', 'uClear'], ['uT', 'uMap'])
    s.setTexture('uT', tex)
    s.setTexture('uMap', createColormap(scene))
    s.setVector3('uCenter', center)
    s.setVector3('uHalf', HALF)
    m.material = s
    onTop(m, 2)
    mat.current = s
    m.onDisposeObservable.addOnce(() => s.dispose())
    return m
  }, [tex, center])
  useFrame((_, __, { camera }) => {
    const s = mat.current
    if (!s) return
    const eye = camera.position
    const f = camera.target.subtract(eye).normalize()
    const right = Vector3.Cross(f, Vector3.Up()).normalize()
    const up = Vector3.Cross(right, f).normalize()
    const d = Vector3.Dot(center.subtract(eye), f)
    const r = Math.abs(f.x) * HALF.x + Math.abs(f.y) * HALF.y + Math.abs(f.z) * HALF.z
    const level = !inside && f.y < -0.3 && eye.y > center.y + HALF.y
    const near = Math.max(0.3, d - r)
    s.setVector3('uCam', eye)
    s.setVector3('uFwd', f)
    s.setVector3('uRight', right)
    s.setVector3('uUp', up)
    s.setFloat('uFar', d + r)
    s.setFloat('uStep', level ? (2 * HALF.y) / SLICES : Math.max(0.001, (d + r - near) / SLICES))
    s.setFloat('uLevel', level ? 1 : 0)
    s.setFloat('uClear', inside ? 1 : 0)
    s.setFloat('uGain', inside ? 0.16 : 0.6)
  })
  return null
}

const SLICE_VS = /* glsl */ `
  precision highp float;
  attribute vec3 position;
  attribute vec2 uv;
  uniform mat4 worldViewProjection;
  varying vec2 vUv;
  void main() { vUv = uv; gl_Position = worldViewProjection * vec4(position, 1.0); }`
const SLICE_FS = /* glsl */ `
  precision highp float;
  uniform sampler2D uT, uMap;
  varying vec2 vUv;
  void main() {
    vec4 s = texture2D(uT, vUv);
    if (s.g < 0.02) discard;
    float f = clamp(s.r / s.g, 0.004, 0.996);
    gl_FragColor = vec4(texture2D(uMap, vec2(f, 0.5)).rgb, 0.78);
  }`

export function Slice({ hall, mode, pos }: { hall: number; mode: SliceMode; pos: number }) {
  const air = useApp((s) => s.halls[hall].snap.air)
  const { scene } = useStage()
  const horizontal = mode === 'horizontal'
  const [w, h] = horizontal ? [NX, NZ] : [NZ, NY]
  const data = useMemo(() => new Float32Array(w * h * 4), [w, h])
  const tex = useMemo(() => {
    const t = RawTexture.CreateRGBATexture(data, w, h, scene, false, false, Texture.BILINEAR_SAMPLINGMODE, Constants.TEXTURETYPE_FLOAT)
    t.wrapU = t.wrapV = Texture.CLAMP_ADDRESSMODE
    return t
  }, [scene, data, w, h])
  useEffect(() => () => tex.dispose(), [tex])
  useEffect(() => {
    for (let v = 0; v < h; v++)
      for (let u = 0; u < w; u++) {
        const i = horizontal ? idx(u, pos, v) : idx(pos, v, u)
        const m = solid[i] ? 0 : 1
        data.set([m * toF(air[i], EQUIP), m, 0, 1], (v * w + u) * 4)
      }
    tex.update(data)
  }, [air, tex, data, pos, horizontal, w, h])
  const mesh = useNodes((scene) => {
    // 수평면은 z가 v 방향으로 커지도록 뒤집어 눕히고, 수직면은 z를 u로 쓴다
    const g = horizontal ? plane(ROOM.w, ROOM.d).rotateX(Math.PI / 2) : plane(ROOM.d, ROOM.h).rotateY(-Math.PI / 2)
    const m = g.mesh('slice', scene)
    const s = overlay(scene, 'slice', SLICE_VS, SLICE_FS, ['position', 'uv'], ['worldViewProjection'], ['uT', 'uMap'])
    s.setTexture('uT', tex)
    s.setTexture('uMap', createColormap(scene))
    m.material = s
    onTop(m, 1)
    m.isPickable = false
    m.onDisposeObservable.addOnce(() => s.dispose())
    return m
  }, [horizontal, tex])
  useEffect(() => {
    if (!mesh) return
    if (horizontal) mesh.position.set(ROOM.w / 2, (pos + 0.5) * DY, ROOM.d / 2)
    else mesh.position.set((pos + 0.5) * DX, ROOM.h / 2, ROOM.d / 2)
  }, [mesh, horizontal, pos])
  return null
}
