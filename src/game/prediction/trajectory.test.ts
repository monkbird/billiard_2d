import { describe, expect, it } from 'vitest'
import { firstCollisionBall, predictShot, tracePath } from './trajectory'
import { createTable } from '../table'
import { BALL_RADIUS, SIDE_POCKET_R, TABLE_H, TABLE_W } from '../physics/constants'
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
    // 白球正对右中袋开口（中袋在左右长边中点 y=450），offset rails 无交点
    const pred = predictShot({ x: 200, y: 450 }, [], table, { x: 1, y: 0 }, 1)
    expect(Number.isFinite(pred.aimEnd.x)).toBe(true)
    expect(Number.isFinite(pred.aimEnd.y)).toBe(true)
    // 袋口捕获圆（radius*0.9）交点：x ≈ 466 - 26*0.9 = 442.6，容差 3
    expect(Math.abs(pred.aimEnd.x - (TABLE_W + 16 - SIDE_POCKET_R * 0.9))).toBeLessThan(3)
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
    // 右下角袋心 (466, 916)，目标球 (408, 858)，白球在球心连线延长线上正碰
    const n = vNorm({ x: 466 - 408, y: 916 - 858 })
    const cue = { x: 408 - n.x * 2 * BALL_RADIUS, y: 858 - n.y * 2 * BALL_RADIUS }
    const pred = predictShot(cue, [ball(1, 408, 858)], table, n, 0.8)
    expect(pred.targetPocket).not.toBeNull()
    // 轨迹终点靠近袋心
    const last = pred.targetPath[pred.targetPath.length - 1]
    const distToPocket = Math.hypot(last.x - 466, last.y - 916)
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

describe('tracePath 角袋开口盲区', () => {
  // 回归：贴库球沿库壁方向直打时，轨迹穿过角袋 L 形开口（无库壁、无袋口截断），
  // 曾画到球桌外近千像素；物理引擎靠位置钳制把球停在库壁处。
  it('贴左库壁球正打向上：轨迹截断在顶库壁处，不穿出桌面', () => {
    const pred = predictShot({ x: 26, y: 400 }, [ball(1, 26, 180)], table, { x: 0, y: -1 }, 0.7)
    const last = pred.targetPath[pred.targetPath.length - 1]
    expect(pred.targetPocket).toBeNull() // 物理上被钳制停墙，不进袋
    expect(last.y).toBeGreaterThanOrEqual(BALL_RADIUS - 0.5)
    expect(last.y).toBeLessThanOrEqual(TABLE_H - BALL_RADIUS + 0.5)
    expect(last.x).toBeGreaterThanOrEqual(BALL_RADIUS - 0.5)
    expect(last.x).toBeLessThanOrEqual(TABLE_W - BALL_RADIUS + 0.5)
    // 与物理一致：球停在顶库壁内缩位置 y=14 附近
    expect(last.y).toBeCloseTo(BALL_RADIUS, 1)
  })

  it('贴右库壁球正打向上：同样截断在顶库壁', () => {
    const pred = predictShot({ x: 424, y: 400 }, [ball(1, 424, 180)], table, { x: 0, y: -1 }, 0.7)
    const last = pred.targetPath[pred.targetPath.length - 1]
    expect(last.y).toBeGreaterThanOrEqual(BALL_RADIUS - 0.5)
    expect(last.y).toBeCloseTo(BALL_RADIUS, 1)
    expect(pred.targetPocket).toBeNull()
  })

  it('斜向穿过角袋盲区的轨迹被矩形边截断', () => {
    // 从 (30, 20) 近垂直向上——几乎沿左库壁、穿过角袋开口
    const r = tracePath({ x: 30, y: 20 }, { x: -0.1, y: -0.99 }, 2400, table, 3)
    const last = r.points[r.points.length - 1]
    expect(last.y).toBeGreaterThanOrEqual(BALL_RADIUS - 0.5)
    expect(last.x).toBeGreaterThanOrEqual(BALL_RADIUS - 0.5)
    expect(last.x).toBeLessThanOrEqual(TABLE_W - BALL_RADIUS + 0.5)
  })
})
