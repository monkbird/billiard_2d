import { describe, expect, it } from 'vitest'
import { createTable, rackBalls } from './table'
import { ballGroup } from './types'
import { BALL_RADIUS, TABLE_W, TABLE_H } from './physics/constants'
import { vDist } from './physics/vec'

describe('createTable', () => {
  const table = createTable()

  it('尺寸与袋口', () => {
    expect(table.bounds).toEqual({ x: 0, y: 0, w: TABLE_W, h: TABLE_H })
    expect(table.pockets).toHaveLength(6)
    // 上下中袋在长边中点
    expect(table.pockets.some((p) => Math.abs(p.pos.y + 16) < 1 && Math.abs(p.pos.x - TABLE_W / 2) < 1)).toBe(true)
    expect(table.pockets.some((p) => Math.abs(p.pos.y - (TABLE_H + 16)) < 1 && Math.abs(p.pos.x - TABLE_W / 2) < 1)).toBe(true)
  })

  it('库壁共 6 段且全部落在边界上', () => {
    expect(table.rails).toHaveLength(6)
    for (const rail of table.rails) {
      const onBoundary = rail.a.x === 0 || rail.a.x === TABLE_W || rail.a.y === 0 || rail.a.y === TABLE_H
      expect(onBoundary).toBe(true)
    }
  })

  it('开球点与开球线', () => {
    // 球桌横向：球堆在右侧（footSpot），开球端在左侧（headSpot/headString）
    expect(table.footSpot).toEqual({ x: (3 * TABLE_W) / 4, y: TABLE_H / 2 })
    expect(table.headSpot).toEqual({ x: TABLE_W / 4, y: TABLE_H / 2 })
    expect(table.headString).toBe(TABLE_W / 4)
  })
})

describe('rackBalls', () => {
  const table = createTable()
  const balls = rackBalls(table)

  it('共 16 球且全部在台面上', () => {
    expect(balls).toHaveLength(16)
    expect(balls.every((b) => b.inPlay)).toBe(true)
  })

  it('1 号球在摆位顶点，8 号在第三排中间', () => {
    const one = balls.find((b) => b.id === 1)!
    expect(one.pos.x).toBeCloseTo(table.footSpot.x, 6)
    expect(one.pos.y).toBeCloseTo(table.footSpot.y, 6)
    const eight = balls.find((b) => b.id === 8)!
    const dy = (BALL_RADIUS * 2 + 0.2) * Math.sin(Math.PI / 3)
    // 球堆向左延伸：8 号在第三排、y 居中
    expect(eight.pos.x).toBeCloseTo(table.footSpot.x - 2 * dy, 6)
    expect(eight.pos.y).toBeCloseTo(table.footSpot.y, 6)
  })

  it('球两两不重叠且不越界', () => {
    for (let i = 0; i < balls.length; i++) {
      for (let j = i + 1; j < balls.length; j++) {
        expect(vDist(balls[i].pos, balls[j].pos)).toBeGreaterThanOrEqual(2 * BALL_RADIUS - 0.01)
      }
      const b = balls[i]
      expect(b.pos.x).toBeGreaterThanOrEqual(BALL_RADIUS - 0.01)
      expect(b.pos.x).toBeLessThanOrEqual(TABLE_W - BALL_RADIUS + 0.01)
      expect(b.pos.y).toBeGreaterThanOrEqual(BALL_RADIUS - 0.01)
      expect(b.pos.y).toBeLessThanOrEqual(TABLE_H - BALL_RADIUS + 0.01)
    }
  })

  it('白球在开球点', () => {
    const cue = balls.find((b) => b.id === 0)!
    expect(cue.pos).toEqual(table.headSpot)
  })

  it('摆球两底角一全色一花色（标准摆球）', () => {
    // 最后一行两端（底角）：4 号行右端 10 与最后一行右端 7；
    // 沿 y 最小/最大的两个角球（球堆向右延伸、行内沿 y 展开）
    const sorted = balls.filter((b) => b.id !== 0)
    const topCorner = [...sorted].sort((a, b) => a.pos.y - b.pos.y)[0]
    const bottomCorner = [...sorted].sort((a, b) => b.pos.y - a.pos.y)[0]
    expect(ballGroup(topCorner.id)).not.toBe(ballGroup(bottomCorner.id))
    // 具体：角球为 6（全色）与 15（花色）同侧、11（花色）与 7（全色）同侧
    expect(ballGroup(11)).toBe('stripe')
    expect(ballGroup(7)).toBe('solid')
    expect(ballGroup(6)).toBe('solid')
    expect(ballGroup(15)).toBe('stripe')
  })
})

describe('ballGroup', () => {
  it('分类正确', () => {
    expect(ballGroup(0)).toBe('cue')
    expect(ballGroup(8)).toBe('eight')
    expect(ballGroup(3)).toBe('solid')
    expect(ballGroup(12)).toBe('stripe')
  })
})
