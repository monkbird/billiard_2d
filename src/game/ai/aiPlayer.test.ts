import { describe, expect, it } from 'vitest'
import { bankRequiredPower, chooseAIShot, chooseBreakShot, findPotCandidates, findSafetyShots, mirrorPoint, nextShotBonus, predictCueStop, requiredPower, simulatePotShot } from './aiPlayer'
import { createSimulation, isSettled, shoot, stepSimulation } from '../physics/engine'
import { createTable, rackBalls } from '../table'
import { BALL_RADIUS } from '../physics/constants'
import { RULES } from '../rules'
import type { GameState } from '../rules/types'
import type { Ball } from '../types'

const table = createTable()

function ball(id: number, x: number, y: number): Ball {
  return { id, pos: { x, y }, vel: { x: 0, y: 0 }, radius: BALL_RADIUS, inPlay: true }
}

function settle(sim: ReturnType<typeof createSimulation>): void {
  for (let i = 0; i < 20000 && !isSettled(sim); i++) stepSimulation(sim, 1 / 60)
}

// 八球状态:AI 为玩家 1、已定花色 solid(等价旧 group='solid' 调用语义)
function eightState(): GameState {
  return { ...RULES.eightball.createGame('ai'), phase: 'play', currentPlayer: 1, groups: ['stripe', 'solid'] }
}

// 三点共线直球：白球(450,150) → 己方球(450,360) → 底中袋(450,466)
const straightLineBalls = [ball(0, 450, 150), ball(1, 450, 360)]

describe('findPotCandidates 直球', () => {
  it('无遮挡时找到候选且方向正确', () => {
    const cands = findPotCandidates({ x: 450, y: 150 }, straightLineBalls, table, [1])
    expect(cands.length).toBeGreaterThan(0)
    const best = cands[0]
    expect(best.aimDir.x).toBeCloseTo(0, 3)
    expect(best.aimDir.y).toBeCloseTo(1, 3)
    expect(best.potAngle).toBeCloseTo(0, 6)
  })

  it('路径被挡时无候选', () => {
    const balls = [...straightLineBalls, ball(9, 450, 430)] // 挡球
    const cands = findPotCandidates({ x: 450, y: 150 }, balls, table, [1])
    expect(cands).toHaveLength(0)
  })
})

describe('findPotCandidates 8 号球（己方清完后）', () => {
  it('仅剩白球与 8 号时以目标 [8] 找到进袋候选（8 号对准底中袋）', () => {
    // 己方 7 球全清零后 legalTargets 返回 [8]：目标过滤必须找到 8 号，
    // 否则 AI 永远打安全球、对局永不结束
    const balls = [ball(0, 450, 150), ball(8, 450, 360)]
    const cands = findPotCandidates({ x: 450, y: 150 }, balls, table, [8])
    expect(cands.length).toBeGreaterThan(0)
    const best = cands[0]
    expect(best.ballId).toBe(8)
    expect(best.aimDir.x).toBeCloseTo(0, 3)
    expect(best.aimDir.y).toBeCloseTo(1, 3)
  })
})

describe('mirrorPoint 镜像点', () => {
  it('垂足在库壁段内：标准镜像', () => {
    const m = mirrorPoint({ x: 600, y: 100 }, { a: { x: 468, y: 0 }, b: { x: 854, y: 0 } })
    expect(m.x).toBeCloseTo(600, 3)
    expect(m.y).toBeCloseTo(-100, 3)
  })

  it('垂足在库壁段外（袋口位于库壁开口处）：返回直线镜像而非钳到端点', () => {
    // 右下角袋 (916,466) 关于底库壁右段 (468,0)-(854,0)：垂足 (916,0) 在段外，
    // 直线镜像 = (916,-466)；旧实现钳到端点 (854,0) 得 (792,-466)——翻袋方向系统性偏移
    const m = mirrorPoint({ x: 916, y: 466 }, { a: { x: 468, y: 0 }, b: { x: 854, y: 0 } })
    expect(m.x).toBeCloseTo(916, 3)
    expect(m.y).toBeCloseTo(-466, 3)
  })
})

describe('findPotCandidates 库壁反弹（hard）', () => {
  it('allowBank 时直球被挡仍能通过反弹找到候选', () => {
    // 白球移到侧位 (300,150)：右库壁镜像袋口的反弹线 cutAngle≈53° < 65°，
    // 底中袋直球线被挡球 (450,430) 挡住——反弹候选必然存在
    const balls = [ball(0, 300, 150), ball(1, 450, 360), ball(9, 450, 430)]
    const cands = findPotCandidates({ x: 300, y: 150 }, balls, table, [1], 1)
    expect(cands.length).toBeGreaterThan(0)
    expect(cands.some((c) => c.viaRail)).toBe(true)
  })

  it('maxBanks=2 时生成两库反弹候选（连续两次镜像）', () => {
    // 1 号 (100,110)：碰左库壁 (0,53) → 反射碰顶库壁 (94,0) → 右下角袋 (916,466)
    // 与碰左 → 碰底 → 底中袋 均为可行两库线路（碰库点均在库壁段内、第三段过袋口）
    const balls = [ball(0, 250, 150), ball(1, 100, 110)]
    const cands = findPotCandidates({ x: 250, y: 150 }, balls, table, [1], 2)
    expect(cands.some((c) => c.bankCount === 2)).toBe(true)
  })

  it('maxBanks=1 不生成两库候选', () => {
    const balls = [ball(0, 250, 150), ball(1, 100, 110)]
    const cands = findPotCandidates({ x: 250, y: 150 }, balls, table, [1], 1)
    expect(cands.every((c) => c.bankCount <= 1)).toBe(true)
  })

})

describe('simulatePotShot 引擎级候选验证', () => {
  it('直球候选验证为可进（模型与引擎一致）', () => {
    const balls = [ball(0, 450, 150), ball(1, 450, 360)]
    const cand = findPotCandidates({ x: 450, y: 150 }, balls, table, [1])[0]
    expect(simulatePotShot(cand, { x: 450, y: 150 }, balls, table)).toBe(true)
  })

  it('几何可行的翻袋候选验证为不可进（ghost 模型与引擎子步离散有固有偏差）', () => {
    // 1 号 (700,300) → 顶库壁反弹 → 右下角袋：镜像/力度修正后几何成立，
    // 但引擎实测偏出袋口（3.6° 碰撞法线偏差 × 800px 长行程被放大）——验证必须能识别
    const balls = [ball(0, 700, 425), ball(1, 700, 300)]
    const cands = findPotCandidates({ x: 700, y: 425 }, balls, table, [1], 1)
    const bank = cands.find((c) => c.viaRail && c.pocket.pos.x === 916)
    expect(bank).toBeDefined()
    expect(simulatePotShot(bank!, { x: 700, y: 425 }, balls, table)).toBe(false)
  })

})

describe('chooseAIShot 八球（等价旧 group 语义回归）', () => {
  it('直球线路选择正确且误差在难度范围内（随机注入 0.5）', () => {
    const shot = chooseAIShot({ x: 450, y: 150 }, straightLineBalls, table, eightState(), 'easy', () => 0.5)
    // random=0.5 → 角度误差 (0.5*2-1)*2° = 0°，力度误差 0
    expect(shot.dir.x).toBeCloseTo(0, 3)
    expect(shot.dir.y).toBeCloseTo(1, 3)
    expect(shot.power).toBeGreaterThan(0.08)
    expect(shot.power).toBeLessThan(0.5)
  })

  it('无候选时打防守球：正碰推己方球送库，力度足以碰库', () => {
    const balls = [...straightLineBalls, ball(9, 450, 430)]
    const shot = chooseAIShot({ x: 450, y: 150 }, balls, table, eightState(), 'medium', () => 0.5)
    expect(shot.dir.y).toBeGreaterThan(0.9) // 大致指向 1 号方向（向下送库）
    expect(shot.power).toBeGreaterThan(0.15)
    expect(shot.power).toBeLessThanOrEqual(0.9)
  })

  it('安全球不犯规：先碰己方球且有进球或碰库（引擎实测）', () => {
    const balls = [ball(0, 450, 150), ball(1, 450, 360), ball(9, 450, 430)]
    const shot = chooseAIShot({ x: 450, y: 150 }, balls, table, eightState(), 'medium', () => 0.5)
    const sim = createSimulation(balls, table)
    shoot(sim, shot.dir, shot.power)
    settle(sim)
    expect(sim.firstContactId).toBe(1)
    // 规则层面不犯规：合法首碰 +（有球进袋 或 有球碰库）。
    // 该球位下 1 号会把 9 号撞进中袋——进袋同样满足"无球碰库"的豁免
    expect(sim.anyRailContact || sim.events.some((e) => e.type === 'pocket')).toBe(true)
  })

  it('直球力度足以进球（引擎实测，含远台白球行程损耗补偿）', () => {
    const balls = [ball(0, 450, 150), ball(1, 450, 360)]
    const shot = chooseAIShot({ x: 450, y: 150 }, balls, table, eightState(), 'hard', () => 0.5)
    const sim = createSimulation(balls, table)
    shoot(sim, shot.dir, shot.power)
    settle(sim)
    expect(sim.balls[1].inPlay).toBe(false) // 1 号进底中袋
    expect(sim.balls[0].inPlay).toBe(true)  // 白球不带摔袋
  })
})

describe('chooseAIShot 按玩法策略', () => {
  it('九球：目标 = 最小在台球（1 号进袋后瞄准 2 号，3 号畅通也不打）', () => {
    const state: GameState = { ...RULES.nineball.createGame('ai'), phase: 'play', pocketed: [1] }
    // 引擎约定 balls[id]=球（球 id 与下标一致）：1 号已进袋（inPlay=false 保留占位）
    const balls = [ball(0, 450, 150), { ...ball(1, 500, 100), inPlay: false }, ball(2, 450, 360), ball(3, 200, 100)]
    const shot = chooseAIShot({ x: 450, y: 150 }, balls, table, state, 'medium', () => 0.5)
    const sim = createSimulation(balls, table)
    shoot(sim, shot.dir, shot.power)
    settle(sim)
    expect(sim.firstContactId).toBe(2)
    expect(sim.events.some((e) => e.type === 'pocket' && e.ballId === 2)).toBe(true) // 2 号进袋
  })

  it('十球：附带叫袋声明 call（最小号 + 最佳袋口）', () => {
    const state: GameState = { ...RULES.tenball.createGame('ai'), phase: 'play' }
    // 2 号非合法目标（顺序制最小号 1 号）且无线路——AI 必须只搜 1 号
    const balls = [ball(0, 450, 150), ball(1, 450, 360), ball(2, 200, 100)]
    const shot = chooseAIShot({ x: 450, y: 150 }, balls, table, state, 'medium', () => 0.5)
    expect(shot.call).toBeTruthy()
    expect(shot.call!.ballId).toBe(1)
    expect(shot.call!.pocket).toBe(5) // 底中袋
    const sim = createSimulation(balls, table)
    shoot(sim, shot.dir, shot.power)
    settle(sim)
    // 按声明打：1 号进指定袋口
    expect(sim.events.some((e) => e.type === 'pocket' && e.ballId === 1 && e.pocketIndex === 5)).toBe(true)
  })

  it('14.1：任一在台球为目标，带叫袋声明', () => {
    const state: GameState = { ...RULES.straight.createGame('ai'), phase: 'play' }
    const balls = [ball(0, 450, 150), ball(1, 450, 360), ball(2, 200, 100)]
    const shot = chooseAIShot({ x: 450, y: 150 }, balls, table, state, 'medium', () => 0.5)
    expect(shot.call).toBeTruthy()
    expect(shot.call!.ballId).toBe(1)
  })

  it('斯诺克：红球阶段目标为红球（黑球在台也不打）', () => {
    const state: GameState = { ...RULES.snooker.createGame('ai'), phase: 'play' }
    // 21 号（黑球）对 0 号袋口有畅通线路且离白球更近——目标过滤必须仍然只搜红球 1 号
    const balls = [ball(0, 450, 150), ball(1, 450, 360), ball(21, 300, 100)]
    const shot = chooseAIShot({ x: 450, y: 150 }, balls, table, state, 'medium', () => 0.5)
    const sim = createSimulation(balls, table)
    shoot(sim, shot.dir, shot.power)
    settle(sim)
    expect(sim.firstContactId).toBe(1)
  })

  it('斯诺克：彩球阶段目标 = colorOn（红球全清后打黑球）', () => {
    const state: GameState = { ...RULES.snooker.createGame('ai'), phase: 'play', redsLeft: 0, colorOn: 21 }
    // 红球阶段目标（红球）已被 colorOn 替换——只有 21 号在台，必须搜黑球
    const balls = [ball(0, 450, 150), ball(21, 300, 100)]
    const shot = chooseAIShot({ x: 450, y: 150 }, balls, table, state, 'medium', () => 0.5)
    const sim = createSimulation(balls, table)
    shoot(sim, shot.dir, shot.power)
    settle(sim)
    expect(sim.firstContactId).toBe(21)
    expect(sim.events.some((e) => e.type === 'pocket' && e.ballId === 21)).toBe(true)
  })

  it('斯诺克 free ball：目标 = 指定彩球（红球在台也不打）', () => {
    const state: GameState = { ...RULES.snooker.createGame('ai'), phase: 'play', freeBall: 21 }
    // 红球 1 号同样有进袋线路——free ball 覆盖后必须只打 21 号（指定彩球）
    const balls = [ball(0, 450, 150), ball(1, 450, 360), ball(21, 300, 100)]
    const shot = chooseAIShot({ x: 450, y: 150 }, balls, table, state, 'medium', () => 0.5)
    const sim = createSimulation(balls, table)
    shoot(sim, shot.dir, shot.power)
    settle(sim)
    expect(sim.firstContactId).toBe(21)
  })

  it('一袋球：只打自己袋口的进袋线路（对方袋口畅通线路不采纳）', () => {
    const state: GameState = { ...RULES.onepocket.createGame('ai'), phase: 'play', currentPlayer: 1, pockets: [1, 3] }
    // 球 1 对 0 号袋口（左上角，非己方）有畅通直线（cut≈0）；己方袋口 3（右下）无线路。
    // 若袋口过滤失效，AI 会把球 1 打进 0 号袋（送对手 1 分）
    const balls = [ball(0, 564, 253), ball(1, 450, 200)]
    const shot = chooseAIShot({ x: 564, y: 253 }, balls, table, state, 'medium', () => 0.5)
    const sim = createSimulation(balls, table)
    shoot(sim, shot.dir, shot.power)
    settle(sim)
    expect(sim.firstContactId).toBe(1)
    expect(sim.balls[1].inPlay).toBe(true) // 没有打进 0 号袋（非己方袋口）
  })

  it('一袋球：无进袋线路时轻推向自己袋口（推进策略，防防守死循环）', () => {
    const state: GameState = { ...RULES.onepocket.createGame('ai'), phase: 'play', currentPlayer: 1, pockets: [1, 3] }
    // 球 1 (780,320) 距己方袋口 3（右下角）约 200px，推进方向 cut≈72°>65° 无直接进袋线路；
    // 球 2 远在左侧——推进必须选离袋口最近的球 1，朝袋口方向轻推聚拢
    const balls = [ball(0, 810.8, 213.6), ball(1, 780, 320), ball(2, 200, 100)]
    const shot = chooseAIShot({ x: 810.8, y: 213.6 }, balls, table, state, 'medium', () => 0.5)
    expect(shot.power).toBeGreaterThanOrEqual(0.25)
    expect(shot.power).toBeLessThanOrEqual(0.35) // 轻推
    expect(shot.dir.y).toBeGreaterThan(0.5) // 白球向下打（接触点在自己袋口一侧）
    const sim = createSimulation(balls, table)
    shoot(sim, shot.dir, shot.power)
    settle(sim)
    expect(sim.firstContactId).toBe(1) // 推进选离自己袋口最近的球
    // 球 1 被推向己方袋口方向（向右下移动），且未滚进袋（推进是聚拢不是进攻）
    expect(sim.balls[1].inPlay).toBe(true)
    expect(sim.balls[1].pos.y).toBeGreaterThan(320)
    expect(sim.balls[1].pos.x).toBeGreaterThan(780)
  })
})

describe('predictCueStop 白球停点预测', () => {
  it('正碰：白球几乎停住，停点贴近碰撞点', () => {
    const balls = [ball(0, 450, 150), ball(1, 450, 360)]
    const cand = findPotCandidates({ x: 450, y: 150 }, balls, table, [1])[0]
    const stop = predictCueStop({ x: 450, y: 150 }, balls, table, cand)
    // ghost 碰撞点在 (450,334)：正碰白球动量几乎全传，停点应贴近碰撞点
    expect(Math.hypot(stop.x - 450, stop.y - 334)).toBeLessThan(25)
  })

  it('切角：白球带走侧向动量，停点偏向一侧', () => {
    // 白球在目标球右下方斜打：剩余动量向左，停点应偏左（区别于正碰的停驻）
    const balls = [ball(0, 480, 140), ball(1, 450, 360)]
    const cand = findPotCandidates({ x: 480, y: 140 }, balls, table, [1])[0]
    const stop = predictCueStop({ x: 480, y: 140 }, balls, table, cand)
    expect(stop.x).toBeLessThan(450)
  })
})

describe('nextShotBonus 下一杆机会评估', () => {
  it('停点附近有畅通线路：返回有效正评分', () => {
    // 白球停点 (450,334) 打 2 号 (450,200) 进顶中袋，直球线畅通（1 号假设已进袋被排除）
    const balls = [ball(1, 450, 360), ball(2, 450, 200)]
    const bonus = nextShotBonus({ x: 450, y: 334 }, balls, table, [1, 2], 1)
    expect(bonus).toBeGreaterThan(-5)
  })

  it('停点周围无线路：返回惩罚分', () => {
    // 2 号在底库附近，白球停点 (450,150) 打 2 号的线路被 9 号挡住：无下一杆线路
    const balls = [ball(2, 450, 425), ball(9, 450, 250)]
    const bonus = nextShotBonus({ x: 450, y: 150 }, balls, table, [2], 1)
    expect(bonus).toBeLessThanOrEqual(-5)
  })
})

describe('findSafetyShots 防守球', () => {
  it('无进袋线路时返回防守线路：正碰送右，白球停目标球左侧', () => {
    // 白球在 1 号正左侧：正碰把 1 号送右库壁（cut=0），白球停在碰撞点 (424,360)；
    // 对方球 9 号 (300,150) 在左上，其他送库方向切角 >85° 被过滤——唯一可行线路
    const balls = [ball(0, 224, 360), ball(1, 450, 360), ball(9, 300, 150)]
    const s = findSafetyShots({ x: 224, y: 360 }, balls, table, [1], 'hard')
    expect(s).not.toBeNull()
    expect(s!.aimDir.x).toBeGreaterThan(0.9) // 正碰方向（白球向右打）
    expect(s!.cueStop.x).toBeLessThan(450)   // 白球停 1 号左侧，远离 9 号
  })

  it('防守球引擎实测：合法（先碰己方球 + 碰库/进球）且白球停左半场', () => {
    const balls = [ball(0, 224, 360), ball(1, 450, 360), ball(9, 300, 150)]
    const shot = chooseAIShot({ x: 224, y: 360 }, balls, table, eightState(), 'hard', () => 0.5)
    const sim = createSimulation(balls, table)
    shoot(sim, shot.dir, shot.power)
    settle(sim)
    expect(sim.firstContactId).toBe(1)
    expect(sim.anyRailContact || sim.events.some((e) => e.type === 'pocket')).toBe(true)
    expect(sim.balls[0].pos.x).toBeLessThan(450)
  })
})

describe('chooseBreakShot 开球', () => {
  it('方向指向球堆（+x）略偏 y，力度接近全力', () => {
    const shot = chooseBreakShot(table, () => 0.5)
    expect(shot.dir.x).toBeGreaterThan(0.9)
    expect(shot.power).toBeGreaterThan(0.9)
  })

  it('开球引擎实测：撞到球堆且有球碰库/进袋（开球不犯规）', () => {
    const balls = rackBalls(table, 'eightball')
    const shot = chooseBreakShot(table, () => 0.5)
    const sim = createSimulation(balls, table)
    shoot(sim, shot.dir, shot.power)
    settle(sim)
    expect(sim.firstContactId).not.toBeNull()
    expect(sim.anyRailContact || sim.events.some((e) => e.type === 'pocket')).toBe(true)
    expect(sim.balls[0].inPlay).toBe(true) // 白球不摔袋
  })
})

describe('requiredPower', () => {
  it('随目标球行程/白球行程/切角增大', () => {
    const p1 = requiredPower(50, 100, 0)
    const p2 = requiredPower(50, 300, 0)
    const p3 = requiredPower(50, 200, Math.PI / 4)
    const p4 = requiredPower(300, 100, 0)
    expect(p2).toBeGreaterThan(p1)
    expect(p3).toBeGreaterThan(p1)
    expect(p4).toBeGreaterThan(p1)
    expect(requiredPower(0, 0, 0)).toBeGreaterThanOrEqual(0.12)
  })
})

describe('bankRequiredPower 翻袋力度', () => {
  it('按碰库次数补偿库壁损耗：两库显著大于一库（旧实现两库=一库公式，系统性偏轻）', () => {
    const p1 = bankRequiredPower(50, 200, 0, 1)
    const p2 = bankRequiredPower(50, 200, 0, 2)
    // 目标球每碰一次库 ×0.82：两库需补 1/0.82² ≈ 1.487 倍。
    // vObj 部分精确放大 1/0.82，白球行程损耗项（K·aimLen）不随库数变化，故整体略低于该比例
    expect(p2).toBeGreaterThan(p1 * 1.15)
    expect(p2).toBeLessThan(p1 / 0.82)
    // 默认 bankCount=1 与显式一库一致（既有调用兼容）
    expect(bankRequiredPower(50, 200, 0)).toBe(p1)
  })
})
