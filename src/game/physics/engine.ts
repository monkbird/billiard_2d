import {
  FRICTION_K, MIN_STOP_SPEED, MAX_SHOT_SPEED,
  RESTITUTION_BALL, RESTITUTION_RAIL, SUBSTEP_DT
} from './constants'
import { closestPointOnSegment, vAdd, vDist, vDot, vLen, vNorm, vScale, vSub } from './vec'
import type { Vec2 } from './vec'
import type { Ball } from '../types'
import type { Rail, TableGeom } from '../table'

export interface PhysicsEvent {
  type: 'contact' | 'rail' | 'pocket'
  ballId: number
  otherBallId?: number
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

export function shoot(sim: Simulation, dir: Vec2, power: number): void {
  const cue = sim.balls[0]
  cue.vel = vScale(vNorm(dir), power * MAX_SHOT_SPEED)
  sim.events = []
  sim.firstContactId = null
  sim.anyRailContact = false
  sim.shotActive = true
}

export function isSettled(sim: Simulation): boolean {
  if (!sim.shotActive) return true
  return sim.balls.every((b) => !b.inPlay || vLen(b.vel) < MIN_STOP_SPEED)
}

export function stepSimulation(sim: Simulation, dt: number): void {
  if (!sim.shotActive) return
  const steps = Math.max(1, Math.ceil(dt / SUBSTEP_DT))
  const h = dt / steps
  for (let s = 0; s < steps; s++) {
    substep(sim, h)
    if (isSettled(sim)) {
      sim.balls.forEach((b) => { b.vel = { x: 0, y: 0 } })
      sim.shotActive = false
      return
    }
  }
}

function substep(sim: Simulation, h: number): void {
  const { balls, table } = sim
  // 1. 位置积分
  for (const b of balls) {
    if (!b.inPlay) continue
    b.pos = vAdd(b.pos, vScale(b.vel, h))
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
        sim.anyRailContact = true
        sim.events.push({ type: 'rail', ballId: b.id })
      }
    }
  }
  // 4. 袋口
  for (const b of balls) {
    if (!b.inPlay) continue
    for (const p of table.pockets) {
      if (vDist(b.pos, p.pos) < p.radius) {
        b.inPlay = false
        b.vel = { x: 0, y: 0 }
        sim.events.push({ type: 'pocket', ballId: b.id })
        break
      }
    }
  }
  // 5. 摩擦
  for (const b of balls) {
    if (!b.inPlay) continue
    b.vel = vScale(b.vel, Math.exp(-FRICTION_K * h))
    if (vLen(b.vel) < MIN_STOP_SPEED) b.vel = { x: 0, y: 0 }
  }
}

function railNormal(rail: Rail, table: TableGeom) {
  const mid = vScale(vAdd(rail.a, rail.b), 0.5)
  const center = { x: table.bounds.x + table.bounds.w / 2, y: table.bounds.y + table.bounds.h / 2 }
  const n = vNorm(vSub(center, mid))
  return vLen(n) < 1e-9 ? { x: 0, y: 1 } : n
}

export function placeCueBall(sim: Simulation, pos: Vec2, constraint: 'free' | 'behind-head-string'): boolean {
  const { table, balls } = sim
  const R = table.ballRadius
  if (pos.x < R || pos.x > table.bounds.x + table.bounds.w - R) return false
  if (pos.y < R || pos.y > table.bounds.y + table.bounds.h - R) return false
  if (constraint === 'behind-head-string' && pos.y < table.headString) return false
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
