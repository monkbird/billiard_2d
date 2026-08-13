import { describe, expect, it } from 'vitest'
import { createSimulation, isSettled, placeCueBall, shoot, stepSimulation } from './engine'
import { createTable } from '../table'
import { BALL_RADIUS, TABLE_W } from './constants'
import { vDist } from './vec'
import type { Ball } from '../types'

const table = createTable()

function ball(id: number, x: number, y: number, vx = 0, vy = 0): Ball {
  return { id, pos: { x, y }, vel: { x: vx, y: vy }, radius: BALL_RADIUS, inPlay: true }
}

function runUntilSettled(sim: ReturnType<typeof createSimulation>, maxSteps = 20000): void {
  for (let i = 0; i < maxSteps && !isSettled(sim); i++) {
    stepSimulation(sim, 1 / 60)
  }
}

describe('球-球碰撞', () => {
  it('正碰：白球把速度传给目标球', () => {
    const sim = createSimulation([ball(0, 100, 100, 100, 0), ball(1, 128, 100, 0, 0)], table)
    stepSimulation(sim, 1 / 60)
    const [cue, t1] = sim.balls
    expect(t1.vel.x).toBeGreaterThan(85)      // ~97.5
    expect(cue.vel.x).toBeGreaterThanOrEqual(0)
    expect(cue.vel.x).toBeLessThan(5)          // ~2.5
    expect(sim.firstContactId).toBe(1)
    expect(sim.events.some((e) => e.type === 'contact')).toBe(true)
  })

  it('重叠球被分离到不重叠', () => {
    const sim = createSimulation([ball(0, 0, 100), ball(1, 20, 100)], table)
    stepSimulation(sim, 1 / 60)
    expect(vDist(sim.balls[0].pos, sim.balls[1].pos)).toBeGreaterThanOrEqual(2 * BALL_RADIUS - 0.5)
  })
})

describe('库壁碰撞', () => {
  it('贴右库壁向右滚的球被反弹回来', () => {
    const sim = createSimulation([ball(1, TABLE_W - BALL_RADIUS, 100, 100, 0)], table)
    stepSimulation(sim, 1 / 60)
    const b = sim.balls[0]
    expect(b.vel.x).toBeLessThan(-70)          // -100 * 0.82 ≈ -82
    expect(b.pos.x).toBeLessThanOrEqual(TABLE_W - BALL_RADIUS + 0.01)
    expect(sim.anyRailContact).toBe(true)
  })
})

describe('摩擦与停球', () => {
  it('慢速球最终停稳', () => {
    const sim = createSimulation([ball(1, 100, 100, 50, 0)], table)
    runUntilSettled(sim)
    expect(isSettled(sim)).toBe(true)
    expect(sim.balls[0].vel).toEqual({ x: 0, y: 0 })
  })
})

describe('袋口', () => {
  it('滚向角袋的球掉袋并产生事件', () => {
    const sim = createSimulation([ball(1, 890, 440, 60, 60)], table)
    runUntilSettled(sim)
    const b = sim.balls[0]
    expect(b.inPlay).toBe(false)
    expect(sim.events.some((e) => e.type === 'pocket' && e.ballId === 1)).toBe(true)
  })
})

describe('shoot 与摆放', () => {
  it('shoot 设置白球速度并重置事件', () => {
    const sim = createSimulation([ball(0, 100, 100), ball(1, 300, 100)], table)
    shoot(sim, { x: 1, y: 0 }, 0.5)
    expect(sim.balls[0].vel.x).toBeCloseTo(1200, 0)
    expect(sim.shotActive).toBe(true)
    expect(sim.events).toHaveLength(0)
    expect(sim.firstContactId).toBeNull()
  })

  it('placeCueBall 合法性校验', () => {
    const sim = createSimulation([ball(0, 100, 100), ball(1, 300, 300)], table)
    expect(placeCueBall(sim, { x: 280, y: 300 }, 'free')).toBe(false) // 与 1 号重叠
    expect(placeCueBall(sim, { x: 400, y: 100 }, 'behind-head-string')).toBe(false) // 越过开球线
    expect(placeCueBall(sim, { x: 400, y: 200 }, 'behind-head-string')).toBe(true)
    expect(sim.balls[0].pos).toEqual({ x: 400, y: 200 })
    expect(sim.balls[0].inPlay).toBe(true)
  })
})
