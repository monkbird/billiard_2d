import type { Vec2 } from './physics/vec'

export type BallGroup = 'solid' | 'stripe' | 'eight' | 'cue'

export interface Ball {
  id: number
  pos: Vec2
  vel: Vec2
  radius: number
  inPlay: boolean
  // 球面 3D 姿态（仅供渲染层）：体坐标→世界坐标的 3×3 行主序旋转矩阵，
  // 由引擎按无滑滚动（ω = ẑ×v/R）积分；undefined 视为单位阵
  rot?: number[]
  // 自旋（由击球点偏移产生）：z 侧旋（右塞为正）、f 前后旋（高杆为正/低杆为负）；
  // undefined 视为无自旋
  spin?: { z: number; f: number }
}

export function ballGroup(id: number): BallGroup {
  if (id === 0) return 'cue'
  if (id === 8) return 'eight'
  return id < 8 ? 'solid' : 'stripe'
}
