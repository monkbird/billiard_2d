import { describe, expect, it } from 'vitest'
import { createTable } from '../table'
import { createSimulation, isSettled, shoot, stepSimulation } from '../physics/engine'
import { BALL_RADIUS, K_SIDE, K_ROLL, MAX_SHOT_SPEED } from '../physics/constants'
import { predictShot } from './trajectory'
import { vDist } from '../physics/vec'
import type { Ball } from '../types'

const table = createTable()

function ball(id: number, x: number, y: number): Ball {
  return { id, pos: { x, y }, vel: { x: 0, y: 0 }, radius: BALL_RADIUS, inPlay: true }
}

// 引擎实际：返回 firstContactId 与接触时白球球心位置
function engineContact(cuePos: { x: number; y: number }, dir: { x: number; y: number }, power: number, tip: { x: number; y: number } | undefined, targets: Ball[]) {
  const sim = createSimulation([ball(0, cuePos.x, cuePos.y), ...targets.map((b) => ({ ...b }))], table)
  shoot(sim, dir, power, tip)
  let id: number | null = null
  let pos: { x: number; y: number } = { ...cuePos }
  for (let i = 0; i < 600 && id === null && !isSettled(sim); i++) {
    const before = sim.events.length
    stepSimulation(sim, 1 / 240)
    for (let e = before; e < sim.events.length; e++) {
      if (sim.events[e].type === 'contact') {
        id = sim.events[e].otherBallId ?? sim.events[e].ballId
        pos = { ...sim.balls[0].pos }
      }
    }
  }
  return { id, pos }
}

describe('侧塞预瞄准确度（预测 vs 引擎实际）', () => {
  // 多目标球 + 不同塞，验证 predictShot 命中的球 id 与撞点贴合引擎实际
  const scenarios: { name: string; cue: { x: number; y: number }; dir: { x: number; y: number }; power: number; tip: { x: number; y: number } }[] = [
    // 右塞大力、斜向切球
    { name: '右塞大力', cue: { x: 300, y: 225 }, dir: { x: 0.9, y: 0.2 }, power: 0.85, tip: { x: 0.6, y: 0 } },
    // 左塞中等
    { name: '左塞中等', cue: { x: 280, y: 260 }, dir: { x: 0.95, y: -0.2 }, power: 0.6, tip: { x: -0.6, y: 0 } },
    // 右塞+低杆
    { name: '右塞低杆', cue: { x: 320, y: 180 }, dir: { x: 0.8, y: 0.4 }, power: 0.7, tip: { x: 0.5, y: -0.5 } },
    // 中心杆（对照）
    { name: '中心杆', cue: { x: 300, y: 225 }, dir: { x: 0.9, y: 0.2 }, power: 0.85, tip: undefined as never }
  ]
  const targets = [ball(1, 560, 220), ball(2, 600, 300), ball(3, 640, 180)]

  for (const sc of scenarios) {
    it(sc.name + '：预测撞球与撞点贴合引擎实际', () => {
      const spin = sc.tip === undefined ? undefined : { z: K_SIDE * sc.tip.x * sc.power * MAX_SHOT_SPEED, f: K_ROLL * sc.tip.y * sc.power * MAX_SHOT_SPEED }
      const pred = predictShot(sc.cue, targets, table, sc.dir, sc.power, 3, spin)
      const eng = engineContact(sc.cue, sc.dir, sc.power, sc.tip === undefined ? undefined : sc.tip, targets)
      expect(eng.id).not.toBeNull()
      // 预测命中的球 == 引擎实际首碰球
      expect(pred.hitBallId).toBe(eng.id)
      // 撞点（aimEnd）与引擎接触时白球球心偏差
      const d = vDist(pred.aimEnd, eng.pos)
      console.log(sc.name, ' 命中球', pred.hitBallId, 'vs', eng.id, ' 撞点偏差', d.toFixed(1), 'px')
      expect(d).toBeLessThan(20)
    })
  }
})
