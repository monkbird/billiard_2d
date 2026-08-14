import { describe, expect, it } from 'vitest'
import { firstCollisionBall, predictShot, tracePath } from './trajectory'
import { createSimulation, isSettled, shoot, stepSimulation } from '../physics/engine'
import { createTable } from '../table'
import { BALL_RADIUS, CORNER_POCKET_R, K_ROLL, K_SIDE, K_TIP_LOSS, MAX_SHOT_SPEED, RESTITUTION_RAIL, SIDE_POCKET_R, TABLE_H, TABLE_W } from '../physics/constants'
import type { Ball } from '../types'
import { vDot, vNorm, vSub } from '../physics/vec'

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
    // 垂直距离 40 > 2R=32：射线擦过但不命中
    expect(firstCollisionBall({ x: 100, y: 100 }, { x: 1, y: 0 }, [ball(1, 200, 140)], BALL_RADIUS)).toBeNull()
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
    // 第二段反弹后沿 -x，但摩擦逐段衰减（碰库 v≈1271 → 反射后余 1042，行程 ~736px），
    // 在到达左库壁前停下——旧解析模型速度不随段衰减，误判为碰左库壁（x=13）
    expect(pred.targetPath[2].x).toBeLessThan(pred.targetPath[1].x)
    expect(pred.targetPath[2].x).toBeGreaterThan(BALL_RADIUS)
    // 停点与引擎实际一致（同模型数值积分，容差 20px）——引擎先完成白球-目标球接触，
    // 随即移除白球，排除其停在球路上造成的二次接触干扰
    const sim = createSimulation([ball(0, 100, 100), ball(1, 200, 100)], table)
    shoot(sim, { x: 1, y: 0 }, 1)
    let contacted = false
    for (let i = 0; i < 3000 && !isSettled(sim) && !contacted; i++) {
      const before = sim.events.length
      stepSimulation(sim, 1 / 60)
      for (let e = before; e < sim.events.length; e++) {
        if (sim.events[e].type === 'contact') contacted = true
      }
    }
    expect(contacted).toBe(true)
    sim.balls[0].inPlay = false
    for (let i = 0; i < 3000 && !isSettled(sim); i++) stepSimulation(sim, 1 / 60)
    expect(Math.abs(pred.targetPath[2].x - sim.balls[1].pos.x)).toBeLessThan(20)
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
    // 白球正对顶中袋开口（中袋在上下长边中点 x=450），offset rails 无交点
    const pred = predictShot({ x: 450, y: 200 }, [], table, { x: 0, y: -1 }, 1)
    expect(Number.isFinite(pred.aimEnd.x)).toBe(true)
    expect(Number.isFinite(pred.aimEnd.y)).toBe(true)
    // 袋口捕获圆（引擎捕获半径 SIDE_POCKET_R + BALL_RADIUS）交点：y ≈ -16 + 43 = 27，容差 3
    expect(Math.abs(pred.aimEnd.y - (SIDE_POCKET_R + BALL_RADIUS - 16))).toBeLessThan(3)
  })

  it('切角 45°：目标球沿真实接触法线走出，白球偏转方向垂直于接触法线', () => {
    // 真实 45° 切角：目标球心相对瞄准线的垂直偏移 = 2R·sin45° ≈ 19.8
    const off = 2 * BALL_RADIUS * Math.sin(Math.PI / 4)
    const pred = predictShot({ x: 100, y: 100 }, [ball(1, 200, 100 + off)], table, { x: 1, y: 0 }, 1)
    expect(pred.hitBallId).toBe(1)
    // 接触法线 n = (cos45°, sin45°)：目标球轨迹第一段沿 n 方向
    const targetSeg = vNorm({ x: pred.targetPath[1].x - pred.targetPath[0].x, y: pred.targetPath[1].y - pred.targetPath[0].y })
    expect(vDot(targetSeg, vNorm({ x: 1, y: 1 }))).toBeCloseTo(1, 1)
    // 白球保留切向分量：偏转方向与接触法线近乎垂直（e=0.95 的 stun 近似）
    expect(pred.cuePath.length).toBeGreaterThan(1)
    const deflectDir = vNorm({ x: pred.cuePath[1].x - pred.cuePath[0].x, y: pred.cuePath[1].y - pred.cuePath[0].y })
    expect(Math.abs(vDot(deflectDir, vNorm({ x: 1, y: 1 })))).toBeLessThan(0.1)
  })

  it('力度影响轨迹长度', () => {
    const weak = predictShot({ x: 100, y: 100 }, [ball(1, 200, 100)], table, { x: 1, y: 0 }, 0.15)
    const strong = predictShot({ x: 100, y: 100 }, [ball(1, 200, 100)], table, { x: 1, y: 0 }, 1)
    expect(weak.targetPath.length).toBeLessThanOrEqual(strong.targetPath.length)
    expect(weak.targetPath[1].x).toBeLessThan(strong.targetPath[1].x)
  })

  it('切角击球：预测目标球方向与物理引擎一致', () => {
    // 真实 45° 切角，用引擎实测碰撞后目标球速度方向，与预测轨迹第一段比对
    const off = 2 * BALL_RADIUS * Math.sin(Math.PI / 4)
    const sim = createSimulation([ball(0, 100, 100), ball(1, 200, 100 + off)], table)
    shoot(sim, { x: 1, y: 0 }, 1)
    for (let i = 0; i < 600 && sim.firstContactId === null; i++) stepSimulation(sim, 1 / 240)
    expect(sim.firstContactId).toBe(1)
    const pred = predictShot({ x: 100, y: 100 }, [ball(1, 200, 100 + off)], table, { x: 1, y: 0 }, 1)
    const physDir = vNorm(sim.balls[1].vel)
    const predDir = vNorm({ x: pred.targetPath[1].x - pred.targetPath[0].x, y: pred.targetPath[1].y - pred.targetPath[0].y })
    expect(vDot(physDir, predDir)).toBeCloseTo(1, 1)
  })
})

describe('predictShot 进袋预测', () => {
  it('目标球对准角袋时标记袋口', () => {
    // 右下角袋心 (916, 466)，目标球 (858, 408)，白球在球心连线延长线上正碰
    const n = vNorm({ x: 916 - 858, y: 466 - 408 })
    const cue = { x: 858 - n.x * 2 * BALL_RADIUS, y: 408 - n.y * 2 * BALL_RADIUS }
    const pred = predictShot(cue, [ball(1, 858, 408)], table, n, 0.8)
    expect(pred.targetPocket).not.toBeNull()
    // 轨迹终点即碰库点：球心距袋心 41 < 引擎捕获半径 43，预测标记进袋而不继续反射
    const last = pred.targetPath[pred.targetPath.length - 1]
    const distToPocket = Math.hypot(last.x - 916, last.y - 466)
    expect(distToPocket).toBeLessThan(CORNER_POCKET_R + BALL_RADIUS + 1)
    // 引擎实际也捕获该球（库壁碰撞子步后袋口捕获）
    const sim = createSimulation([{ id: 0, pos: { ...cue }, vel: { x: 0, y: 0 }, radius: BALL_RADIUS, inPlay: true }, ball(1, 858, 408)], table)
    shoot(sim, n, 0.8)
    let pocketed = false
    for (let i = 0; i < 600 && !isSettled(sim); i++) {
      const before = sim.events.length
      stepSimulation(sim, 1 / 60)
      for (let e = before; e < sim.events.length; e++) {
        if (sim.events[e].type === 'pocket' && sim.events[e].ballId === 1) pocketed = true
      }
    }
    expect(pocketed).toBe(true)
  })
})

describe('tracePath 多段反弹', () => {
  it('三段后截断', () => {
    // 数值积分按引擎同模型逐段衰减：直线 2400 碰右库壁后（v≈1298）反射仅余 1064，
    // 未达左库壁即停（3 点）；用斜入射保证第 4 次碰库触发 maxSegments=3 截断。
    // （旧解析模型速度不随段衰减，直线球能碰 3 次库——点数含义不同）
    const r = tracePath({ x: 300, y: 300 }, { x: 0.55, y: -0.83 }, 2200, table, 3)
    expect(r.points.length).toBe(5) // 起点 + 3 段 + 第 4 次碰库的截断点
    expect(r.pocket).toBeNull()
  })

  it('斜入射反射方向与引擎一致（恢复系数只衰减法向分量，反射角≠入射角）', () => {
    // 入射方向 (0.55,-0.83) 碰顶库壁：切向 0.55 保留、法向 0.83×0.82 反转
    // → 反射角 atan(0.83×0.82/0.55) ≈ 51.1°，而非镜面反射的 56.5°
    const dir = { x: 0.55, y: -0.83 }
    const r = tracePath({ x: 300, y: 300 }, dir, 2200, table, 2)
    const seg = vNorm({ x: r.points[2].x - r.points[1].x, y: r.points[2].y - r.points[1].y })
    const expectAngle = Math.atan((0.83 * RESTITUTION_RAIL) / 0.55)
    expect(Math.atan2(seg.y, seg.x)).toBeCloseTo(expectAngle, 2)
  })

  it('多段反弹：预测碰库点与引擎实际一致（子步离散容差 12px）', () => {
    // 斜入射 2200 速度连续碰顶/底/右库壁：旧镜面模型第二段偏差 65px、第三段 117px
    const dir = { x: 0.55, y: -0.83 }
    const speed = 2200
    const sim = createSimulation([{ id: 0, pos: { x: 300, y: 300 }, vel: { x: 0, y: 0 }, radius: BALL_RADIUS, inPlay: true }], table)
    shoot(sim, dir, speed / 2400)
    const railX: number[] = []
    for (let i = 0; i < 3000 && !isSettled(sim); i++) {
      const before = sim.events.length
      stepSimulation(sim, 1 / 60)
      for (let e = before; e < sim.events.length; e++) {
        if (sim.events[e].type === 'rail') railX.push(sim.balls[0].pos.x)
      }
    }
    expect(railX.length).toBeGreaterThanOrEqual(3)
    const pred = tracePath({ x: 300, y: 300 }, dir, speed, table, 6)
    expect(Math.abs(pred.points[1].x - railX[0])).toBeLessThan(12)
    expect(Math.abs(pred.points[2].x - railX[1])).toBeLessThan(12)
    expect(Math.abs(pred.points[3].x - railX[2])).toBeLessThan(12)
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
    const pred = predictShot({ x: 874, y: 400 }, [ball(1, 874, 180)], table, { x: 0, y: -1 }, 0.7)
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

describe('tracePath 自旋', () => {
  it('拉杆轨迹：碰库后与引擎实际一致（容差 20px）', () => {
    const dir = { x: 0.8, y: -0.6 }
    const speed = 1800
    const tip = { x: 0, y: -0.7 }
    const sim = createSimulation([{ id: 0, pos: { x: 200, y: 400 }, vel: { x: 0, y: 0 }, radius: BALL_RADIUS, inPlay: true }], table)
    shoot(sim, dir, speed / 2400, tip)
    const actual: { x: number; y: number }[] = []
    for (let i = 0; i < 3000 && !isSettled(sim); i++) {
      const before = sim.events.length
      stepSimulation(sim, 1 / 60)
      for (let e = before; e < sim.events.length; e++) {
        if (sim.events[e].type === 'rail') actual.push({ ...sim.balls[0].pos })
      }
    }
    const pred = tracePath({ x: 200, y: 400 }, dir, speed, table, 4, { z: 0, f: -0.7 * speed * 1 })
    expect(actual.length).toBeGreaterThanOrEqual(1)
    // 第一次碰库点与预测第一段终点一致
    expect(Math.hypot(pred.points[1].x - actual[0].x, pred.points[1].y - actual[0].y)).toBeLessThan(20)
  })

  it('拉杆回头：过零接管后回拉，停点与引擎实际一致（容差 20px）', () => {
    // 速度恰落滑动段离散零点（v=SLIDE_DECEL·h=25）且余强后旋 f=−500：解析模型在此停球
    // （滚 9px 即止），数值积分须过零接管（nv=−1e-3）由摩擦反向拖回——与引擎 5d75bd8 一致
    const start = { x: 150, y: 225 }
    const sim = createSimulation([{ id: 0, pos: { ...start }, vel: { x: 25, y: 0 }, radius: BALL_RADIUS, inPlay: true, spin: { z: 0, f: -500 } }], table)
    for (let i = 0; i < 3000 && !isSettled(sim); i++) stepSimulation(sim, 1 / 60)
    const pred = tracePath(start, { x: 1, y: 0 }, 25, table, 3, { z: 0, f: -500 })
    // 回拉发生：停点明显在起点左侧（无自旋时只滚 9px）
    expect(pred.points[1].x).toBeLessThan(100)
    // 回拉终点与引擎实际一致
    expect(Math.abs(pred.points[pred.points.length - 1].x - sim.balls[0].pos.x)).toBeLessThan(20)
  })

  it('侧旋碰库：z≠0 的库壁 pull 弯曲方向与引擎一致（容差 3°）', () => {
    // 引擎映射：z = K_SIDE·tip.x·v0，出杆速度含 tip 损失；tracePath 取相同初值
    const dir = { x: 0.8, y: -0.6 }
    const speed = 1800
    const tipX = 0.6
    const z0 = K_SIDE * tipX * speed
    const vInit = speed * (1 - K_TIP_LOSS * tipX * tipX)
    // 引擎：单球带侧旋出杆，单子步推进，在第一次碰库事件时读取速度方向（含 RAIL_SPIN_K·z pull）
    const sim = createSimulation([{ id: 0, pos: { x: 200, y: 100 }, vel: { x: 0, y: 0 }, radius: BALL_RADIUS, inPlay: true }], table)
    shoot(sim, dir, speed / MAX_SHOT_SPEED, { x: tipX, y: 0 })
    let railDir: { x: number; y: number } | null = null
    for (let i = 0; i < 3000 && railDir === null && !isSettled(sim); i++) {
      const before = sim.events.length
      stepSimulation(sim, 1 / 240)
      for (let e = before; e < sim.events.length; e++) {
        if (sim.events[e].type === 'rail') railDir = vNorm(sim.balls[0].vel)
      }
    }
    expect(railDir).not.toBeNull()
    // 预测：同初始条件的 tracePath，第二段方向 = 碰库 pull 后的方向
    const pred = tracePath({ x: 200, y: 100 }, dir, vInit, table, 4, { z: z0, f: 0 })
    expect(pred.points.length).toBeGreaterThanOrEqual(3)
    const seg2 = vNorm(vSub(pred.points[2], pred.points[1]))
    const dot = vDot(seg2, railDir!)
    expect((Math.acos(Math.max(-1, Math.min(1, dot))) * 180) / Math.PI).toBeLessThan(3)
  })
})

describe('predictShot 接近段自旋积分（I-1）', () => {
  // 复现 I-1 实测：0.5 力满低杆、接近 200px 时引擎真实残余 f 已翻转为正（前滚，实测 ≈+315），
  // 旧预测把击球瞬间初始 spin（f=−840）直接当触球时刻残余 spin 传给 tracePath，白球走位
  // 显示拉杆回头——与真实效果方向性背离。修复后 predictShot 内部把初始 spin 积分到触球时刻，
  // 白球走位应与引擎一致（前滚而非拉杆回头）。cueSpin 语义 = 击球瞬间初始 spin。
  it('切角 45°：预测白球走位前滚，与引擎接触后速度方向一致且不拉杆回头', () => {
    const off = 2 * BALL_RADIUS * Math.sin(Math.PI / 4)
    const cuePos = { x: 100, y: 225 }
    const target = ball(1, 326, 225 + off) // aimDist ≈ 207.6 ≈ 200px 接近
    const dir = { x: 1, y: 0 }
    const power = 0.5
    const tip = { x: 0, y: -0.7 }
    const v0 = power * MAX_SHOT_SPEED

    // 引擎实测：触球时刻残余自旋已翻转为前滚（f>0），接触后白球速度沿偏转方向
    const sim = createSimulation([ball(0, cuePos.x, cuePos.y), { ...target }], table)
    shoot(sim, dir, power, tip)
    for (let i = 0; i < 600 && sim.firstContactId === null; i++) stepSimulation(sim, 1 / 240)
    expect(sim.firstContactId).toBe(1)
    expect(sim.balls[0].spin!.f).toBeGreaterThan(0) // 残余自旋前滚，非拉杆
    const engineDir = vNorm(sim.balls[0].vel)

    // 预测：cueSpin = 击球瞬间初始 spin（GameCanvas 以 tipToSpin 传入）
    const pred = predictShot(cuePos, [target], table, dir, power, 3, { z: K_SIDE * tip.x * v0, f: K_ROLL * tip.y * v0 })
    expect(pred.cuePath.length).toBeGreaterThan(1)
    const predDir = vNorm(vSub(pred.cuePath[1], pred.cuePath[0]))
    // 白球走位方向与引擎接触后速度方向一致（容差 5°）
    const dot = vDot(predDir, engineDir)
    expect((Math.acos(Math.max(-1, Math.min(1, dot))) * 180) / Math.PI).toBeLessThan(5)
    // 前滚：白球沿偏转方向净前进、不发生反转——旧模型（初始 spin 当残余）在此反转回拉
    const lastDir = vNorm(vSub(pred.cuePath[pred.cuePath.length - 1], pred.cuePath[pred.cuePath.length - 2]))
    expect(vDot(lastDir, predDir)).toBeGreaterThan(0.9)
    expect(vDot(predDir, dir)).toBeGreaterThan(0)
  })

  it('正碰：残余前滚自旋计入走位阈值，白球显示跟出而非拉杆回头', () => {
    // 正碰 0.5 力满低杆 200px：触球后线速度仅 ≈11（< 原 18 阈值），但残余 f≈+315 前滚——
    // 引擎 isSettled 以 |f|<12 判定，白球被自旋继续推前（接触后 vel.x>0）。预测阈值须计入
    // 残余 |f|，否则 cuePath 为空（显示停在目标球处）；旧模型线速度恰过阈值则立即反转
    // （第一段方向 = −d，拉杆回头）——两种旧行为都与引擎跟出方向性背离
    const cuePos = { x: 100, y: 225 }
    const target = ball(1, 326, 225) // 正碰，aimDist = 200
    const dir = { x: 1, y: 0 }
    const power = 0.5
    const tip = { x: 0, y: -0.7 }

    const sim = createSimulation([ball(0, cuePos.x, cuePos.y), { ...target }], table)
    shoot(sim, dir, power, tip)
    for (let i = 0; i < 600 && sim.firstContactId === null; i++) stepSimulation(sim, 1 / 240)
    expect(sim.firstContactId).toBe(1)
    expect(sim.balls[0].vel.x).toBeGreaterThan(0) // 引擎实测：接触后白球向前跟出
    expect(sim.balls[0].spin!.f).toBeGreaterThan(0)

    const pred = predictShot(cuePos, [target], table, dir, power, 3, { z: 0, f: K_ROLL * tip.y * power * MAX_SHOT_SPEED })
    expect(pred.cuePath.length).toBeGreaterThan(1)
    const firstDir = vNorm(vSub(pred.cuePath[1], pred.cuePath[0]))
    expect(vDot(firstDir, dir)).toBeGreaterThan(0.9) // 第一段沿 +x（前滚跟出）
  })
})
