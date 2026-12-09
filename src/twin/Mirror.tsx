/**
 * 실사 보기의 공간감: 윤이 나는 바닥의 반사와 먼 곳을 가리는 안개.
 * 반사는 Babylon의 MirrorTexture가 바닥면을 기준으로 뒤집은 장면을 그려 준다.
 */
import { Color3, MirrorTexture, Plane, Scene, type PBRMaterial } from './babylon'
import { useEffect } from 'react'
import { useApp } from '../store'
import { useFrame, useStage } from './engine'
import { PLENUM_H, hallLevel, levelY } from './world'

/** 반사를 받는 바닥 재질 */
const floors = new Set<PBRMaterial>()
let current: MirrorTexture | null = null

/** 바닥 재질에 반사를 입힌다. FloorMirror가 없으면 원래 모습 그대로다. */
export function reflective(m: PBRMaterial) {
  floors.add(m)
  m.reflectionTexture = current
  m.onDisposeObservable.addOnce(() => floors.delete(m))
  return m
}

/** 고른 홀이 있는 층의 바닥면에 비친 장면을 그린다 */
export function FloorMirror() {
  const hall = useApp((s) => s.hall)
  const { scene } = useStage()
  const y = levelY(hallLevel(hall)) + PLENUM_H
  useEffect(() => {
    const mirror = new MirrorTexture('floor', { ratio: 0.5 }, scene, true)
    mirror.mirrorPlane = new Plane(0, -1, 0, y)
    // 바닥 자신과 투명한 효과는 비추지 않는다
    mirror.renderList = null
    mirror.renderListPredicate = (m) => m.isEnabled() && m.isVisible && !floors.has(m.material as PBRMaterial) && !m.material?.needAlphaBlending()
    // 세로로 조금 번지게 해서 거울이 아니라 광택 있는 바닥처럼 보이게 한다
    mirror.blurKernelX = 2
    mirror.blurKernelY = 14
    mirror.level = 0.55
    current = mirror
    for (const m of floors) m.reflectionTexture = mirror
    return () => {
      current = null
      for (const m of floors) m.reflectionTexture = null
      mirror.dispose()
    }
  }, [scene, y])
  return null
}

/** 홀 밖의 층과 부지가 흐려지며 배경에 묻힌다. 멀리서 봐도 보는 곳은 또렷하게 남는다. */
export function Haze({ color }: { color: string }) {
  const { scene } = useStage()
  useEffect(() => {
    scene.fogMode = Scene.FOGMODE_LINEAR
    scene.fogColor = Color3.FromHexString(color).toLinearSpace()
    return () => {
      scene.fogMode = Scene.FOGMODE_NONE
    }
  }, [scene, color])
  useFrame((_, __, { camera }) => {
    scene.fogStart = camera.radius + 8
    scene.fogEnd = camera.radius + 62
  })
  return null
}
