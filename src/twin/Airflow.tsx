import { useFrame, useThree } from '@react-three/fiber'
import { useEffect, useMemo } from 'react'
import * as THREE from 'three'
import { useApp } from '../store'
import { EQUIP } from '../ui/format'
import { cutUniform } from './cutaway'
import { Particles, STRIDE, TRAIL } from './particles'
import { isInside, type Place } from './world'

/** 장소별 입자 수, 굵기(m), 최소 굵기(픽셀). 통로에서는 눈앞의 공간만 보이므로 촘촘히 뿌린다. */
const STYLE = { far: [550, 0.016, 0.95], hall: [1800, 0.016, 1.1], inside: [5500, 0.011, 0.9] }
/** 재생 배속별 화살표 속도(계산된 풍속의 배수). 60배를 그대로 쓰면 눈으로 좇을 수 없어 줄여서 올린다. */
const PACE: Record<number, number> = { 0: 0, 1: 1, 10: 2, 60: 4, 300: 8 }
export const usePace = () => useApp((s) => PACE[s.speed] ?? 1)
/** 입자를 한 번에 옮기는 최대 시간(s). 더 길면 칸을 건너뛴다. */
const MAX_STEP = 0.1

/** 입자마다 궤적 띠와 화살촉을 그린다. 색은 그 지점의 공기 온도다. */
export function Airflow({ hall, place, map }: { hall: number; place: Place; map: THREE.Texture }) {
  const snap = useApp((s) => s.halls[hall].snap)
  const pace = usePace()
  const [count, width, minPx] = STYLE[isInside(place) ? 'inside' : place === 'hall' ? 'hall' : 'far']
  const height = useThree((s) => s.size.height)
  const { particles, tex, geo, mat } = useMemo(() => {
    const particles = new Particles(count, useApp.getState().halls[hall].snap)
    const tex = new THREE.DataTexture(particles.data, STRIDE, count, THREE.RGBAFormat, THREE.FloatType)
    tex.needsUpdate = true
    // x: 궤적 순번(-1 = 화살촉 끝, -0.5 = 화살촉 밑변), y: 좌우
    const v: number[] = [-1, 0, 0, -0.5, 1, 0, -0.5, -1, 0]
    const index = [0, 1, 2]
    for (let k = 0; k < TRAIL; k++) {
      v.push(k, 1, 0, k, -1, 0)
      if (k) index.push(2 * k + 1, 2 * k + 2, 2 * k + 3, 2 * k + 3, 2 * k + 2, 2 * k + 4)
    }
    const geo = new THREE.InstancedBufferGeometry()
    geo.setAttribute('position', new THREE.Float32BufferAttribute(v, 3))
    geo.setIndex(index)
    geo.instanceCount = count
    const mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      uniforms: {
        uP: { value: tex }, uMap: { value: map }, uMin: { value: EQUIP.min }, uMax: { value: EQUIP.max },
        /** 거리 1m에서 1픽셀의 크기, 실제 굵기(m), 최소 굵기(픽셀) */
        uPx: { value: 0.001 }, uW: { value: width }, uMinPx: { value: minPx }, uCut: cutUniform,
      },
      vertexShader: /* glsl */ `
        uniform sampler2D uP;
        uniform vec4 uCut;
        uniform float uPx, uW, uMinPx, uMin, uMax;
        varying float vA, vT, vSide;
        vec4 at(int k) { return texelFetch(uP, ivec2(clamp(k, 0, ${TRAIL - 1}), gl_InstanceID), 0); }
        void main() {
          vec4 dir = texelFetch(uP, ivec2(${TRAIL}, gl_InstanceID), 0);
          float k = max(position.x, 0.0);
          int n = int(k + 0.5);
          vec4 s = at(n);
          vec4 world = modelMatrix * vec4(s.xyz, 1.0);
          float dist = length(world.xyz - cameraPosition);
          float w = max(uW, uPx * dist * uMinPx);
          vec3 d = n == 0 ? dir.xyz : at(n - 1).xyz - at(n + 1).xyz;
          d = mat3(modelMatrix) * d;
          d = length(d) > 1e-4 ? normalize(d) : vec3(0.0, 1.0, 0.0);
          vec3 side = cross(d, cameraPosition - world.xyz);
          side = length(side) > 1e-4 ? normalize(side) : vec3(1.0, 0.0, 0.0);
          bool tip = position.x < -0.75;
          float width = position.x < 0.0 ? 2.6 : 1.0 - 0.75 * k / ${TRAIL - 1}.0;
          world.xyz += side * position.y * w * width;
          if (tip) world.xyz += d * w * 5.5;
          vT = (s.w - uMin) / (uMax - uMin);
          vA = dir.w * (1.0 - k / ${TRAIL - 1}.0) * smoothstep(0.9, 2.4, dist) * step(0.0, dot(uCut, vec4(world.xyz, 1.0)));
          vSide = position.x < 0.0 ? 0.0 : position.y;
          gl_Position = projectionMatrix * viewMatrix * world;
        }`,
      fragmentShader: /* glsl */ `
        uniform sampler2D uMap;
        varying float vA, vT, vSide;
        void main() {
          vec3 c = texture2D(uMap, vec2(clamp(vT, 0.004, 0.996), 0.5)).rgb;
          gl_FragColor = vec4(c * 1.15 + 0.03, vA * 0.95 * (1.0 - 0.5 * vSide * vSide));
        }`,
    })
    return { particles, tex, geo, mat }
  }, [hall, map, count, width, minPx])
  useEffect(() => {
    particles.snap = snap
  }, [particles, snap])
  useEffect(() => () => tex.dispose(), [tex])
  const still = useMemo(() => matchMedia('(prefers-reduced-motion: reduce)').matches, [])
  useFrame(({ camera }, dt) => {
    mat.uniforms.uPx.value = (2 * Math.tan(((camera as THREE.PerspectiveCamera).fov * Math.PI) / 360)) / height
    if (still || !pace) return
    const t = Math.min(dt, 0.05) * pace
    const n = Math.ceil(t / MAX_STEP)
    for (let i = 0; i < n; i++) particles.step(t / n)
    tex.needsUpdate = true
  })
  return <mesh geometry={geo} material={mat} frustumCulled={false} renderOrder={3} raycast={() => null} />
}
