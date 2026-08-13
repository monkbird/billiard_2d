import { describe, expect, it } from 'vitest'
import { chooseAIShot, findPotCandidates, requiredPower } from './aiPlayer'
import { createTable } from '../table'
import { BALL_RADIUS } from '../physics/constants'
import type { Ball } from '../types'

const table = createTable()

function ball(id: number, x: number, y: number): Ball {
  return { id, pos: { x, y }, vel: { x: 0, y: 0 }, radius: BALL_RADIUS, inPlay: true }
}

// 三点共线直球：白球(150,450) → 己方球(360,450) → 右中袋(466,450)
const straightLineBalls = [ball(0, 150, 450), ball(1, 360, 450)]

describe('findPotCandidates 直球', () => {
  it('无遮挡时找到候选且方向正确', () => {
    const cands = findPotCandidates({ x: 150, y: 450 }, straightLineBalls, table, 'solid')
    expect(cands.length).toBeGreaterThan(0)
    const best = cands[0]
    expect(best.aimDir.x).toBeCloseTo(1, 3)
    expect(best.aimDir.y).toBeCloseTo(0, 3)
    expect(best.potAngle).toBeCloseTo(0, 6)
  })

  it('路径被挡时无候选', () => {
    const balls = [...straightLineBalls, ball(9, 430, 450)] // 挡球
    const cands = findPotCandidates({ x: 150, y: 450 }, balls, table, 'solid')
    expect(cands).toHaveLength(0)
  })
})

describe('findPotCandidates 8 号球（己方清完后）', () => {
  it('仅剩白球与 8 号时以 eight 组找到进袋候选（8 号对准右中袋）', () => {
    // 己方 7 球全清零后 App 层传 'eight'：目标过滤必须找到 8 号，
    // 否则 AI 永远打安全球、对局永不结束
    const balls = [ball(0, 150, 450), ball(8, 360, 450)]
    const cands = findPotCandidates({ x: 150, y: 450 }, balls, table, 'eight')
    expect(cands.length).toBeGreaterThan(0)
    const best = cands[0]
    expect(best.ballId).toBe(8)
    expect(best.aimDir.x).toBeCloseTo(1, 3)
    expect(best.aimDir.y).toBeCloseTo(0, 3)
  })
})

describe('findPotCandidates 库壁反弹（hard）', () => {
  it('allowBank 时直球被挡仍能通过反弹找到候选', () => {
    // 白球移到目标球左下方 (200,600)：顶库壁镜像袋口的反弹线 cutAngle≈45° < 65°，
    // 直球线仍被挡球 (430,450) 挡住——只有反弹候选存在
    const balls = [ball(0, 200, 600), ball(1, 360, 450), ball(9, 430, 450)]
    const cands = findPotCandidates({ x: 200, y: 600 }, balls, table, 'solid', true)
    expect(cands.length).toBeGreaterThan(0)
    expect(cands.some((c) => c.viaRail)).toBe(true)
  })
})

describe('chooseAIShot', () => {
  it('直球线路选择正确且误差在难度范围内（随机注入 0.5）', () => {
    const shot = chooseAIShot({ x: 150, y: 450 }, straightLineBalls, table, 'solid', 'easy', () => 0.5)
    // random=0.5 → 角度误差 (0.5*2-1)*2° = 0°，力度误差 0
    expect(shot.dir.x).toBeCloseTo(1, 3)
    expect(shot.dir.y).toBeCloseTo(0, 3)
    expect(shot.power).toBeGreaterThan(0.08)
    expect(shot.power).toBeLessThan(0.5)
  })

  it('无候选时打安全球（低力度）', () => {
    const balls = [...straightLineBalls, ball(9, 430, 450)]
    const shot = chooseAIShot({ x: 150, y: 450 }, balls, table, 'solid', 'medium', () => 0.5)
    expect(shot.power).toBeLessThanOrEqual(0.2)
  })
})

describe('requiredPower', () => {
  it('随距离增大、随切角增大', () => {
    const p1 = requiredPower(100, 0)
    const p2 = requiredPower(300, 0)
    const p3 = requiredPower(200, Math.PI / 4)
    expect(p2).toBeGreaterThan(p1)
    expect(p3).toBeGreaterThan(p1)
    expect(requiredPower(0, 0)).toBeGreaterThanOrEqual(0.1)
  })
})
