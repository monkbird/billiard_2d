import { describe, expect, it } from 'vitest'
import { firstCollisionBall, predictShot, tracePath } from './trajectory'
import { createTable } from '../table'
import { BALL_RADIUS, SIDE_POCKET_R, TABLE_W } from '../physics/constants'
import type { Ball } from '../types'
import { vDot, vNorm } from '../physics/vec'

const table = createTable()

function ball(id: number, x: number, y: number): Ball {
  return { id, pos: { x, y }, vel: { x: 0, y: 0 }, radius: BALL_RADIUS, inPlay: true }
}

describe('firstCollisionBall', () => {
  it('返回射线方向最近的碰撞球', () => {
    const hit = firstCollisionBall({ x: 100, y: 100 }, { x: 1, y: 0 }, [ball(1, 200, 100), ball(2, 260, 100)], BALL_RADIUS)!
    expect(hit.ballId).toBe(1)
    expect(hit.hitPoint.x).toBeCloseTo(200 - 2 * BALL_RADIUS, 6)
  })

  it('无球可撞返回 null', () => {
    expect(firstCollisionBall({ x: 100, y: 100 }, { x: 1, y: 0 }, [ball(1, 200, 130)], BALL_RADIUS)).toBeNull()
  })
})

describe('predictShot 正碰', () => {
  it('瞄准线画到碰撞点，目标球轨迹沿球心连线', () => {
    const pred = predictShot({ x: 100, y: 100 }, [ball(1, 200, 100)], table, { x: 1, y: 0 }, 1)
    expect(pred.hitBallId).toBe(1)
    expect(pred.aimEnd.x).toBeCloseTo(200 - 2 * BALL_RADIUS, 3)
    expect(pred.aimEnd.y).toBeCloseTo(100, 3)
    expect(pred.targetPath.length).toBeGreaterThan(1)
    // 第一段沿 +x：反射点在内缩右边界 x = W - R = 886
    expect(pred.targetPath[1].x).toBeCloseTo(TABLE_W - BALL_RADIUS, 1)
    expect(pred.targetPath[1].y).toBeCloseTo(100, 1)
    // 第二段反弹后沿 -x
    expect(pred.targetPath[2].x).toBeCloseTo(BALL_RADIUS, 1)
    // 正碰：白球偏转线为空或极短
    expect(pred.cuePath.length).toBeLessThanOrEqual(2)
  })

  it('无碰撞球时瞄准线到库壁', () => {
    const pred = predictShot({ x: 100, y: 100 }, [], table, { x: 1, y: 0 }, 1)
    expect(pred.hitBallId).toBeNull()
    expect(pred.aimEnd.x).toBeCloseTo(TABLE_W - BALL_RADIUS, 1)
    expect(pred.targetPath).toHaveLength(0)
  })

  it('瞄准袋口且无球可撞时 aimEnd 保持有限', () => {
    // 白球正对右中袋开口（库壁开口 y∈(221,249)），offset rails 无交点
    const pred = predictShot({ x: 450, y: 225 }, [], table, { x: 1, y: 0 }, 1)
    expect(Number.isFinite(pred.aimEnd.x)).toBe(true)
    expect(Number.isFinite(pred.aimEnd.y)).toBe(true)
    // 袋口捕获圆（radius*0.9）交点：x ≈ 916 - 26*0.9 = 892.6，容差 3
    expect(Math.abs(pred.aimEnd.x - (916 - SIDE_POCKET_R * 0.9))).toBeLessThan(3)
  })

  it('切角 45°：白球偏转方向垂直于球心连线', () => {
    const d = vNorm({ x: 1, y: 1 })
    // 球心 (139.5, 100) 距 45° 射线的垂直距离 ≈ 27.93（接触圆半径 28），构成真实 45° 切角
    const pred = predictShot({ x: 100, y: 100 }, [ball(1, 139.5, 100)], table, d, 1)
    expect(pred.cuePath.length).toBeGreaterThan(1)
    const deflectDir = vNorm({ x: pred.cuePath[1].x - pred.cuePath[0].x, y: pred.cuePath[1].y - pred.cuePath[0].y })
    // 白球偏转方向与球心连线方向 (1,0) 近乎垂直
    expect(Math.abs(vDot(deflectDir, { x: 1, y: 0 }))).toBeLessThan(0.1)
  })

  it('力度影响轨迹长度', () => {
    const weak = predictShot({ x: 100, y: 100 }, [ball(1, 200, 100)], table, { x: 1, y: 0 }, 0.15)
    const strong = predictShot({ x: 100, y: 100 }, [ball(1, 200, 100)], table, { x: 1, y: 0 }, 1)
    expect(weak.targetPath.length).toBeLessThanOrEqual(strong.targetPath.length)
    expect(weak.targetPath[1].x).toBeLessThan(strong.targetPath[1].x)
  })
})

describe('predictShot 进袋预测', () => {
  it('目标球对准角袋时标记袋口', () => {
    // 右下角袋心 (916, 466)，目标球 (858, 408)，白球在球心连线延长线上正碰
    const n = vNorm({ x: 916 - 858, y: 466 - 408 })
    const cue = { x: 858 - n.x * 2 * BALL_RADIUS, y: 408 - n.y * 2 * BALL_RADIUS }
    const pred = predictShot(cue, [ball(1, 858, 408)], table, n, 0.8)
    expect(pred.targetPocket).not.toBeNull()
    // 轨迹终点靠近袋心
    const last = pred.targetPath[pred.targetPath.length - 1]
    const distToPocket = Math.hypot(last.x - 916, last.y - 466)
    expect(distToPocket).toBeLessThan(40)
  })
})

describe('tracePath 多段反弹', () => {
  it('三段后截断', () => {
    const r = tracePath({ x: 100, y: 100 }, { x: 1, y: 0 }, 2400, table, 3)
    expect(r.points.length).toBe(4) // 起点 + 3 段
    expect(r.pocket).toBeNull()
  })
})
