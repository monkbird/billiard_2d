import type { Vec2 } from './physics/vec'

export type BallGroup = 'solid' | 'stripe' | 'eight' | 'cue'

export interface Ball {
  id: number
  pos: Vec2
  vel: Vec2
  radius: number
  inPlay: boolean
}

export function ballGroup(id: number): BallGroup {
  if (id === 0) return 'cue'
  if (id === 8) return 'eight'
  return id < 8 ? 'solid' : 'stripe'
}
