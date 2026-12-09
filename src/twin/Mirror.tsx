/** 실사 보기의 공간감: 윤이 나는 바닥의 반사와 먼 곳을 가리는 안개 */
import { useFrame, useThree } from '@react-three/fiber'
import { useEffect, useMemo } from 'react'
import * as THREE from 'three'
import { useApp } from '../store'
import { PLENUM_H, hallLevel, levelY } from './world'

const mirror = {
  uMirror: { value: null as THREE.Texture | null },
  uMirrorM: { value: new THREE.Matrix4() },
  uMirrorOn: { value: 0 },
}

/** 바닥 재질에 반사를 입힌다. FloorMirror가 없으면 원래 모습 그대로다. */
export function reflective(s: THREE.WebGLProgramParametersWithUniforms) {
  Object.assign(s.uniforms, mirror)
  s.vertexShader = s.vertexShader
    .replace('#include <common>', '#include <common>\nuniform mat4 uMirrorM;\nvarying vec4 vMirror;')
    .replace('#include <project_vertex>', /* glsl */ `#include <project_vertex>
      vec4 mirrorP = vec4(transformed, 1.0);
      #ifdef USE_INSTANCING
        mirrorP = instanceMatrix * mirrorP;
      #endif
      vMirror = uMirrorM * modelMatrix * mirrorP;`)
  s.fragmentShader = s.fragmentShader
    .replace('#include <common>', '#include <common>\nuniform sampler2D uMirror;\nuniform float uMirrorOn;\nvarying vec4 vMirror;')
    .replace('#include <opaque_fragment>', /* glsl */ `#include <opaque_fragment>
      if (uMirrorOn > 0.5) {
        vec2 at = vMirror.xy / vMirror.w;
        // 세로로 조금 번지게 해서 거울이 아니라 광택 있는 바닥처럼 보이게 한다
        vec3 sum = vec3(0.0);
        for (int i = -3; i <= 3; i++) sum += textureLod(uMirror, at + vec2(0.0, float(i) * 0.0035), 1.6).rgb;
        float graze = pow(1.0 - saturate(dot(normalize(vNormal), normalize(vViewPosition))), 3.0);
        gl_FragColor.rgb = mix(gl_FragColor.rgb, sum / 7.0, 0.3 + 0.45 * graze);
      }`)
}

/** 고른 홀이 있는 층의 바닥면에 비친 장면을 그린다 */
export function FloorMirror() {
  const hall = useApp((s) => s.hall)
  const size = useThree((s) => s.size)
  const dpr = useThree((s) => s.viewport.dpr)
  const y = levelY(hallLevel(hall)) + PLENUM_H
  const target = useMemo(() => new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter }), [])
  const tmp = useMemo(() => ({ cam: new THREE.PerspectiveCamera(), flip: new THREE.Matrix4(), plane: new THREE.Plane(), q: new THREE.Vector4(), clip: new THREE.Vector4() }), [])
  useEffect(() => target.setSize(Math.ceil((size.width * dpr) / 2), Math.ceil((size.height * dpr) / 2)), [target, size, dpr])
  useEffect(() => {
    mirror.uMirror.value = target.texture
    return () => {
      mirror.uMirror.value = null
      mirror.uMirrorOn.value = 0
      target.dispose()
    }
  }, [target])
  // 카메라를 옮긴 뒤, 본 화면을 그리기(우선순위 1) 전에 그린다
  useFrame(({ gl, scene, camera }) => {
    camera.updateMatrixWorld()
    const { cam, flip, plane, q, clip } = tmp
    const eye = camera.position
    mirror.uMirrorOn.value = 0
    if (eye.y <= y) return
    const dir = camera.getWorldDirection(new THREE.Vector3())
    cam.position.set(eye.x, 2 * y - eye.y, eye.z)
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(camera.quaternion)
    cam.up.set(up.x, -up.y, up.z)
    cam.lookAt(cam.position.x + dir.x, cam.position.y - dir.y, cam.position.z + dir.z)
    cam.updateMatrixWorld()
    cam.projectionMatrix.copy(camera.projectionMatrix)
    flip.set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1)
    mirror.uMirrorM.value.copy(flip).multiply(cam.projectionMatrix).multiply(cam.matrixWorldInverse)
    // 바닥 아래의 것이 비치지 않도록 근평면을 바닥에 맞춘다 (Lengyel, Oblique View Frustum)
    plane.setFromNormalAndCoplanarPoint(new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, y, 0)).applyMatrix4(cam.matrixWorldInverse)
    clip.set(plane.normal.x, plane.normal.y, plane.normal.z, plane.constant)
    const e = cam.projectionMatrix.elements
    q.set((Math.sign(clip.x) + e[8]) / e[0], (Math.sign(clip.y) + e[9]) / e[5], -1, (1 + e[10]) / e[14])
    clip.multiplyScalar(2 / clip.dot(q))
    e[2] = clip.x
    e[6] = clip.y
    e[10] = clip.z + 1
    e[14] = clip.w
    cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert()
    const old = gl.getRenderTarget()
    gl.setRenderTarget(target)
    gl.clear()
    gl.render(scene, cam)
    gl.setRenderTarget(old)
    mirror.uMirrorOn.value = 1
  }, 0.5)
  return null
}

/** 홀 밖의 층과 부지가 흐려지며 배경에 묻힌다. 멀리서 봐도 보는 곳은 또렷하게 남는다. */
export function Haze({ color }: { color: string }) {
  const scene = useThree((s) => s.scene)
  useEffect(() => {
    scene.fog = new THREE.Fog(color, 30, 110)
    return () => {
      scene.fog = null
    }
  }, [scene, color])
  useFrame(({ camera, controls }) => {
    const fog = scene.fog as THREE.Fog | null
    if (!fog || !controls) return
    const d = camera.position.distanceTo((controls as unknown as { target: THREE.Vector3 }).target)
    fog.near = d + 8
    fog.far = d + 62
  })
  return null
}
