/** 실내 공기 온도: 공간 전체에 퍼진 열(볼륨)과 한 면만 자른 단면 */
import { useFrame, useThree } from '@react-three/fiber'
import { useEffect, useMemo } from 'react'
import * as THREE from 'three'
import { DX, DY, N, NX, NY, NZ, ROOM, idx } from '../model/layout'
import { solid } from '../sim/engine'
import { useApp } from '../store'
import { EQUIP, toF } from '../ui/format'
import { toWorld } from './world'

export type SliceMode = 'none' | 'horizontal' | 'vertical'
const SLICES = 40
/** 부지 방향으로 잰 홀의 반쪽 크기 */
const HALF = new THREE.Vector3(ROOM.d / 2, ROOM.h / 2, ROOM.w / 2)

/**
 * 판 여러 장을 뒤에서부터 겹친다. 판마다 깊이 검사를 하므로 랙에 가려진 열은 보이지 않는다.
 * 홀은 납작하므로 위에서 내려다볼 때는 수평으로, 그 밖에는 시선에 수직으로 썬다.
 */
export function HeatVolume({ hall, inside, map }: { hall: number; inside: boolean; map: THREE.Texture }) {
  const air = useApp((s) => s.halls[hall].snap.air)
  const camera = useThree((s) => s.camera)
  const tex = useMemo(() => {
    // R: 온도, G: 공기 여부. 랙 안쪽을 0으로 두고 나눠서 경계가 번지지 않게 한다.
    const t = new THREE.Data3DTexture(new Uint8Array(N * 4), NX, NY, NZ)
    t.minFilter = t.magFilter = THREE.LinearFilter
    return t
  }, [])
  useEffect(() => {
    const a = tex.image.data as unknown as Uint8Array
    for (let i = 0; i < N; i++) {
      if (solid[i]) continue
      a[i * 4] = Math.min(255, Math.max(0, 255 * toF(air[i], EQUIP)))
      a[i * 4 + 1] = 255
    }
    tex.needsUpdate = true
  }, [air, tex])
  useEffect(() => () => tex.dispose(), [tex])
  const center = useMemo(() => new THREE.Vector3(...toWorld(hall, [ROOM.w / 2, ROOM.h / 2, ROOM.d / 2])), [hall])
  const { geo, mat } = useMemo(() => {
    const geo = new THREE.InstancedBufferGeometry()
    geo.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3))
    geo.setIndex([0, 1, 2, 0, 2, 3])
    geo.instanceCount = SLICES
    const mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      uniforms: {
        uT: { value: tex }, uMap: { value: map }, uCenter: { value: center }, uHalf: { value: HALF },
        uFar: { value: 1 }, uStep: { value: 1 }, uGain: { value: 1 }, uLevel: { value: 0 }, uClear: { value: 0 },
      },
      vertexShader: /* glsl */ `
        uniform vec3 uCenter, uHalf;
        uniform float uFar, uStep, uLevel;
        varying vec3 vW;
        varying vec3 vFwd;
        void main() {
          vec3 right = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
          vec3 up = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
          vec3 fwd = -vec3(viewMatrix[0][2], viewMatrix[1][2], viewMatrix[2][2]);
          float d = uFar - (float(gl_InstanceID) + 0.5) * uStep;
          vW = uCenter + fwd * (d - dot(uCenter - cameraPosition, fwd)) + (right * position.x + up * position.y) * length(uHalf);
          vFwd = fwd;
          if (uLevel > 0.5) {
            vW = uCenter + vec3(position.x * uHalf.x, (float(gl_InstanceID) + 0.5) * uStep - uHalf.y, position.y * uHalf.z);
            vFwd = vec3(0.0, 1.0, 0.0);
          }
          gl_Position = projectionMatrix * viewMatrix * vec4(vW, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        precision highp sampler3D;
        uniform sampler3D uT;
        uniform sampler2D uMap;
        uniform vec3 uCenter, uHalf;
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
          vec3 eye = vW - cameraPosition;
          float dist = length(eye);
          float path = uStep * (uLevel > 0.5 ? min(6.0, dist / abs(eye.y)) : 1.0);
          // 통로에서는 가까운 랙의 열화상 색이 흐려지지 않게 눈앞을 비운다
          k *= mix(1.0, smoothstep(2.0, 8.0, dist), uClear);
          gl_FragColor = vec4(texture2D(uMap, vec2(f, 0.5)).rgb, 1.0 - exp(-k * path * uGain));
        }`,
    })
    return { geo, mat }
  }, [tex, map, center])
  useFrame(() => {
    const f = camera.getWorldDirection(new THREE.Vector3())
    const d = center.clone().sub(camera.position).dot(f)
    const r = Math.abs(f.x) * HALF.x + Math.abs(f.y) * HALF.y + Math.abs(f.z) * HALF.z
    const level = !inside && f.y < -0.3 && camera.position.y > center.y + HALF.y
    const near = Math.max(0.3, d - r)
    mat.uniforms.uFar.value = d + r
    mat.uniforms.uStep.value = level ? (2 * HALF.y) / SLICES : Math.max(0.001, (d + r - near) / SLICES)
    mat.uniforms.uLevel.value = level ? 1 : 0
    mat.uniforms.uClear.value = inside ? 1 : 0
    mat.uniforms.uGain.value = inside ? 0.16 : 0.6
  })
  return <mesh geometry={geo} material={mat} frustumCulled={false} renderOrder={2} raycast={() => null} />
}

export function Slice({ hall, mode, pos, map }: { hall: number; mode: SliceMode; pos: number; map: THREE.Texture }) {
  const air = useApp((s) => s.halls[hall].snap.air)
  const horizontal = mode === 'horizontal'
  const [w, h] = horizontal ? [NX, NZ] : [NZ, NY]
  const tex = useMemo(() => {
    const t = new THREE.DataTexture(new Float32Array(w * h * 4), w, h, THREE.RGBAFormat, THREE.FloatType)
    t.minFilter = t.magFilter = THREE.LinearFilter
    return t
  }, [w, h])
  useEffect(() => {
    const a = tex.image.data as unknown as Float32Array
    for (let v = 0; v < h; v++)
      for (let u = 0; u < w; u++) {
        const i = horizontal ? idx(u, pos, v) : idx(pos, v, u)
        const m = solid[i] ? 0 : 1
        a.set([m * toF(air[i], EQUIP), m, 0, 1], (v * w + u) * 4)
      }
    tex.needsUpdate = true
  }, [air, tex, pos, horizontal, w, h])
  const mat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        uniforms: { uT: { value: tex }, uMap: { value: map } },
        vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
        fragmentShader: `uniform sampler2D uT, uMap; varying vec2 vUv;
          void main(){ vec4 s = texture2D(uT, vUv); if (s.g < 0.02) discard;
          float f = clamp(s.r / s.g, 0.004, 0.996);
          gl_FragColor = vec4(texture2D(uMap, vec2(f, 0.5)).rgb, 0.78); }`,
      }),
    [tex, map],
  )
  // 수평면은 z가 v 방향으로 커지도록 뒤집어 눕히고, 수직면은 z를 u로 쓴다
  return horizontal ? (
    <mesh material={mat} rotation-x={Math.PI / 2} position={[ROOM.w / 2, (pos + 0.5) * DY, ROOM.d / 2]} renderOrder={1} raycast={() => null}>
      <planeGeometry args={[ROOM.w, ROOM.d]} />
    </mesh>
  ) : (
    <mesh material={mat} rotation-y={-Math.PI / 2} position={[(pos + 0.5) * DX, ROOM.h / 2, ROOM.d / 2]} renderOrder={1} raycast={() => null}>
      <planeGeometry args={[ROOM.d, ROOM.h]} />
    </mesh>
  )
}
