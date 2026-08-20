import { describe, expect, it } from 'vitest'
import { createTable } from '../table'
import { BALL_RADIUS, K_SIDE, MAX_SHOT_SPEED } from '../physics/constants'
import { predictShot } from './trajectory'
import type { Ball } from '../types'

const table = createTable()
function ball(id: number, x: number, y: number): Ball {
  return { id, pos: { x, y }, vel: { x: 0, y: 0 }, radius: BALL_RADIUS, inPlay: true }
}

describe('aimPath 长距离弯曲', () => {
  it('长距离满右塞：aimPath 应显示横向弯曲（非直线）', () => {
    const cue = { x: 150, y: 225 }
    const target = ball(1, 760, 240) // 距离 ~610px 长距离
    const dir = { x: 1, y: 0.02 }
    const power = 0.8
    const tip = { x: 0.7, y: 0 }
    const spin = { z: K_SIDE * tip.x * power * MAX_SHOT_SPEED, f: 0 }
    const center = predictShot(cue, [target], table, dir, power, 3, undefined)
    const right = predictShot(cue, [target], table, dir, power, 3, spin)

    // aimPath 弯曲度：路径上各点到"起点→终点"直线的最大垂直距离
    const lineD = (p: { x: number; y: number }) => {
      const a = center.aimPath![0]
      const b = center.aimPath![center.aimPath!.length - 1]
      const dx = b.x - a.x
      const dy = b.y - a.y
      const len = Math.hypot(dx, dy)
      return Math.abs(((p.x - a.x) * dy - (p.y - a.y) * dx) / len)
    }
    const bowCenter = Math.max(...(center.aimPath?.map(lineD) ?? [0]))
    const bowRight = Math.max(...(right.aimPath?.map(lineD) ?? [0]))
    console.log('中心杆 aimPath 弓曲', bowCenter.toFixed(2), 'px；右塞 aimPath 弓曲', bowRight.toFixed(2), 'px')
    console.log('右塞 aimPath 点数', right.aimPath?.length, ' 起点', right.aimPath?.[0], ' 终点', right.aimPath?.[right.aimPath!.length - 1])
    // 右塞的接近段弯曲应明显大于中心杆（中心杆理论上应接近 0）
    expect(bowRight).toBeGreaterThan(bowCenter + 3)
    expect(bowRight).toBeGreaterThan(3)
  })
})
