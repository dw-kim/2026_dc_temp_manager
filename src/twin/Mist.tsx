import { Color4, Matrix, NoiseProceduralTexture, ParticleSystem, Vector3 } from './babylon'
import { useEffect, useRef, useState } from 'react'
import { DX, DY, DZ, NX, NY, NZ, RACK_LEVELS, ROOM, TILES, idx } from '../model/layout'
import { useApp } from '../store'
import { EQUIP, thermalRGB, toF } from '../ui/format'
import { usePace } from './Airflow'
import { isCut } from './cutaway'
import { useFrame, useNodes } from './engine'
import { cracAt, sampleVelocity } from './particles'
import { canvasTexture } from './textures'

/** 입자 수와 입자 크기(m) */
const COUNT = 900
const SIZE = 0.55
/** 입자 수명(s) */
const LIFE = [2.5, 4.5]
/** 출발점 가운데 타공 타일 위(찬 공기)의 비율. 나머지는 실내 곳곳에서 나와 데워진 공기를 보여 준다. */
const FROM_TILES = 0.8
/** 입자가 풍속장을 얼마나 빨리 따라가는지(1/s). 작을수록 노이즈로 더 흔들린다. */
const FOLLOW = 2.5
/** 노이즈가 흔드는 세기(m/s²) */
const STIR = new Vector3(0.9, 0.6, 0.9)
/** 불투명도 최댓값 */
const OPACITY = 0.32
/** 공기 온도 색에 섞는 흰 안개의 비율 */
const WHITE = 0.3
/** 냉복도 바닥과 유리가 밝은 하늘색이라, 찬 공기 색을 한 단계 밝은 파랑으로 올려 배경과 구분한다 */
const LIFT = 0.16
const RACK_H = RACK_LEVELS * DY
/** 이보다 느리면(m/s) 공기가 막힌 곳(랙 안)으로 보고 내보낸다 */
const SLOW = 0.03
/** 카메라 앞뒤로 이 거리(m) 안의 타일에서만 입자를 낸다. 홀 전체에 뿌리면 눈앞이 비어 보인다. */
const NEAR = 12
/** 카메라가 선 통로로 보는 폭(m, 통로 가운데에서 한쪽) */
const AISLE = 0.9

const linear = (c: number) => {
  const v = c / 255
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
}
const inRoom = (x: number, y: number, z: number) => x > 0.02 && x < ROOM.w - 0.02 && y > 0.01 && y < ROOM.h - 0.03 && z > 0.02 && z < ROOM.d - 0.02
const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)))
  return t * t * (3 - 2 * t)
}

/** 부드러운 안개 한 덩이. 가장자리로 갈수록 옅어지고 속에 얼룩이 조금 있다. */
const puff = (scene: Parameters<typeof canvasTexture>[0]) =>
  canvasTexture(scene, 128, 128, (g) => {
    g.clearRect(0, 0, 128, 128)
    const blob = (x: number, y: number, r: number, a: number) => {
      const grad = g.createRadialGradient(x, y, 0, x, y, r)
      grad.addColorStop(0, `rgba(255,255,255,${a})`)
      grad.addColorStop(0.5, `rgba(255,255,255,${a * 0.45})`)
      grad.addColorStop(1, 'rgba(255,255,255,0)')
      g.fillStyle = grad
      g.fillRect(0, 0, 128, 128)
    }
    blob(64, 64, 62, 0.8)
    for (const [x, y, r] of [[48, 54, 30], [80, 70, 28], [62, 84, 24], [74, 46, 22]]) blob(x, y, r, 0.35)
  })

/**
 * 냉복도 연출. 찬 공기가 타공 타일에서 안개처럼 피어올라 랙으로 빨려 든다.
 * Babylon 입자 시스템이 노이즈 텍스처로 난류처럼 흔들고, 매 프레임 계산된 풍속장 쪽으로 방향을 되돌린다.
 * 색은 그 자리의 공기 온도다.
 */
export function Mist({ hall }: { hall: number }) {
  const count = COUNT
  const size = SIZE
  const pace = usePace()
  const [still] = useState(() => matchMedia('(prefers-reduced-motion: reduce)').matches)
  const snapRef = useRef(useApp.getState().halls[hall].snap)
  useEffect(() => useApp.subscribe((s) => (snapRef.current = s.halls[hall].snap)), [hall])

  const near = NEAR
  const made = useNodes((scene, parent) => {
    const toWorld = () => parent?.getWorldMatrix() ?? Matrix.IdentityReadOnly
    const v = [0, 0, 0]
    const local = new Vector3()
    const cam = new Vector3()

    const ps = new ParticleSystem('mist', count, scene)
    ps.particleTexture = puff(scene)
    ps.emitter = Vector3.Zero()
    ps.blendMode = ParticleSystem.BLENDMODE_STANDARD
    ps.renderingGroupId = 1
    ps.isLocal = false
    ps.minLifeTime = LIFE[0]
    ps.maxLifeTime = LIFE[1]
    ps.emitRate = count / ((LIFE[0] + LIFE[1]) / 2)
    ps.minSize = size * 0.6
    ps.maxSize = size * 1.4
    ps.minInitialRotation = 0
    ps.maxInitialRotation = Math.PI * 2
    ps.minAngularSpeed = -0.4
    ps.maxAngularSpeed = 0.4
    // 색은 매 프레임 직접 정하므로 수명에 따른 변화는 끈다
    ps.color1 = ps.color2 = ps.colorDead = new Color4(1, 1, 1, 0)
    ps.minEmitPower = ps.maxEmitPower = 1
    // 수명과 이동을 초 단위로 맞춘다 (60fps에서 한 프레임 = 1/60초)
    ps.updateSpeed = 1 / 60

    const noise = new NoiseProceduralTexture('mist-noise', 128, scene)
    noise.animationSpeedFactor = 4
    noise.persistence = 1.6
    noise.brightness = 0.5
    noise.octaves = 3
    ps.noiseTexture = noise
    ps.noiseStrength = STIR

    const random = Math.random
    // 지금 보고 있는 냉복도의 타공 타일. 다른 통로에서 나온 입자는 랙에 가려 보이지 않는다.
    let tiles: typeof TILES = []
    let tilesZ = Infinity
    const aisle = { z: NaN }
    ps.startPositionFunction = (_m, out) => {
      if (scene.activeCamera) Vector3.TransformCoordinatesToRef(scene.activeCamera.position, inverse, cam)
      if (Math.abs(cam.z - tilesZ) > 0.05) {
        tilesZ = cam.z
        tiles = TILES.filter((t) => Math.abs((t.z + 0.5) * DZ - cam.z) < AISLE && Math.abs((t.x + 0.5) * DX - cam.x) < near)
        aisle.z = tiles.length ? tiles.reduce((a, t) => a + (t.z + 0.5) * DZ, 0) / tiles.length : NaN
      }
      let x = cam.x, y = 0.05, z = cam.z
      for (let tries = 0; tries < 6 && tiles.length; tries++) {
        const t = tiles[(random() * tiles.length) | 0]
        x = (t.x + 0.1 + 0.8 * random()) * DX
        z = (t.z + 0.1 + 0.8 * random()) * DZ
        // 일부는 이미 떠오른 높이에서 시작해 통로가 처음부터 안개로 차 보이게 한다
        y = random() < FROM_TILES ? 0.03 + 0.1 * random() : (0.1 + 0.6 * random()) * RACK_H
        sampleVelocity(snapRef.current.velocity, x, y, z, v)
        if (Math.hypot(v[0], v[1], v[2]) > SLOW) break
      }
      Vector3.TransformCoordinatesFromFloatsToRef(x, y, z, toWorld(), out)
    }
    ps.startDirectionFunction = (_m, out, particle) => {
      local.copyFrom(particle.position)
      Vector3.TransformCoordinatesToRef(local, inverse, local)
      sampleVelocity(snapRef.current.velocity, local.x, local.y, local.z, v)
      Vector3.TransformNormalFromFloatsToRef(v[0], v[1], v[2], toWorld(), out)
    }
    const inverse = Matrix.Invert(toWorld())
    ps.start()
    return { nodes: [], ps, noise, parent, inverse, aisle }
  }, [count, size, near])

  useEffect(() => {
    if (!made) return
    return () => {
      made.ps.dispose(true)
      made.noise.dispose()
    }
  }, [made])

  const v = useRef([0, 0, 0]).current
  const local = useRef(new Vector3()).current
  const want = useRef(new Vector3()).current
  useFrame((dt, _, { camera }) => {
    if (!made) return
    const { ps, parent, inverse, aisle } = made
    const moving = pace > 0 && !still
    ps.updateSpeed = moving ? 1 / 60 : 0
    if (!moving) return
    const world = parent?.getWorldMatrix() ?? Matrix.IdentityReadOnly
    world.invertToRef(inverse)
    const { velocity, air } = snapRef.current
    const k = Math.min(1, dt * FOLLOW)
    for (const p of ps.particles) {
      Vector3.TransformCoordinatesToRef(p.position, inverse, local)
      const { x, y, z } = local
      // 벽 밖으로 나가거나 항온항습기로 빨려 들면 사라진다
      // 랙으로 빨려 들어가 냉복도를 벗어난 안개도 사라진다
      if (!inRoom(x, y, z) || (y < RACK_H && cracAt(x, z) >= 0) || Math.abs(z - aisle.z) > AISLE + 0.3) {
        p.age = Math.max(p.age, p.lifeTime - 0.3)
      }
      sampleVelocity(velocity, x, y, z, v)
      const speed = Math.hypot(v[0], v[1], v[2])
      if (speed < SLOW) p.age = Math.max(p.age, p.lifeTime - 0.5)
      // 풍속장 쪽으로 방향을 되돌린다. 노이즈가 더한 흔들림은 조금씩 남는다.
      // 연출용이라 재생 배속과 관계없이 실제 풍속으로 흐른다. 배속을 곱하면 금세 랙 너머로 빠져나간다.
      Vector3.TransformNormalFromFloatsToRef(v[0], v[1], v[2], world, want)
      p.direction.x += (want.x - p.direction.x) * k
      p.direction.y += (want.y - p.direction.y) * k
      p.direction.z += (want.z - p.direction.z) * k
      // 색은 그 자리 공기 온도에 흰 안개를 조금 섞는다
      const t = air[idx(Math.min((x / DX) | 0, NX - 1), Math.min(Math.max(0, (y / DY) | 0), NY - 1), Math.min((z / DZ) | 0, NZ - 1))]
      // 갓 나온 입자는 바로 그 자리 색으로 칠한다
      const kc = p.age < 0.1 ? 1 : k
      const [r, g, b] = thermalRGB(Math.min(0.996, Math.max(0.004, LIFT + toF(t, EQUIP)))).map(linear)
      p.color.r += (r * (1 - WHITE) + WHITE - p.color.r) * kc
      p.color.g += (g * (1 - WHITE) + WHITE - p.color.g) * kc
      p.color.b += (b * (1 - WHITE) + WHITE - p.color.b) * kc
      // 생기고 사라질 때 서서히, 카메라 바로 앞과 잘라 낸 앞줄에서는 보이지 않게
      const life = p.age / p.lifeTime
      const dist = Vector3.Distance(p.position, camera.position)
      p.color.a = isCut(p.position) ? 0 : OPACITY * smooth(0, 0.15, life) * (1 - smooth(0.7, 1, life)) * smooth(size * 0.8, size * 3, dist)
    }
  })
  return null
}
