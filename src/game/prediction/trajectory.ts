import { FRICTION_K, MAX_SHOT_SPEED, MIN_STOP_SPEED, RESTITUTION_BALL, RESTITUTION_RAIL } from '../physics/constants'
import { rayCircleHit, raySegmentIntersect, vAdd, vDist, vDot, vLen, vNorm, vScale, vSub } from '../physics/vec'
import type { Vec2 } from '../physics/vec'
import type { Ball } from '../types'
import type { Pocket, Rail, TableGeom } from '../table'

export interface PredictionResult {
  aimStart: Vec2
  aimEnd: Vec2
  hitBallId: number | null
  targetPath: Vec2[]
  cuePath: Vec2[]
  targetPocket: Pocket | null
}

export interface TraceResult {
  points: Vec2[]
  pocket: Pocket | null
}

export function rayBallHit(cuePos: Vec2, dir: Vec2, ballPos: Vec2, radius: number): number | null {
  const q = vSub(ballPos, cuePos)
  const proj = vDot(q, dir)
  // clamp 非负：球恰好接触（|q|²≈proj²）时浮点误差会得到微负 perp² → √ 超 proj
  const perp2 = Math.max(0, vDot(q, q) - proj * proj)
  const r2 = (2 * radius) * (2 * radius)
  if (perp2 > r2) return null
  const t = proj - Math.sqrt(r2 - perp2)
  // 容差：相切边界（|q|≈2R）浮点噪声使 t 微负（如 -1e-14），视为 0 命中
  return t >= -1e-6 ? Math.max(0, t) : null
}

export function firstCollisionBall(
  cuePos: Vec2,
  dir: Vec2,
  balls: Ball[],
  radius: number
): { ballId: number; hitPoint: Vec2 } | null {
  let bestId = -1
  let bestT = Infinity
  for (const b of balls) {
    if (b.id === 0 || !b.inPlay) continue
    const t = rayBallHit(cuePos, dir, b.pos, radius)
    if (t !== null && t < bestT) {
      bestT = t
      bestId = b.id
    }
  }
  if (bestId < 0) return null
  return { ballId: bestId, hitPoint: vAdd(cuePos, vScale(dir, bestT)) }
}

// rails 向内偏移 R：球心轨迹的反射线（袋口处保留开口）
function offsetRails(table: TableGeom): Rail[] {
  const R = table.ballRadius
  const center = { x: table.bounds.x + table.bounds.w / 2, y: table.bounds.y + table.bounds.h / 2 }
  return table.rails.map((rail) => {
    // 法线取 rail 自身的垂线方向（而非 center 指向 rail 中点的连线），
    // 保证左右库壁的偏移严格水平、上下库壁的偏移严格垂直；朝向台面中心取正
    const ab = vSub(rail.b, rail.a)
    let n = vNorm({ x: -ab.y, y: ab.x })
    if (vDot(vSub(center, rail.a), n) < 0) n = vScale(n, -1)
    return { a: vAdd(rail.a, vScale(n, R)), b: vAdd(rail.b, vScale(n, R)) }
  })
}

export function tracePath(
  start: Vec2,
  dir: Vec2,
  speed: number,
  table: TableGeom,
  maxSegments: number
): TraceResult {
  const points: Vec2[] = [start]
  const rails = offsetRails(table)
  let pos = start
  let d = dir
  let v = speed
  for (let seg = 0; seg < maxSegments && v >= MIN_STOP_SPEED; seg++) {
    const L = (v - MIN_STOP_SPEED) / FRICTION_K
    // 袋口截断
    let tPocket = Infinity
    let hitPocket: Pocket | null = null
    for (const p of table.pockets) {
      const t = rayCircleHit(pos, d, p.pos, p.radius * 0.9)
      if (t !== null && t < tPocket) {
        tPocket = t
        hitPocket = p
      }
    }
    // 库壁截断
    let tRail = Infinity
    for (const rail of rails) {
      const t = raySegmentIntersect(pos, d, rail.a, rail.b)
      // 段起点位于刚反弹过的库壁上（t=0 自交点），射线正离开该库壁，需跳过以免原地振荡
      if (t !== null && t > 1e-6 && t < tRail) tRail = t
    }
    // 角袋开口盲区兜底：轨迹穿过角袋 L 形开口（无库壁命中、无袋口截断）时，
    // 用完整内缩矩形截断——与物理引擎的位置钳制语义一致（球贴边停住，不反弹）
    let tRect = Infinity
    if (!Number.isFinite(tRail) && !Number.isFinite(tPocket)) {
      const R = table.ballRadius
      const minX = table.bounds.x + R
      const maxX = table.bounds.x + table.bounds.w - R
      const minY = table.bounds.y + R
      const maxY = table.bounds.y + table.bounds.h - R
      const rectEdges: Rail[] = [
        { a: { x: minX, y: minY }, b: { x: maxX, y: minY } },
        { a: { x: minX, y: maxY }, b: { x: maxX, y: maxY } },
        { a: { x: minX, y: minY }, b: { x: minX, y: maxY } },
        { a: { x: maxX, y: minY }, b: { x: maxX, y: maxY } }
      ]
      for (const e of rectEdges) {
        const t = raySegmentIntersect(pos, d, e.a, e.b)
        if (t !== null && t > 1e-6 && t < tRect) tRect = t
      }
    }
    const tEnd = Math.min(tPocket, tRail, tRect, L)
    const stop = vAdd(pos, vScale(d, tEnd))
    points.push(stop)
    if (tPocket <= tRail && tPocket < L) {
      return { points, pocket: hitPocket }
    }
    if (tRail < L) {
      pos = stop
      const refl = reflectAtRail(stop, d, rails)
      d = refl.dir
      v *= refl.scale
      continue
    }
    break
  }
  return { points, pocket: null }
}

// 引擎等效反射：碰库时 v' = v − (1+e)(v·n)n——切向分量保留、法向分量 ×(−e) 反转，
// 恢复系数只衰减法向，因此反射角 ≠ 入射角（方向更贴库壁）。
// 旧镜面模型（法向完全反转 + 整体 ×e）在斜入射下方向系统性偏差，多段反弹被逐段放大。
// 返回反射方向与速度缩放；容差内命中多条 rail 时取第一条
function reflectAtRail(stop: Vec2, d: Vec2, rails: Rail[]): { dir: Vec2; scale: number } {
  for (const rail of rails) {
    const t1 = raySegmentIntersect(stop, d, rail.a, rail.b)
    if (t1 !== null && t1 < 1e-6) {
      const ab = vSub(rail.b, rail.a)
      const n = vNorm({ x: -ab.y, y: ab.x })
      const dRefl = vSub(d, vScale(n, vDot(d, n) * (1 + RESTITUTION_RAIL)))
      const scale = vLen(dRefl)
      return { dir: vScale(dRefl, 1 / scale), scale }
    }
  }
  return { dir: d, scale: 1 }
}

export function predictShot(
  cuePos: Vec2,
  balls: Ball[],
  table: TableGeom,
  dir: Vec2,
  power: number,
  maxSegments = 3
): PredictionResult {
  const d = vNorm(dir)
  const result: PredictionResult = {
    aimStart: cuePos,
    aimEnd: cuePos,
    hitBallId: null,
    targetPath: [],
    cuePath: [],
    targetPocket: null
  }
  const hit = firstCollisionBall(cuePos, d, balls, table.ballRadius)
  if (!hit) {
    // 无碰撞球：瞄准线画到最近库壁，正对袋口开口时被袋口捕获圆（radius*0.9）截断
    let tEnd = Infinity
    for (const rail of offsetRails(table)) {
      const t = raySegmentIntersect(cuePos, d, rail.a, rail.b)
      if (t !== null && t < tEnd) tEnd = t
    }
    for (const p of table.pockets) {
      const t = rayCircleHit(cuePos, d, p.pos, p.radius * 0.9)
      if (t !== null && t < tEnd) tEnd = t
    }
    // 兜底：射线既无袋口也无库壁交点（理论不可能），clamp 到球桌对角线长度量级
    if (!Number.isFinite(tEnd)) tEnd = 1000
    result.aimEnd = vAdd(cuePos, vScale(d, tEnd))
    return result
  }
  result.hitBallId = hit.ballId
  result.aimEnd = hit.hitPoint
  const target = balls.find((b) => b.id === hit.ballId)!
  // 碰撞法线取接触瞬间的球心连线（hitPoint→target），与引擎子步碰撞一致；
  // 若取当前白球位置→target，切角球的预测方向会系统性偏向瞄准线方向
  const n = vNorm(vSub(target.pos, hit.hitPoint))
  // 白球走到接触点前已被摩擦减速：指数衰减模型下 v_contact = v0 − K·行程（与 tracePath 同源）
  const aimDist = vDist(hit.hitPoint, cuePos)
  const vContact = Math.max(power * MAX_SHOT_SPEED - FRICTION_K * aimDist, 0)
  const vn = vDot(vScale(d, vContact), n)
  const targetSpeed = (vn * (1 + RESTITUTION_BALL)) / 2
  const cueRemain = vSub(vScale(d, vContact), vScale(n, targetSpeed))
  const cueRemainSpeed = vLen(cueRemain)

  const tp = tracePath(target.pos, n, targetSpeed, table, maxSegments)
  result.targetPath = tp.points
  result.targetPocket = tp.pocket
  if (cueRemainSpeed >= MIN_STOP_SPEED * 1.5) {
    const cp = tracePath(hit.hitPoint, vScale(cueRemain, 1 / cueRemainSpeed), cueRemainSpeed, table, Math.max(1, maxSegments - 1))
    result.cuePath = cp.points
  }
  return result
}
