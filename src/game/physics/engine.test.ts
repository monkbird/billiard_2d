import { describe, expect, it } from 'vitest'
import { createSimulation, isSettled, placeCueBall, shoot, stepSimulation } from './engine'
import { createTable } from '../table'
import { BALL_RADIUS, TABLE_H, TABLE_W } from './constants'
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
    // 库壁钳制把左侧球固定在界内（x=14），分离逐子步收敛，需多帧推进到无重叠
    for (let i = 0; i < 10 && vDist(sim.balls[0].pos, sim.balls[1].pos) < 2 * BALL_RADIUS - 0.5; i++) {
      stepSimulation(sim, 1 / 60)
    }
    expect(vDist(sim.balls[0].pos, sim.balls[1].pos)).toBeGreaterThanOrEqual(2 * BALL_RADIUS - 0.5)
    expect(sim.balls[0].pos.x).toBeGreaterThanOrEqual(BALL_RADIUS - 1e-6)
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

describe('位置钳制', () => {
  it('角袋走廊上方的球被钳制在界内且不被误捕获', () => {
    // 球 (30,20) 高速上冲：位于左库壁端点(x=46)与左上角袋捕获圆(-16,-16, r=44 含球半径)之间的缝隙走廊，
    // 钳制后停在 (30,14)（距捕获圆心 sqrt(46²+30²)=54.9 > 44，未被捕获），不得逃出桌面
    const sim = createSimulation([ball(1, 30, 20, 0, -300)], table)
    runUntilSettled(sim)
    const b = sim.balls[0]
    expect(b.inPlay).toBe(true)
    expect(b.pos.x).toBeGreaterThanOrEqual(BALL_RADIUS - 1e-6)
    expect(b.pos.x).toBeLessThanOrEqual(TABLE_W - BALL_RADIUS + 1e-6)
    expect(b.pos.y).toBeGreaterThanOrEqual(BALL_RADIUS - 1e-6)
    expect(b.pos.y).toBeLessThanOrEqual(TABLE_H - BALL_RADIUS + 1e-6)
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
    expect(placeCueBall(sim, { x: 400, y: 100 }, 'behind-head-string')).toBe(false) // 越过开球线（球堆侧）
    expect(placeCueBall(sim, { x: 886, y: 436 }, 'free')).toBe(false) // 右下角袋捕获区（捕获圆含球半径伸入界内）
    expect(placeCueBall(sim, { x: 880, y: 440 }, 'free')).toBe(false) // 越界（角袋口外侧）
    expect(placeCueBall(sim, { x: 200, y: 300 }, 'behind-head-string')).toBe(true)
    expect(sim.balls[0].pos).toEqual({ x: 200, y: 300 })
    expect(sim.balls[0].inPlay).toBe(true)
  })
})
