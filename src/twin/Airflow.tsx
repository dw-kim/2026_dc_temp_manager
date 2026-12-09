import { Constants, Mesh, RawTexture, Texture, VertexData, type ShaderMaterial } from './babylon'
import { useEffect, useMemo, useRef } from 'react'
import { useApp } from '../store'
import { EQUIP } from '../ui/format'
import { cut } from './cutaway'
import { useFrame, useNodes, useStage } from './engine'
import { onTop, overlay } from './HeatVolume'
import { Particles, STRIDE, TRAIL } from './particles'
import { createColormap } from './textures'
import { isInside, type Place } from './world'

/** 장소별 입자 수, 굵기(m), 최소 굵기(픽셀). 통로에서는 눈앞의 공간만 보이므로 촘촘히 뿌린다. */
const STYLE = { far: [550, 0.016, 0.95], hall: [1800, 0.016, 1.1], inside: [5500, 0.011, 0.9] }
/** 재생 배속별 화살표 속도(계산된 풍속의 배수). 60배를 그대로 쓰면 눈으로 좇을 수 없어 줄여서 올린다. */
const PACE: Record<number, number> = { 0: 0, 1: 1, 10: 2, 60: 4, 300: 8 }
export const usePace = () => useApp((s) => PACE[s.speed] ?? 1)
/** 입자를 한 번에 옮기는 최대 시간(s). 더 길면 칸을 건너뛴다. */
const MAX_STEP = 0.1

const VS = /* glsl */ `
  precision highp float;
  attribute vec3 position;
  attribute float aId;
  uniform mat4 world, viewProjection;
  uniform sampler2D uP;
  uniform vec4 uCut;
  uniform vec3 uCam;
  uniform float uPx, uW, uMinPx, uMin, uMax;
  varying float vA, vT, vSide;
  int id;
  vec4 at(int k) { return texelFetch(uP, ivec2(clamp(k, 0, ${TRAIL - 1}), id), 0); }
  void main() {
    id = int(aId + 0.5);
    vec4 dir = texelFetch(uP, ivec2(${TRAIL}, id), 0);
    float k = max(position.x, 0.0);
    int n = int(k + 0.5);
    vec4 s = at(n);
    vec4 wp = world * vec4(s.xyz, 1.0);
    float dist = length(wp.xyz - uCam);
    float w = max(uW, uPx * dist * uMinPx);
    vec3 d = n == 0 ? dir.xyz : at(n - 1).xyz - at(n + 1).xyz;
    d = mat3(world) * d;
    d = length(d) > 1e-4 ? normalize(d) : vec3(0.0, 1.0, 0.0);
    vec3 side = cross(d, uCam - wp.xyz);
    side = length(side) > 1e-4 ? normalize(side) : vec3(1.0, 0.0, 0.0);
    bool tip = position.x < -0.75;
    float width = position.x < 0.0 ? 2.6 : 1.0 - 0.75 * k / ${TRAIL - 1}.0;
    wp.xyz += side * position.y * w * width;
    if (tip) wp.xyz += d * w * 5.5;
    vT = (s.w - uMin) / (uMax - uMin);
    vA = dir.w * (1.0 - k / ${TRAIL - 1}.0) * smoothstep(0.9, 2.4, dist) * step(0.0, dot(uCut, vec4(wp.xyz, 1.0)));
    vSide = position.x < 0.0 ? 0.0 : position.y;
    gl_Position = viewProjection * wp;
  }`
const FS = /* glsl */ `
  precision highp float;
  uniform sampler2D uMap;
  varying float vA, vT, vSide;
  void main() {
    vec3 c = texture2D(uMap, vec2(clamp(vT, 0.004, 0.996), 0.5)).rgb;
    gl_FragColor = vec4(c * 1.15 + 0.03, vA * 0.95 * (1.0 - 0.5 * vSide * vSide));
  }`

/** 입자마다 궤적 띠와 화살촉을 그린다. 색은 그 지점의 공기 온도다. */
export function Airflow({ hall, place }: { hall: number; place: Place }) {
  const snap = useApp((s) => s.halls[hall].snap)
  const pace = usePace()
  const { scene } = useStage()
  const [count, width, minPx] = STYLE[isInside(place) ? 'inside' : place === 'hall' ? 'hall' : 'far']
  const { particles, tex } = useMemo(() => {
    const particles = new Particles(count, useApp.getState().halls[hall].snap)
    const tex = RawTexture.CreateRGBATexture(particles.data, STRIDE, count, scene, false, false, Texture.NEAREST_SAMPLINGMODE, Constants.TEXTURETYPE_FLOAT)
    return { particles, tex }
  }, [hall, count, scene])
  useEffect(() => () => tex.dispose(), [tex])
  useEffect(() => {
    particles.snap = snap
  }, [particles, snap])
  const mat = useRef<ShaderMaterial | null>(null)
  useNodes((scene) => {
    // x: 궤적 순번(-1 = 화살촉 끝, -0.5 = 화살촉 밑변), y: 좌우
    const one: number[] = [-1, 0, 0, -0.5, 1, 0, -0.5, -1, 0]
    const tri = [0, 1, 2]
    for (let k = 0; k < TRAIL; k++) {
      one.push(k, 1, 0, k, -1, 0)
      if (k) tri.push(2 * k + 1, 2 * k + 2, 2 * k + 3, 2 * k + 3, 2 * k + 2, 2 * k + 4)
    }
    const per = one.length / 3
    const pos = new Float32Array(count * one.length)
    const id = new Float32Array(count * per)
    const index = new Uint32Array(count * tri.length)
    for (let i = 0; i < count; i++) {
      pos.set(one, i * one.length)
      id.fill(i, i * per, (i + 1) * per)
      for (let t = 0; t < tri.length; t++) index[i * tri.length + t] = tri[t] + i * per
    }
    const m = new Mesh('airflow', scene)
    const v = new VertexData()
    v.positions = pos
    v.indices = index
    v.applyToMesh(m)
    m.setVerticesData('aId', id, false, 1)
    m.alwaysSelectAsActiveMesh = true
    m.isPickable = false
    const s = overlay(scene, 'airflow', VS, FS, ['position', 'aId'], ['world', 'viewProjection', 'uCut', 'uCam', 'uPx', 'uW', 'uMinPx', 'uMin', 'uMax'], ['uP', 'uMap'])
    s.setTexture('uP', tex)
    s.setTexture('uMap', createColormap(scene))
    s.setFloat('uW', width)
    s.setFloat('uMinPx', minPx)
    s.setFloat('uMin', EQUIP.min)
    s.setFloat('uMax', EQUIP.max)
    m.material = s
    onTop(m, 3)
    mat.current = s
    m.onDisposeObservable.addOnce(() => s.dispose())
    return m
  }, [tex, count, width, minPx])
  const still = useMemo(() => matchMedia('(prefers-reduced-motion: reduce)').matches, [])
  useFrame((dt, _, { camera, canvas }) => {
    const s = mat.current
    if (s) {
      s.setFloat('uPx', (2 * Math.tan(camera.fov / 2)) / (canvas.clientHeight || 1))
      s.setVector3('uCam', camera.position)
      s.setVector4('uCut', cut.plane)
    }
    if (still || !pace) return
    const t = Math.min(dt, 0.05) * pace
    const n = Math.ceil(t / MAX_STEP)
    for (let i = 0; i < n; i++) particles.step(t / n)
    tex.update(particles.data)
  })
  return null
}
