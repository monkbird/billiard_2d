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
  const balls = rackBalls(table, 'eightball')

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
    // 球堆向右延伸（向顶库）：8 号在第三排、y 居中
    expect(eight.pos.x).toBeCloseTo(table.footSpot.x + 2 * dy, 6)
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

describe('rackBalls per-rule', () => {
  const T = createTable()

  it('9球:菱形 1-9,白球首位,9 号居中', () => {
    const balls = rackBalls(T, 'nineball')
    expect(balls).toHaveLength(10)
    expect(balls[0].id).toBe(0)
    const nine = balls.find((b) => b.id === 9)!
    const apex = balls.find((b) => b.id === 1)!
    // 菱形中心 = 第 3 排中点,9 号应在球堆中部
    expect(nine.pos.y).toBeCloseTo(T.footSpot.y, 1)
    expect(nine.pos.x).toBeGreaterThan(apex.pos.x) // 9 号在顶点(1号)顶库侧
  })

  it('10球:三角 1-10,白球首位,10 号中心', () => {
    const balls = rackBalls(T, 'tenball')
    expect(balls).toHaveLength(11)
    expect(balls[0].id).toBe(0)
    const ten = balls.find((b) => b.id === 10)!
    expect(ten.pos.x).toBeGreaterThan(balls.find((b) => b.id === 1)!.pos.x)
  })

  it('斯诺克:22 颗(白+15红+6彩),红三角 15 球,彩球 6 点位互不重叠', () => {
    const balls = rackBalls(T, 'snooker')
    expect(balls).toHaveLength(22)
    const reds = balls.filter((b) => b.id >= 1 && b.id <= 15)
    const colors = balls.filter((b) => b.id >= 16)
    expect(reds).toHaveLength(15)
    expect(colors).toHaveLength(6)
    for (const b of balls) {
      for (const o of balls) {
        if (b === o) continue
        const d = Math.hypot(b.pos.x - o.pos.x, b.pos.y - o.pos.y)
        expect(d).toBeGreaterThanOrEqual(T.ballRadius * 2)
      }
    }
  })

  it('14.1/一袋球:15 球三角 + 白球开球线后', () => {
    for (const rule of ['straight', 'onepocket'] as const) {
      const balls = rackBalls(T, rule)
      expect(balls).toHaveLength(16)
      expect(balls[0].pos.x).toBeLessThanOrEqual(T.headString)
    }
  })

  it('八球:现有摆法不变', () => {
    const balls = rackBalls(T, 'eightball')
    expect(balls).toHaveLength(16)
    expect(balls.find((b) => b.id === 8)!.pos.y).toBeCloseTo(T.footSpot.y, 1)
  })

  // Task 2 评审确认点:八球摆法与重构前 table.ts 输出深等(位置/顺序/球号)。
  // 2026-08-18 修正:球堆方向镜像翻转(原实现向开球端延伸,开球先撞球堆尾部;
  // 现向顶库端延伸,1 号顶点朝开球端,与斯诺克红堆同构)
  it('八球:与原实现摆法逐球一致(位置/顺序/球号,方向修正)', () => {
    const balls = rackBalls(T, 'eightball')
    // 方向修正后:第 i 排 x = footSpot.x + i*dy,行内 y = footSpot.y - (i*spacing)/2 + j*spacing
    const expected: Array<[number, number, number]> = [
      [0, 225, 225],
      [1, 675, 225],
      [2, 697.689866, 211.9],
      [3, 697.689866, 238.1],
      [4, 720.379731, 198.8],
      [8, 720.379731, 225],
      [5, 720.379731, 251.2],
      [6, 743.069597, 185.7],
      [15, 743.069597, 211.9],
      [9, 743.069597, 238.1],
      [10, 743.069597, 264.3],
      [11, 765.759462, 172.6],
      [12, 765.759462, 198.8],
      [13, 765.759462, 225],
      [14, 765.759462, 251.2],
      [7, 765.759462, 277.4]
    ]
    expect(balls.map((b) => b.id)).toEqual(expected.map((e) => e[0]))
    balls.forEach((b, i) => {
      expect(b.pos.x).toBeCloseTo(expected[i][1], 5)
      expect(b.pos.y).toBeCloseTo(expected[i][2], 5)
    })
  })
})
