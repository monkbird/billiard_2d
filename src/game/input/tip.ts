import { K_ROLL, K_SIDE, K_TIP_LOSS, SPIN_MAX_TIP } from '../physics/constants'
import { vClamp } from '../physics/vec'

export const TIP_STEP = 0.1
export const TIP_MAX = 0.7

export function adjustTip(current: { x: number; y: number }, key: string): { x: number; y: number } {
  const clamp = (v: number) => Math.max(-TIP_MAX, Math.min(TIP_MAX, v))
  switch (key.toLowerCase()) {
    case 'w': return { x: current.x, y: clamp(current.y + TIP_STEP) }
    case 's': return { x: current.x, y: clamp(current.y - TIP_STEP) }
    case 'a': return { x: clamp(current.x - TIP_STEP), y: current.y }
    case 'd': return { x: clamp(current.x + TIP_STEP), y: current.y }
    case 'x': return { x: 0, y: 0 }
    default: return current
  }
}

// tip → 击球瞬间初始自旋 + 减损 v0：引擎 shoot 与预测（predictShot）共用，保证两侧同公式。
// 偏移夹紧到 [−SPIN_MAX_TIP, SPIN_MAX_TIP]（防止越界 tip 使速度损失系数为负、球反向出杆）；
// 自旋按未减损 v0 计（与引擎历史行为一致）；v0 返回已含 K_TIP_LOSS 偏移减损
export function tipToSpin(
  tip: { x: number; y: number } | undefined,
  v0: number
): { spin: { z: number; f: number } | undefined; v0: number } {
  if (!tip) return { spin: undefined, v0 }
  const cx = vClamp(tip.x, -SPIN_MAX_TIP, SPIN_MAX_TIP)
  const cy = vClamp(tip.y, -SPIN_MAX_TIP, SPIN_MAX_TIP)
  return {
    spin: { z: K_SIDE * cx * v0, f: K_ROLL * cy * v0 },
    v0: v0 * (1 - K_TIP_LOSS * (cx * cx + cy * cy))
  }
}

export function tipLabel(tip: { x: number; y: number }): string {
  const parts: string[] = []
  if (Math.abs(tip.y) > 0.001) parts.push(tip.y > 0 ? '高杆' : '低杆')
  if (Math.abs(tip.x) > 0.001) parts.push(tip.x > 0 ? '右塞' : '左塞')
  return parts.join('·')
}
