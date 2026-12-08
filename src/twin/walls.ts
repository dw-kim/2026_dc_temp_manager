/** 위를 걷어낸 층에서 쓰는 벽 */
import type { Batch } from './batch'

/** 외벽 두께 */
export const T = 0.35
/** 자른 벽의 높이 */
export const CUT = 1.15

/** 낮게 자른 벽. 잘린 면은 도면처럼 어둡게 칠한다. */
export function wall(b: Batch, ax: number, az: number, bx: number, bz: number, y: number, mat: 'wall' | 'facade' | 'facadeDark' | 'concrete' | 'clearGlass' = 'wall') {
  b.span(mat, ax, y, az, bx, y + CUT, bz)
  b.span('wallCut', ax - 0.005, y + CUT, az - 0.005, bx + 0.005, y + CUT + 0.04, bz + 0.005)
}
