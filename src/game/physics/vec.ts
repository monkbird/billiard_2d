export interface Vec2 { x: number; y: number }

export function vAdd(a: Vec2, b: Vec2): Vec2 { return { x: a.x + b.x, y: a.y + b.y } }
export function vSub(a: Vec2, b: Vec2): Vec2 { return { x: a.x - b.x, y: a.y - b.y } }
export function vScale(a: Vec2, s: number): Vec2 { return { x: a.x * s, y: a.y * s } }
export function vDot(a: Vec2, b: Vec2): number { return a.x * b.x + a.y * b.y }
export function vCross(a: Vec2, b: Vec2): number { return a.x * b.y - a.y * b.x }
export function vLen(a: Vec2): number { return Math.hypot(a.x, a.y) }
export function vDist(a: Vec2, b: Vec2): number { return Math.hypot(a.x - b.x, a.y - b.y) }

export function vNorm(a: Vec2): Vec2 {
  const l = vLen(a)
  return l < 1e-9 ? { x: 0, y: 0 } : { x: a.x / l, y: a.y / l }
}

export function vReflect(v: Vec2, n: Vec2): Vec2 {
  const d = 2 * vDot(v, n)
  return { x: v.x - d * n.x, y: v.y - d * n.y }
}

export function vRotate(v: Vec2, ang: number): Vec2 {
  const c = Math.cos(ang)
  const s = Math.sin(ang)
  return { x: v.x * c - v.y * s, y: v.x * s + v.y * c }
}

export function vPerp(v: Vec2): Vec2 { return { x: v.y === 0 ? 0 : -v.y, y: v.x } }

export function vClamp(x: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, x))
}

export function raySegmentIntersect(p: Vec2, d: Vec2, a: Vec2, b: Vec2): number | null {
  const ab = vSub(b, a)
  const denom = vCross(d, ab)
  if (Math.abs(denom) < 1e-9) return null
  const t = vCross(vSub(a, p), ab) / denom
  const u = vCross(vSub(a, p), d) / denom
  if (t >= 0 && u >= 0 && u <= 1) return t
  return null
}

export function rayCircleHit(p: Vec2, d: Vec2, c: Vec2, r: number): number | null {
  const m = vSub(p, c)
  const b = vDot(m, d)
  const disc = b * b - (vDot(m, m) - r * r)
  // 仅微小负 disc（相切边界的浮点噪声）按 0 处理；明显为负 = 射线不穿圆
  if (disc < -1e-9) return null
  const discSq = Math.max(0, disc)
  const t = -b - Math.sqrt(discSq)
  // 容差：相切边界浮点噪声使 t 微负（如 -1e-14），视为 0 截断
  if (t >= -1e-6) return Math.max(0, t)
  // 起点在圆内时小根为负（入口在射线背后），回退到出口交点（大根）
  const t2 = -b + Math.sqrt(discSq)
  return t2 >= 0 ? t2 : null
}

export function closestPointOnSegment(p: Vec2, a: Vec2, b: Vec2): Vec2 {
  const ab = vSub(b, a)
  const t = vClamp(vDot(vSub(p, a), ab) / Math.max(vDot(ab, ab), 1e-9), 0, 1)
  return vAdd(a, vScale(ab, t))
}
