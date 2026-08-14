import {
  FRICTION_K, MIN_STOP_SPEED, MAX_SHOT_SPEED,
  RESTITUTION_BALL, RESTITUTION_RAIL, SUBSTEP_DT,
  K_SIDE, K_ROLL, K_TIP_LOSS, SPIN_MAX_TIP, SLIDE_DECEL, SPIN_DECAY,
  RAIL_SPIN_K, RAIL_SLIDE
} from './constants'
import { closestPointOnSegment, vAdd, vClamp, vDist, vDot, vLen, vNorm, vScale, vSub } from './vec'
import type { Vec2 } from './vec'
import type { Ball } from '../types'
import type { Rail, TableGeom } from '../table'

export interface PhysicsEvent {
  type: 'contact' | 'rail' | 'pocket'
  ballId: number
  otherBallId?: number
  // pocket 事件专用：袋口在 table.pockets 中的索引（8 号进袋方式/翻袋判定等统计用）
  pocketIndex?: number
}

export interface Simulation {
  balls: Ball[]
  table: TableGeom
  events: PhysicsEvent[]
  firstContactId: number | null
  anyRailContact: boolean
  shotActive: boolean
}

export function createSimulation(balls: Ball[], table: TableGeom): Simulation {
  return {
    balls: balls.map((b) => ({ ...b, pos: { ...b.pos }, vel: { ...b.vel } })),
    table,
    events: [],
    firstContactId: null,
    anyRailContact: false,
    shotActive: true
  }
}

export function shoot(sim: Simulation, dir: Vec2, power: number, tip?: { x: number; y: number }): void {
  const cue = sim.balls[0]
  const d = vNorm(dir)
  const v0 = power * MAX_SHOT_SPEED
  cue.vel = vScale(d, v0)
  if (tip) {
    // 击球点偏移：y 沿击球方向（高低杆）、x 垂直（塞）；初始自旋与速度损失。
    // 夹紧到 [−SPIN_MAX_TIP, SPIN_MAX_TIP]：防止越界 tip 使速度损失系数为负、球反向出杆
    const cx = vClamp(tip.x, -SPIN_MAX_TIP, SPIN_MAX_TIP)
    const cy = vClamp(tip.y, -SPIN_MAX_TIP, SPIN_MAX_TIP)
    const z = K_SIDE * cx * v0
    const f = K_ROLL * cy * v0
    cue.spin = { z, f }
    cue.vel = vScale(d, v0 * (1 - K_TIP_LOSS * (cx * cx + cy * cy)))
  } else {
    cue.spin = undefined
  }
  sim.events = []
  sim.firstContactId = null
  sim.anyRailContact = false
  sim.shotActive = true
}

export function isSettled(sim: Simulation): boolean {
  if (!sim.shotActive) return true
  // 线速度低于阈值还不够：强前后旋（|f| ≥ 阈值）的球即使中心速度近乎零仍处于滑动状态
  // （接触点滑速 vc = v − f 仍大），摩擦会使其反向/继续加速——拉杆回头过零瞬间若判停即冻结。
  // 侧旋 z 不驱动平移，不参与判定
  return sim.balls.every((b) => !b.inPlay || (vLen(b.vel) < MIN_STOP_SPEED && (!b.spin || Math.abs(b.spin.f) < MIN_STOP_SPEED)))
}

// 空闲判定：全静止且无重叠。重叠的静止球仍需位置修正（物理分离），不属空闲——
// 否则 createSimulation 产物的重叠球永远无法被分离
function isIdle(sim: Simulation): boolean {
  if (!isSettled(sim)) return false
  const { balls } = sim
  for (let i = 0; i < balls.length; i++) {
    const a = balls[i]
    if (!a.inPlay) continue
    for (let j = i + 1; j < balls.length; j++) {
      const b = balls[j]
      if (!b.inPlay) continue
      if (vDist(a.pos, b.pos) < a.radius + b.radius - 0.5) return false
    }
  }
  return true
}

export function stepSimulation(sim: Simulation, dt: number): void {
  if (!sim.shotActive) return
  // 空闲自停：createSimulation 默认 shotActive=true，而摆好的球全静止——首帧即标记结束，
  // 使 GameCanvas 每帧都有机会处理空闲 sim，App 层无需再手动复位 shotActive
  if (isIdle(sim)) {
    sim.balls.forEach((b) => { b.vel = { x: 0, y: 0 } })
    sim.shotActive = false
    return
  }
  const steps = Math.max(1, Math.ceil(dt / SUBSTEP_DT))
  const h = dt / steps
  for (let s = 0; s < steps; s++) {
    substep(sim, h)
    if (isIdle(sim)) {
      sim.balls.forEach((b) => { b.vel = { x: 0, y: 0 } })
      sim.shotActive = false
      return
    }
  }
}

function substep(sim: Simulation, h: number): void {
  const { balls, table } = sim
  // 1. 位置积分（同步积分球面姿态：无滑滚动 ω = ẑ×v/R，转轴为水平面内垂直于速度的方向，
  //    每子步绕该轴旋转 v·h/R 弧度——供渲染层做数字徽标/色带的真实滚动投影）
  for (const b of balls) {
    if (!b.inPlay) continue
    b.pos = vAdd(b.pos, vScale(b.vel, h))
    const speed = vLen(b.vel)
    if (speed > 1e-9) {
      b.rot = rollRot(b.rot, -b.vel.y / speed, b.vel.x / speed, (speed * h) / b.radius)
    }
  }
  // 2. 球-球碰撞
  for (let i = 0; i < balls.length; i++) {
    const a = balls[i]
    if (!a.inPlay) continue
    for (let j = i + 1; j < balls.length; j++) {
      const b = balls[j]
      if (!b.inPlay) continue
      const d = vSub(b.pos, a.pos)
      const dist = vLen(d)
      const minDist = a.radius + b.radius
      if (dist >= minDist || dist < 1e-9) continue
      const n = vScale(d, 1 / dist)
      const overlap = minDist - dist
      a.pos = vSub(a.pos, vScale(n, overlap / 2))
      b.pos = vAdd(b.pos, vScale(n, overlap / 2))
      const rel = vDot(vSub(a.vel, b.vel), n)
      if (rel > 0) {
        const impulse = (rel * (1 + RESTITUTION_BALL)) / 2
        a.vel = vSub(a.vel, vScale(n, impulse))
        b.vel = vAdd(b.vel, vScale(n, impulse))
        if (a.id === 0 || b.id === 0) {
          const other = a.id === 0 ? b.id : a.id
          if (sim.firstContactId === null) sim.firstContactId = other
        }
        sim.events.push({ type: 'contact', ballId: a.id, otherBallId: b.id })
      }
    }
  }
  // 3. 库壁碰撞
  for (const b of balls) {
    if (!b.inPlay) continue
    for (const rail of table.rails) {
      const q = closestPointOnSegment(b.pos, rail.a, rail.b)
      const d = vSub(b.pos, q)
      const dist = vLen(d)
      if (dist >= b.radius) continue
      const n = dist < 1e-9 ? railNormal(rail, table) : vScale(d, 1 / dist)
      b.pos = vAdd(q, vScale(n, b.radius))
      const vn = vDot(b.vel, n)
      if (vn < 0) {
        b.vel = vSub(b.vel, vScale(n, vn * (1 + RESTITUTION_RAIL)))
        // 侧旋：切向分量受自旋影响（塞球碰库弯曲）；库壁摩擦衰减切向与侧旋
        const sp = b.spin
        if (sp) {
          const vt = vSub(b.vel, vScale(n, vDot(b.vel, n)))
          const vtLen = vLen(vt)
          if (vtLen > 1e-9) {
            const vtDir = vScale(vt, 1 / vtLen)
            const pull = RAIL_SPIN_K * sp.z
            b.vel = vAdd(vSub(b.vel, vScale(vt, RAIL_SLIDE)), vScale(vtDir, pull))
          }
          sp.z *= 1 - RAIL_SLIDE
          sp.f *= 1 - RAIL_SLIDE
        }
        sim.anyRailContact = true
        sim.events.push({ type: 'rail', ballId: b.id })
      }
    }
  }
  // 4. 袋口（捕获半径含球半径：捕获圆在库壁外（中心外扩 16、半径 30），
  //    而球心被钳制在库壁内侧——只有捕获圆延伸进界内一个球半径，进球才能被捕捉）
  for (const b of balls) {
    if (!b.inPlay) continue
    for (let i = 0; i < table.pockets.length; i++) {
      const p = table.pockets[i]
      if (vDist(b.pos, p.pos) < p.radius + table.ballRadius) {
        b.inPlay = false
        b.vel = { x: 0, y: 0 }
        sim.events.push({ type: 'pocket', ballId: b.id, pocketIndex: i })
        break
      }
    }
  }
  // 4.5 位置钳制：球心不得越过库壁内侧（防角袋库壁端点与袋口捕获圆之间的缝隙逃逸）
  const minX = table.bounds.x + table.ballRadius
  const maxX = table.bounds.x + table.bounds.w - table.ballRadius
  const minY = table.bounds.y + table.ballRadius
  const maxY = table.bounds.y + table.bounds.h - table.ballRadius
  for (const b of balls) {
    if (!b.inPlay) continue
    b.pos.x = vClamp(b.pos.x, minX, maxX)
    b.pos.y = vClamp(b.pos.y, minY, maxY)
  }
  // 5. 摩擦：滑动→滚动两段模型。
  // 接触点滑动速度 v_c = v − f（f 为 R·ω 线速度当量，滚动条件 f=v）：
  // 滑动段（|v_c| > ε）：常数减速度 SLIDE_DECEL 同时作用于线速度与前后旋（趋近滚动）；
  // 滚动段：指数衰减（f 保持跟随 v）；侧旋 z 独立指数衰减
  for (const b of balls) {
    if (!b.inPlay) continue
    const speed = vLen(b.vel)
    if (speed < 1e-9) { b.vel = { x: 0, y: 0 }; b.spin = undefined; continue }
    const dir = vScale(b.vel, 1 / speed)
    const sp = b.spin
    if (!sp) {
      // 无 spin：纯滚动指数衰减（与历史行为一致）
      const k = Math.exp(-FRICTION_K * h)
      b.vel = vScale(b.vel, k)
      continue
    }
    // 前后旋：滑动收敛到滚动。摩擦作用于接触点滑速 vc = v − f（f 为 R·ω 线速度当量，滚动条件 f=v）：
    // 线速度与前后旋分别以 SLIDE_DECEL 与 2.5×SLIDE_DECEL 收敛，|vc| 总衰减率 3.5×SLIDE_DECEL。
    // dv 以 |vc|/3.5 封顶 → 每步恰落滚动线或同侧逼近，无过冲振荡（原"吸附到滚动"防振荡分支
    // 因此为死代码：2.5·dv ≤ 2.5/3.5·|vc| < |vc|，分支门 |vc|>1 内恒不成立，已删除）。
    // 线速度允许越过 0 反向（拉杆：白球后旋被摩擦反向拖回），方向反转时自旋相对新方向取反
    const vc = speed - sp.f
    if (Math.abs(vc) > 1) {
      const s = Math.sign(vc)
      const dv = Math.min(SLIDE_DECEL * h, Math.abs(vc) / 3.5)
      const nv0 = speed - dv * s
      // 速度恰落在离散零点（speed == SLIDE_DECEL·h 且余强后旋）：此处停球抹旋会把拉杆退化为
      // 停球——物理上接触点仍在滑移（|vc|>1），摩擦应使球反向起步；以微小反向速度继续滑动，
      // 由下方翻转路径接管过零（下一次步即被摩擦反向加速）
      const nv = Math.abs(nv0) < 1e-6 ? -1e-3 : nv0
      sp.f += (dv * s) * 2.5
      b.vel = vScale(dir, nv)
      // 线速度越过 0 反向：自旋相对新运动方向取反（世界系角速度不变）
      if (nv < 0) sp.f = -sp.f
    } else {
      // 滚动：指数衰减，f 跟随 v
      const k = Math.exp(-FRICTION_K * h)
      b.vel = vScale(b.vel, k)
      sp.f = vLen(b.vel)
    }
    // 侧旋独立衰减
    sp.z *= Math.exp(-SPIN_DECAY * h)
    if (Math.abs(sp.z) < 1e-6 && Math.abs(sp.f) < 1e-6) b.spin = undefined
  }
}

function railNormal(rail: Rail, table: TableGeom) {
  const mid = vScale(vAdd(rail.a, rail.b), 0.5)
  const center = { x: table.bounds.x + table.bounds.w / 2, y: table.bounds.y + table.bounds.h / 2 }
  const n = vNorm(vSub(center, mid))
  return vLen(n) < 1e-9 ? { x: 0, y: 1 } : n
}

// Rodrigues 旋转：绕单位轴 (ax, ay, 0)（转轴在台面内，垂直于速度）旋转 ang 弧度，
// 左乘到现有姿态矩阵上（世界系增量旋转）。m 为 3×3 行主序，undefined 视为单位阵
function rollRot(m: number[] | undefined, ax: number, ay: number, ang: number): number[] {
  const c = Math.cos(ang)
  const s = Math.sin(ang)
  const t = 1 - c
  const r = [
    c + ax * ax * t, ax * ay * t, ay * s,
    ax * ay * t, c + ay * ay * t, -ax * s,
    -ay * s, ax * s, c
  ]
  if (!m) return r
  const out = new Array<number>(9)
  for (let i = 0; i < 3; i++) {
    for (let j = 0; j < 3; j++) {
      out[i * 3 + j] = r[i * 3] * m[j] + r[i * 3 + 1] * m[3 + j] + r[i * 3 + 2] * m[6 + j]
    }
  }
  return out
}

export function placeCueBall(sim: Simulation, pos: Vec2, constraint: 'free' | 'behind-head-string'): boolean {
  const { table, balls } = sim
  const R = table.ballRadius
  if (pos.x < table.bounds.x + R || pos.x > table.bounds.x + table.bounds.w - R) return false
  if (pos.y < table.bounds.y + R || pos.y > table.bounds.y + table.bounds.h - R) return false
  // 开球端在左侧：开球线后的合法摆放区为 x <= headString
  if (constraint === 'behind-head-string' && pos.x > table.headString) return false
  // 袋口捕获区（与 substep 捕获半径一致）：摆进袋口捕获圆内的球下一帧即被捕获
  for (const p of table.pockets) {
    if (vDist(pos, p.pos) < p.radius + R) return false
  }
  for (const b of balls) {
    if (!b.inPlay || b.id === 0) continue
    if (vDist(b.pos, pos) < b.radius + R) return false
  }
  const cue = balls[0]
  cue.pos = { ...pos }
  cue.vel = { x: 0, y: 0 }
  cue.inPlay = true
  return true
}
