// 14.1 连续式规则模块测试:叫球叫袋(复用十球语义);每球 +1 分,先到 150 胜;
// 打进第 14 颗触发重摆 14 颗(顶点空位、破坏球留原位);一杆双进清台 → 破坏球=最后进袋球(footSpot);
// 普通犯规扣本方 1 分，开球犯规扣 2 分；未叫进球时白球与两颗目标球均须碰库；
// 未按声明进球=Loss of turn(球留袋、换人、不犯规);重摆与胜负独立(先判重摆,score≥150 才胜)。
// rerackStraight 重摆物理(R11 裁决)5 场景永久回归测试见下方同名 describe。
// 全局蓝图出处:docs/superpowers/plans/2026-08-14-multi-game-modes.md「全局接口蓝图」
import { describe, expect, it } from 'vitest'
import { applyShot, createGame, legalTargets, rackBalls, rerackLayout, rerackStraight, resolveBreakChoice } from './straight'
import type { StraightState } from './straight'
import { createTable } from '../table'
import { createSimulation } from '../physics/engine'
import type { Simulation } from '../physics/engine'
import type { Vec2 } from '../physics/vec'

// play 状态:createGame 后手动进入 play 阶段(声明随 shot 传入;called 由 UI 管理)
const play = { ...createGame('ai'), phase: 'play' as const }
const C = (ballId: number, pocket: number) => ({ ballId, pocket })

describe('straight', () => {
  it('任何在台球都是合法目标', () => {
    expect(legalTargets(play)).toHaveLength(15)
    expect(legalTargets({ ...play, pocketed: [1, 2, 3] } as StraightState)).toHaveLength(12)
  })

  it('按声明进球:+1 分继续击球', () => {
    const n = applyShot(play, { firstContactId: 3, railContact: true, railAfterContact: true, pocketedIds: [3], called: C(3, 0) })
    expect(n.phase).toBe('play')
    expect(n.currentPlayer).toBe(0)
    expect(n.scores[0]).toBe(1)
  })

  it('未按声明进球 = Loss of turn:进袋球摆回置球点(评审修订)', () => {
    const n = applyShot(play, { firstContactId: 3, railContact: true, railAfterContact: true, pocketedIds: [5], called: C(3, 0) })
    expect(n.phase).toBe('play')
    expect(n.currentPlayer).toBe(1)
    expect(n.spotPending).toContain(5) // 蒙进的 5 号摆回,不留袋
    expect(n.pocketed).not.toContain(5)
    expect(n.scores).toEqual([0, 0])
  })

  it('第 14 颗若未按声明进袋不会误触重摆', () => {
    const near = { ...play, pocketed: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13] } as StraightState
    const n = applyShot(near, {
      firstContactId: 14, railContact: true, railAfterContact: true,
      pocketedIds: [14], pocketedPockets: { 14: 1 }, called: C(14, 0)
    })
    expect(n.needsRerack).toBe(false)
    expect(n.pocketed).toEqual(near.pocketed)
    expect(n.spotPending).toContain(14)
  })

  it('携带袋口信息时声明袋口不匹配 = Loss of turn(袋口核验),进袋球摆回', () => {
    const n = applyShot(play, { firstContactId: 3, railContact: true, railAfterContact: true, pocketedIds: [3], pocketedPockets: { 3: 2 }, called: C(3, 0) })
    expect(n.phase).toBe('play')
    expect(n.currentPlayer).toBe(1)
    expect(n.spotPending).toContain(3)
    expect(n.pocketed).not.toContain(3)
  })

  it('白球进袋扣本方 1 分，对方在开球线后手中球，进袋球摆回', () => {
    const n = applyShot(play, { firstContactId: 3, railContact: true, railAfterContact: true, pocketedIds: [0, 5], called: C(3, 0) })
    expect(n.phase).toBe('free-ball')
    expect(n.scores[0]).toBe(-1)
    expect(n.currentPlayer).toBe(1)
    expect(n.spotPending).toContain(5) // 犯规同进的 5 号摆回,不留袋
    expect(n.pocketed).not.toContain(5)
  })

  it('未碰库且无进球犯规', () => {
    const n = applyShot(play, { firstContactId: 3, railContact: false, railAfterContact: false, pocketedIds: [], called: C(3, 0) })
    expect(n.phase).toBe('play')
    expect(n.scores[0]).toBe(-1)
  })

  it('R1 pin:整杆碰库(railContact=true)但触球后未碰库且无进球 = 犯规', () => {
    const n = applyShot(play, { firstContactId: 3, railContact: true, railAfterContact: false, pocketedIds: [], called: C(3, 0) })
    expect(n.phase).toBe('play')
    expect(n.currentPlayer).toBe(1)
    expect(n.scores[0]).toBe(-1)
  })

  it('打进第 14 颗(台面剩 2 颗时进 1 颗)触发重摆,破坏球=台面剩余那颗', () => {
    const near = { ...play, pocketed: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13] } as StraightState
    const n = applyShot(near, { firstContactId: 14, railContact: true, railAfterContact: true, pocketedIds: [14], called: C(14, 0) })
    expect(n.needsRerack).toBe(true)
    expect(n.breakBallId).toBe(15) // 破坏球未进袋,留原位
    expect(n.pocketed).toEqual([]) // 重摆后清空,与台面 15 颗在台一致
  })

  it('一杆同时打进最后两颗(14+15)→ 破坏球(最后进袋者)复位 footSpot,其余 14 颗重摆', () => {
    const near = { ...play, pocketed: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13] } as StraightState
    const n = applyShot(near, { firstContactId: 14, railContact: true, railAfterContact: true, pocketedIds: [14, 15], called: C(14, 0) })
    expect(n.needsRerack).toBe(true)
    expect(n.breakBallId).toBe(15) // 台面全空 → 破坏球 15 由 App 复位到 footSpot
    expect(n.pocketed).toEqual([])
  })

  it('达到 150 分获胜', () => {
    const near = { ...play, scores: [149, 0] } as StraightState
    const n = applyShot(near, { firstContactId: 5, railContact: true, railAfterContact: true, pocketedIds: [5], called: C(5, 0) })
    expect(n.phase).toBe('game-over')
    expect(n.winner).toBe(0)
  })

  it('rerackLayout:破坏球返回空位坐标,顶点留给破坏球', () => {
    const layout = rerackLayout({ ballRadius: 13 })
    expect(layout).toHaveLength(14) // 14 颗进三角,顶点位空出
    const xs = layout.map((p) => p.x)
    expect(Math.max(...xs)).toBeGreaterThan(Math.min(...xs))
  })

  it('开球未叫进球时须白球和两颗目标球碰库，否则扣 2 分', () => {
    const g = createGame('ai')
    // 合法:2 球碰库、无进球 → 换对方
    const ok = applyShot(g, { firstContactId: 1, railContact: true, railAfterContact: true, pocketedIds: [], railContactBallIds: [0, 1, 4] })
    expect(ok.phase).toBe('play')
    expect(ok.currentPlayer).toBe(1)
    // 犯规:仅 1 球碰库、无进球 → 对方 +1 分,D 区
    const foul = applyShot(g, { firstContactId: 1, railContact: true, railAfterContact: true, pocketedIds: [], railContactBallIds: [1] })
    expect(foul.phase).toBe('play')
    expect(foul.scores[0]).toBe(-2)
  })

  it('开球合法叫进球:+1 分继续击球', () => {
    const g = createGame('ai')
    const n = applyShot(g, { firstContactId: 1, railContact: true, railAfterContact: true, pocketedIds: [3], pocketedPockets: { 3: 0 }, called: C(3, 0) })
    expect(n.phase).toBe('play')
    expect(n.currentPlayer).toBe(0)
    expect(n.scores[0]).toBe(1)
  })

  it('开球犯规后由非开球方选择接受台面或要求原开球者重开', () => {
    const foul = applyShot(createGame('ai'), {
      firstContactId: 1, railContact: true, railAfterContact: true, pocketedIds: [], railContactBallIds: [1]
    })
    expect(foul.breakChoicePending).toBe(true)
    expect(resolveBreakChoice(foul, false).currentPlayer).toBe(1)
    const replay = resolveBreakChoice(foul, true)
    expect(replay.phase).toBe('break')
    expect(replay.currentPlayer).toBe(0)
  })

  it('第三次连续普通犯规追加扣 15 分并全量重摆重新开球', () => {
    const g: StraightState = { ...play, foulStreaks: [2, 0] }
    const n = applyShot(g, { firstContactId: null, railContact: false, railAfterContact: false, pocketedIds: [] })
    expect(n.scores[0]).toBe(-16)
    expect(n.needsRerack).toBe(true)
    expect(n.fullRerack).toBe(true)
    expect(n.phase).toBe('break')
    expect(n.currentPlayer).toBe(0)
    expect(n.foulStreaks[0]).toBe(0)
  })
})

// ── 重摆物理 rerackStraight(评审回归,永久测试)────────────────────────────────────────
// 5 场景复刻 R11 复测:正常重摆 / 双进 footSpot 复位 / 双进+白球在 footSpot /
// 白球在三角区 / 破坏球占槽位。构造 sim(15 颗在台 → 标记进袋)后直接调用纯函数,
// 断言 15 颗 + 白球全部在台(inPlay)与关键球位置。App needsRerack effect 调用本函数。
describe('rerackStraight', () => {
  const table = createTable()
  const layout = rerackLayout(table)
  const PLACE_IDS = [1, 2, 3, 4, 5, 6, 7, 8, 10, 11, 12, 13, 14, 15]
  const ALL_IDS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15]

  // 场景构造:15 颗在台后把指定球标记进袋(inPlay=false),复刻 App needsRerack 触发瞬间的台面;
  // 默认第 14 颗进袋后的台面(除破坏球外全进袋),双进清台用 pocketed 传全 15
  function rerackSim(breakId: number | null, opts: { pocketed?: number[]; breakPos?: Vec2; cuePos?: Vec2 } = {}): Simulation {
    const sim = createSimulation(rackBalls(table), table)
    const pocketed = opts.pocketed ?? ALL_IDS.filter((id) => id !== breakId)
    pocketed.forEach((id) => { sim.balls[id].inPlay = false })
    if (breakId !== null && opts.breakPos) sim.balls[breakId].pos = { ...opts.breakPos }
    if (opts.cuePos) sim.balls[0].pos = { ...opts.cuePos }
    return sim
  }

  const onTable = (sim: Simulation) => sim.balls.filter((b) => b.inPlay).length
  // 14 颗按 rerackLayout 全部落位(顶点位空出——破坏球原位占用)
  const expectPlaced = (sim: Simulation) => {
    PLACE_IDS.forEach((id, i) => {
      expect(sim.balls[id].inPlay).toBe(true)
      expect(sim.balls[id].pos).toEqual(layout[i])
    })
  }

  it('正常重摆:14 颗摆回三角(顶点空出),破坏球留原位,16 颗在台', () => {
    const sim = rerackSim(9, { breakPos: { x: 200, y: 300 } })
    const cuePos = { ...sim.balls[0].pos }
    rerackStraight(sim, table, 9)
    expect(onTable(sim)).toBe(16)
    expectPlaced(sim)
    expect(sim.balls[9].pos).toEqual({ x: 200, y: 300 }) // 破坏球原位不动
    expect(sim.balls[0].pos).toEqual(cuePos) // 白球未波及(不在三角区)
  })

  it('双进清台:破坏球(最后进袋)复位 footSpot,16 颗在台', () => {
    const sim = rerackSim(15, { pocketed: ALL_IDS })
    rerackStraight(sim, table, 15)
    expect(onTable(sim)).toBe(16)
    expect(sim.balls[15].inPlay).toBe(true)
    expect(sim.balls[15].pos).toEqual(table.footSpot)
  })

  it('双进清台且白球在 footSpot:先移白球到开球线后,破坏球再落 footSpot', () => {
    const sim = rerackSim(15, { pocketed: ALL_IDS, cuePos: { ...table.footSpot } })
    rerackStraight(sim, table, 15)
    expect(onTable(sim)).toBe(16)
    expect(sim.balls[0].pos).toEqual(table.headSpot) // 白球先移走(顺序①)
    expect(sim.balls[15].pos).toEqual(table.footSpot) // 顺序保证:白球不走则 15 号落不上 footSpot
  })

  it('白球在三角区(±70×50):先移白球再摆 14 颗,全部 16 颗在台(R11 缺陷 1)', () => {
    const sim = rerackSim(9, { breakPos: { x: 200, y: 300 }, cuePos: { x: 650, y: 225 } })
    rerackStraight(sim, table, 9)
    expect(onTable(sim)).toBe(16)
    expectPlaced(sim) // 旧顺序下与白球重叠的摆位 placeBall 拒绝,约 5 颗留台外
    expect(sim.balls[0].pos).toEqual(table.headSpot)
    expect(sim.balls[9].pos).toEqual({ x: 200, y: 300 })
  })

  it('破坏球占某摆位:该摆位球重试到空顶点(footSpot),15 颗 + 白球全在台(R11 缺陷 2)', () => {
    const slot = layout[0]
    const sim = rerackSim(9, { breakPos: slot })
    rerackStraight(sim, table, 9)
    expect(onTable(sim)).toBe(16)
    expect(sim.balls[9].pos).toEqual(slot) // 破坏球原位不动
    expect(sim.balls[1].pos).toEqual(table.footSpot) // 1 号(占位冲突)重试到空顶点
    expect(sim.balls[2].pos).toEqual(layout[1]) // 其余摆位正常
    expect(sim.balls[15].pos).toEqual(layout[13])
  })
})
