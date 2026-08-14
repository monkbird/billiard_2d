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

export function tipLabel(tip: { x: number; y: number }): string {
  const parts: string[] = []
  if (Math.abs(tip.y) > 0.001) parts.push(tip.y > 0 ? '高杆' : '低杆')
  if (Math.abs(tip.x) > 0.001) parts.push(tip.x > 0 ? '右塞' : '左塞')
  return parts.join('·')
}
