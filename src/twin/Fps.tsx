import { useFrame } from '@react-three/fiber'
import { useEffect, useRef } from 'react'

/** 실제로 그린 프레임 수. Canvas 안의 FrameCounter가 올리고 Canvas 밖의 Fps가 읽는다. */
let frames = 0

/** Canvas 안에 둔다. 그릴 때마다 센다. */
export function FrameCounter() {
  useFrame(() => {
    frames++
  })
  return null
}

/** 초당 프레임 수. React를 다시 그리지 않도록 0.5초마다 글자만 바꾼다. */
export function Fps() {
  const el = useRef<HTMLDivElement>(null)
  useEffect(() => {
    let last = performance.now()
    frames = 0
    const id = setInterval(() => {
      const now = performance.now()
      const fps = (frames * 1000) / (now - last)
      frames = 0
      last = now
      if (!el.current) return
      el.current.textContent = `${Math.round(fps)} FPS`
      el.current.dataset.level = fps < 30 ? 'low' : fps < 50 ? 'mid' : 'ok'
    }, 500)
    return () => clearInterval(id)
  }, [])
  return <div ref={el} className="fps" aria-hidden="true">– FPS</div>
}
