import {
  FRICTION_K, MAX_SHOT_SPEED, MIN_STOP_SPEED, RESTITUTION_BALL, RESTITUTION_RAIL,
  SLIDE_DECEL, SPIN_DECAY, SUBSTEP_DT, RAIL_SPIN_K, RAIL_SLIDE
} from '../physics/constants'
import { rayCircleHit, raySegmentIntersect, vAdd, vClamp, vDist, vDot, vLen, vNorm, vScale, vSub } from '../physics/vec'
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

// 数值积分（与引擎 substep 同模型）：滑动→滚动摩擦含过零接管、侧旋衰减、库壁反射 + 侧旋 pull。
// 步长取引擎子步 SUBSTEP_DT，保证预测与引擎实际轨迹在离散层面逐项一致。
export function tracePath(
  start: Vec2,
  dir: Vec2,
  speed: number,
  table: TableGeom,
  maxSegments: number,
  spin?: { z: number; f: number }
): TraceResult {
  const points: Vec2[] = [start]
  const rails = offsetRails(table)
  let pos = start
  let d = vNorm(dir)
  let v = speed
  let s = spin ? { z: spin.z, f: spin.f } : undefined
  let segs = 0
  const h = SUBSTEP_DT
  const R = table.ballRadius
  const minX = table.bounds.x + R
  const maxX = table.bounds.x + table.bounds.w - R
  const minY = table.bounds.y + R
  const maxY = table.bounds.y + table.bounds.h - R
  for (let total = 0; total < 40000; total++) {
    // 摩擦（与引擎 substep 同公式）：接触点滑速 vc = v − f
    if (s) {
      const vc = v - s.f
      if (Math.abs(vc) > 1) {
        // 滑动段：常数减速度同时作用于线速度与前后旋（趋近滚动）
        const sd = Math.sign(vc)
        const dv = Math.min(SLIDE_DECEL * h, Math.abs(vc) / 3.5)
        const nv0 = v - dv * sd
        // 过零接管（同引擎）：速度恰落离散零点且余强后旋时，以微小反向速度继续滑动，
        // 由下一子步摩擦反向加速——拉杆回头（若此处停球抹旋，拉杆即退化为停球）
        const nv = Math.abs(nv0) < 1e-6 ? -1e-3 : nv0
        s.f += (dv * sd) * 2.5
        if (nv < 0) {
          // 线速度越过 0 反向：方向翻转、自旋相对新运动方向取反（世界系角速度不变）
          d = vScale(d, -1)
          v = -nv
          s.f = -s.f
        } else {
          v = nv
        }
      } else {
        // 滚动段：指数衰减，f 跟随 v
        const k = Math.exp(-FRICTION_K * h)
        v *= k
        s.f = v
      }
      // 侧旋独立衰减
      s.z *= Math.exp(-SPIN_DECAY * h)
    } else {
      v *= Math.exp(-FRICTION_K * h)
    }
    // 停球判定（与引擎 isSettled 一致）：强前后旋时线速度为零并不停——拉杆回头需继续回拉
    if (v < MIN_STOP_SPEED && (!s || Math.abs(s.f) < MIN_STOP_SPEED)) {
      points.push(pos)
      break
    }
    const step = v * h
    // 袋口截断（捕获半径 = 引擎的 p.radius + R）：入口交点在本子步内则截断
    let tPocket = Infinity
    let hitPocket: Pocket | null = null
    for (const p of table.pockets) {
      const t = rayCircleHit(pos, d, p.pos, p.radius + R)
      if (t !== null && t < tPocket) {
        tPocket = t
        hitPocket = p
      }
    }
    // 库壁截断（射线与内缩 rails 的交点；t=0 自交点跳过，避免原地振荡）
    let tRail = Infinity
    let railHit: { q: Vec2; n: Vec2 } | null = null
    for (const rail of rails) {
      const t = raySegmentIntersect(pos, d, rail.a, rail.b)
      if (t !== null && t > 1e-9 && t < tRail) {
        tRail = t
        railHit = {
          q: vAdd(pos, vScale(d, t)),
          n: vNorm({ x: -(rail.b.y - rail.a.y), y: rail.b.x - rail.a.x })
        }
      }
    }
    const tHit = Math.min(tPocket, tRail)
    if (tHit <= step) {
      if (tPocket <= tRail) {
        // 进袋：截断在袋口捕获圆入口
        points.push(vAdd(pos, vScale(d, tPocket)))
        return { points, pocket: hitPocket }
      }
      // 碰库：段计数 + 反射 + 库壁侧旋（与引擎等效公式）
      // 袋口捕获优先于反射（引擎子步顺序：库壁碰撞 → 袋口捕获，捕获半径 p.radius+R）：
      // 角袋吻等场景碰库点恰落在捕获圆内（如球心距袋心 41 < 43），预测须标记进袋而非反射出界
      for (const p of table.pockets) {
        if (vDist(railHit!.q, p.pos) < p.radius + R) {
          points.push(railHit!.q)
          return { points, pocket: p }
        }
      }
      segs++
      if (segs > maxSegments) {
        points.push(railHit!.q)
        break
      }
      const n = railHit!.n
      // 反射：v' = v − (1+e)(v·n)n——切向保留、法向 ×(−e) 反转，方向缩放即速度衰减
      const dRefl = vSub(d, vScale(n, vDot(d, n) * (1 + RESTITUTION_RAIL)))
      const scale = vLen(dRefl)
      d = vScale(dRefl, 1 / scale)
      v *= scale
      if (s) {
        // 侧旋：切向 ×(1−RAIL_SLIDE) + 旋转方向 pull=RAIL_SPIN_K·z；z/f 同引擎衰减
        const vel = vScale(d, v)
        const vt = vSub(vel, vScale(n, vDot(vel, n)))
        const vtLen = vLen(vt)
        if (vtLen > 1e-9) {
          const pull = RAIL_SPIN_K * s.z
          const newVel = vAdd(vSub(vel, vScale(vt, RAIL_SLIDE)), vScale(vt, pull / vtLen))
          const nv = vLen(newVel)
          if (nv > 1e-9) {
            d = vScale(newVel, 1 / nv)
            v = nv
          }
        }
        s.z *= 1 - RAIL_SLIDE
        s.f *= 1 - RAIL_SLIDE
      }
      pos = railHit!.q
      points.push(pos)
      continue
    }
    pos = vAdd(pos, vScale(d, step))
    // 角袋开口盲区兜底（沿用旧几何语义）：越过内缩矩形即截断并钳制在边界——
    // 与物理引擎的位置钳制一致（球贴边停住，不反弹）
    if (pos.x < minX || pos.x > maxX || pos.y < minY || pos.y > maxY) {
      pos = {
        x: vClamp(pos.x, minX, maxX),
        y: vClamp(pos.y, minY, maxY)
      }
      // 角袋盲区出界钳制：钳制点若落在袋口捕获圆内（引擎捕获半径 p.radius+R，
      // 引擎对出界球先钳制再捕获）则标记进袋
      for (const p of table.pockets) {
        if (vDist(pos, p.pos) < p.radius + R) {
          points.push(pos)
          return { points, pocket: p }
        }
      }
      points.push(pos)
      break
    }
  }
  return { points, pocket: null }
}

export function predictShot(
  cuePos: Vec2,
  balls: Ball[],
  table: TableGeom,
  dir: Vec2,
  power: number,
  maxSegments = 3,
  cueSpin?: { z: number; f: number }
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
      const t = rayCircleHit(cuePos, d, p.pos, p.radius + table.ballRadius)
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
    // 白球走位带自旋：传入击球点偏移产生的初始 spin（调用方在触球后仍保有残余自旋时传入），
    // 拉杆回头/推杆跟进/塞球弯曲均由此数值积分呈现
    const cp = tracePath(hit.hitPoint, vScale(cueRemain, 1 / cueRemainSpeed), cueRemainSpeed, table, Math.max(1, maxSegments - 1), cueSpin)
    result.cuePath = cp.points
  }
  return result
}
