import { realpathSync } from 'node:fs'
import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'

export default defineConfig({
  // VS Code 터미널이 드라이브 문자를 소문자(d:)로 열면 vitest가 모듈을 중복 로드하므로 정규화한다
  root: realpathSync.native('.'),
  // GitHub Pages처럼 하위 경로에 올릴 때는 BASE_PATH로 경로를 준다
  base: process.env.BASE_PATH ?? '/',
  plugins: [react()],
  worker: { format: 'es' },
  build: { chunkSizeWarningLimit: 1500 },
  test: { testTimeout: 120000 },
})
