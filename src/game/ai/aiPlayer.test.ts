import { describe, expect, it } from 'vitest'
import { chooseAIShot, findPotCandidates, requiredPower } from './aiPlayer'
import { createTable } from '../table'
import { BALL_RADIUS } from '../physics/constants'
import type { Ball } from '../types'

const table = createTable()

function ball(id: number, x: number, y: number): Ball {
  return { id, pos: { x, y }, vel: { x: 0, y: 0 }, radius: BALL_RADIUS, inPlay: true }
}

// 三点共线直球：白球(600,225) → 己方球(750,225) → 右中袋(916,225)
const straightLineBalls = [ball(0, 600, 225), ball(1, 750, 225)]

describe('findPotCandidates 直球', () => {
  it('无遮挡时找到候选且方向正确', () => {
    const cands = findPotCandidates({ x: 600, y: 225 }, straightLineBalls, table, 'solid')
    expect(cands.length).toBeGreaterThan(0)
    const best = cands[0]
    expect(best.aimDir.x).toBeCloseTo(1, 3)
    expect(best.aimDir.y).toBeCloseTo(0, 3)
    expect(best.potAngle).toBeCloseTo(0, 6)
  })

  it('路径被挡时无候选', () => {
    const balls = [...straightLineBalls, ball(9, 830, 225)] // 挡球
    const cands = findPotCandidates({ x: 600, y: 225 }, balls, table, 'solid')
    expect(cands).toHaveLength(0)
  })
})

describe('findPotCandidates 库壁反弹（hard）', () => {
  it('allowBank 时直球被挡仍能通过反弹找到候选', () => {
    const balls = [...straightLineBalls, ball(9, 830, 225)]
    const cands = findPotCandidates({ x: 600, y: 225 }, balls, table, 'solid', true)
    expect(cands.length).toBeGreaterThan(0)
  })
})

describe('chooseAIShot', () => {
  it('直球线路选择正确且误差在难度范围内（随机注入 0.5）', () => {
    const shot = chooseAIShot({ x: 600, y: 225 }, straightLineBalls, table, 'solid', 'easy', () => 0.5)
    // random=0.5 → 角度误差 (0.5*2-1)*2° = 0°，力度误差 0
    expect(shot.dir.x).toBeCloseTo(1, 3)
    expect(shot.dir.y).toBeCloseTo(0, 3)
    expect(shot.power).toBeGreaterThan(0.08)
    expect(shot.power).toBeLessThan(0.5)
  })

  it('无候选时打安全球（低力度）', () => {
    const balls = [...straightLineBalls, ball(9, 830, 225)]
    const shot = chooseAIShot({ x: 600, y: 225 }, balls, table, 'solid', 'medium', () => 0.5)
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
