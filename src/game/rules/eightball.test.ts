import { describe, expect, it } from 'vitest'
import { applyShot, confirmCuePlaced, countRemaining, createGame, legalTargets, placeCueConstraint, resolveBreakEightChoice } from './eightball'
import type { GameState } from './eightball'
import type { ShotOutcome } from './types'
import type { BallGroup } from '../types'

function shot(partial: Partial<ShotOutcome>): ShotOutcome {
  const ids = partial.pocketedIds ?? []
  const firstObject = ids.find((id) => id !== 0)
  const autoCall = firstObject === undefined ? undefined : { ballId: firstObject, pocket: 0 }
  const autoPockets = firstObject === undefined ? {} : { [firstObject]: 0 }
  return { firstContactId: 1, railContact: true, railAfterContact: true, pocketedIds: [], railContactCounts: {},
    called: autoCall, pocketedPockets: autoPockets, ...partial }
}

// 通用中间状态：solid 方为玩家 0，花色已定，进行中
function midState(): ReturnType<typeof createGame> & { phase: 'play'; groups: [BallGroup, BallGroup] } {
  return { ...createGame('pvp'), phase: 'play', groups: ['solid', 'stripe'] }
}

describe('开球阶段', () => {
  it('开球未碰库且未进球 → 犯规，对方自由球', () => {
    const s = applyShot(createGame('pvp'), shot({ firstContactId: 2, railAfterContact: false, pocketedIds: [] }))
    expect(s.phase).toBe('free-ball')
    expect(s.currentPlayer).toBe(1)
  })

  it('开球未进球须至少四颗目标球碰库', () => {
    const legal = applyShot(createGame('pvp'), shot({
      firstContactId: 1, pocketedIds: [], railContactBallIds: [1, 2, 3, 4]
    }))
    expect(legal.phase).toBe('play')
    const foul = applyShot(createGame('pvp'), shot({
      firstContactId: 1, pocketedIds: [], railContactBallIds: [1, 2, 3]
    }))
    expect(foul.phase).toBe('free-ball')
  })

  it('开球进球不定花色（WPA：球台保持开放），开球方继续击球', () => {
    const s = applyShot(createGame('pvp'), shot({ firstContactId: 3, pocketedIds: [3] }))
    expect(s.groups).toEqual([null, null])
    expect(s.currentPlayer).toBe(0)
    expect(s.phase).toBe('play')
    // 下一杆（非开球）合法进球定花色
    const s2 = applyShot(s, shot({ firstContactId: 3, pocketedIds: [3] }))
    expect(s2.groups).toEqual(['solid', 'stripe'])
    expect(s2.currentPlayer).toBe(0)
  })

  it('犯规击球的进球不定花色（球台保持开放）', () => {
    // 白球与 3 号同进：3 号留在袋中，但犯规不定花色，对方自由球且 groups 仍为空
    const s = applyShot(createGame('pvp'), shot({ firstContactId: 3, pocketedIds: [0, 3] }))
    expect(s.groups).toEqual([null, null])
    expect(s.pocketed).toContain(3)
    expect(s.phase).toBe('free-ball')
    expect(s.currentPlayer).toBe(1)
  })

  it('合法开球进 8 号 → 开球方可选复位继续或重新开球', () => {
    const s = applyShot(createGame('pvp'), shot({ firstContactId: 8, pocketedIds: [8] }))
    expect(s.breakChoicePending).toBe(true)
    expect(s.currentPlayer).toBe(0)
    const spot = resolveBreakEightChoice(s, false)
    expect(spot.spotPending).toContain(8)
    expect(spot.phase).toBe('play')
    const rerack = resolveBreakEightChoice(s, true)
    expect(rerack.needsRerack).toBe(true)
    expect(rerack.phase).toBe('break')
  })

  it('开球白球与 8 号同进不判负 → 对方选择，复位继续须线后自由球', () => {
    const s = applyShot(createGame('pvp'), shot({ firstContactId: 8, pocketedIds: [0, 8] }))
    expect(s.phase).toBe('free-ball')
    expect(s.breakChoicePending).toBe(true)
    expect(s.currentPlayer).toBe(1)
    expect(s.winner).toBeNull()
    const spot = resolveBreakEightChoice(s, false)
    expect(spot.phase).toBe('free-ball')
    expect(placeCueConstraint(spot)).toBe('behind-head-string')
    expect(confirmCuePlaced(spot).breakCueBehindHead).toBe(false)
    const rerack = resolveBreakEightChoice(s, true)
    expect(rerack.phase).toBe('break')
    expect(rerack.currentPlayer).toBe(1)
  })
})

describe('进行中犯规判定', () => {
  const mid = midState()

  it('先碰对方球 → 犯规', () => {
    const s = applyShot(mid, shot({ firstContactId: 9, pocketedIds: [] }))
    expect(s.phase).toBe('free-ball')
    expect(s.currentPlayer).toBe(1)
  })

  it('无球碰库且无进球 → 犯规', () => {
    const s = applyShot(mid, shot({ firstContactId: 2, railAfterContact: false, pocketedIds: [] }))
    expect(s.phase).toBe('free-ball')
  })

  it('白球先碰库再轻蹭己方球（触球后无球碰库无进球）→ 犯规', () => {
    // railContact=true（整杆白球碰过库）但 railAfterContact=false（触球之后无球碰库）：
    // 标准规则下是真实犯规，旧实现误判合法
    const s = applyShot(mid, shot({ firstContactId: 2, railContact: true, railAfterContact: false, pocketedIds: [] }))
    expect(s.phase).toBe('free-ball')
    expect(s.currentPlayer).toBe(1)
  })

  it('触球后球碰库：未进球也合法', () => {
    const s = applyShot(mid, shot({ firstContactId: 2, railAfterContact: true, pocketedIds: [] }))
    expect(s.phase).toBe('play')
    expect(s.currentPlayer).toBe(1)
  })

  it('白球进袋 → 犯规', () => {
    const s = applyShot(mid, shot({ firstContactId: 2, pocketedIds: [0] }))
    expect(s.phase).toBe('free-ball')
  })

  it('合法进球继续击球', () => {
    const s = applyShot(mid, shot({ firstContactId: 2, pocketedIds: [2] }))
    expect(s.currentPlayer).toBe(0)
    expect(s.pocketed).toContain(2)
  })

  it('目标球进错袋仍落袋，但不续杆也不计街机分', () => {
    const s = applyShot(mid, shot({
      firstContactId: 2, pocketedIds: [2], called: { ballId: 2, pocket: 1 }, pocketedPockets: { 2: 0 }
    }))
    expect(s.pocketed).toContain(2)
    expect(s.currentPlayer).toBe(1)
    expect(s.scores).toEqual([0, 0])
  })

  it('开放球台按声明且成功的球确定花色，不受同杆先落袋球影响', () => {
    const open: GameState = { ...createGame('pvp'), phase: 'play' }
    const s = applyShot(open, shot({
      firstContactId: 9, pocketedIds: [9, 2], called: { ballId: 2, pocket: 1 }, pocketedPockets: { 9: 0, 2: 1 }
    }))
    expect(s.groups).toEqual(['solid', 'stripe'])
    expect(s.currentPlayer).toBe(0)
  })

  it('未进球换人', () => {
    const s = applyShot(mid, shot({ firstContactId: 2, pocketedIds: [] }))
    expect(s.currentPlayer).toBe(1)
    expect(s.phase).toBe('play')
  })
})

describe('8 号球胜负', () => {
  it('己方未清完打进 8 号 → 判负', () => {
    const mid: GameState = { ...midState(), pocketed: [1, 2] }
    const s = applyShot(mid, shot({ firstContactId: 8, pocketedIds: [8] }))
    expect(s.phase).toBe('game-over')
    expect(s.winner).toBe(1)
  })

  it('非犯规未清完打进 8 号（先合法碰己方球）→ 判负', () => {
    // first=2 合法（己方 solid），无犯规；但 8 号与 2 号同进、己方未清完 → 非犯规路径判负
    const mid: GameState = { ...midState(), pocketed: [1, 2] }
    const s = applyShot(mid, shot({ firstContactId: 2, pocketedIds: [2, 8] }))
    expect(s.phase).toBe('game-over')
    expect(s.winner).toBe(1)
  })

  it('清完己方后打进 8 号 → 获胜', () => {
    const mid: GameState = { ...midState(), pocketed: [1, 2, 3, 4, 5, 6, 7] }
    const s = applyShot(mid, shot({ firstContactId: 8, pocketedIds: [8] }))
    expect(s.phase).toBe('game-over')
    expect(s.winner).toBe(0)
  })

  it('已清完但 8 号进入非声明袋 → 判负', () => {
    const mid: GameState = { ...midState(), pocketed: [1, 2, 3, 4, 5, 6, 7] }
    const s = applyShot(mid, shot({
      firstContactId: 8, pocketedIds: [8], called: { ballId: 8, pocket: 1 }, pocketedPockets: { 8: 0 }
    }))
    expect(s.phase).toBe('game-over')
    expect(s.winner).toBe(1)
  })

  it('8 号与白球同进 → 判负', () => {
    const mid: GameState = { ...midState(), pocketed: [1, 2, 3, 4, 5, 6, 7] }
    const s = applyShot(mid, shot({ firstContactId: 8, pocketedIds: [0, 8] }))
    expect(s.phase).toBe('game-over')
    expect(s.winner).toBe(1)
  })
})

describe('辅助函数', () => {
  it('countRemaining', () => {
    const mid: GameState = { ...midState(), pocketed: [1, 2] }
    expect(countRemaining(mid, 0)).toBe(5)
    expect(countRemaining(mid, 1)).toBe(7)
    expect(countRemaining(createGame('pvp'), 0)).toBe(7)
  })

  it('confirmCuePlaced 结束自由球', () => {
    const free = { ...createGame('pvp'), phase: 'free-ball' as const, currentPlayer: 1 as const }
    const s = confirmCuePlaced(free)
    expect(s.phase).toBe('play')
    expect(s.currentPlayer).toBe(1)
  })
})

describe('计分与连杆奖励', () => {
  it('合法进球记街机分（仅展示：胜负仍由打进 8 号判定）', () => {
    const s = applyShot(midState(), shot({ firstContactId: 2, pocketedIds: [2] }))
    expect(s.scores).toEqual([100, 0])
    const s2 = applyShot(midState(), shot({ firstContactId: 2, pocketedIds: [2, 3] }))
    expect(s2.scores).toEqual([200, 0])
  })

  it('连续得分杆记录连杆（streak 递增）', () => {
    const s1 = applyShot(midState(), shot({ firstContactId: 2, pocketedIds: [2] }))
    expect(s1.streak).toBe(1)
    const s2 = applyShot(s1, shot({ firstContactId: 3, pocketedIds: [3] }))
    expect(s2.streak).toBe(2)
    // 未进球换人：连杆中断
    const s3 = applyShot(s2, shot({ firstContactId: 4, pocketedIds: [] }))
    expect(s3.streak).toBe(0)
  })

  it('犯规扣 50 街机分(犯规者,扣到 0 为止)', () => {
    const rich: GameState = { ...midState(), scores: [100, 0] }
    expect(applyShot(rich, shot({ firstContactId: 9, pocketedIds: [] })).scores).toEqual([50, 0])
    // 扣到 0 为止:0 分时犯规不再扣负
    const zero: GameState = { ...midState(), scores: [30, 0] }
    expect(applyShot(zero, shot({ firstContactId: 9, pocketedIds: [] })).scores).toEqual([0, 0])
  })

  it('合法打进 8 号获胜:街机分 +300', () => {
    const mid: GameState = { ...midState(), pocketed: [1, 2, 3, 4, 5, 6, 7] }
    const s = applyShot(mid, shot({ firstContactId: 8, pocketedIds: [8] }))
    expect(s.winner).toBe(0)
    expect(s.scores).toEqual([300, 0])
  })

  it('街机分(README):合法进球 +100/颗、连杆追加 +50/杆、犯规 −50、8 号 +300', () => {
    const s0 = applyShot(midState(), shot({ firstContactId: 1, pocketedIds: [1] }))
    expect(s0.scores).toEqual([100, 0])
    expect(s0.currentPlayer).toBe(0) // 续杆
    const s1 = applyShot(s0, shot({ firstContactId: 2, pocketedIds: [2] }))
    expect(s1.scores).toEqual([250, 0]) // 100 + (100+50 连杆)
    // 犯规 -50 换人
    const foul = applyShot(s1, shot({ firstContactId: 9, pocketedIds: [], railAfterContact: false }))
    expect(foul.scores).toEqual([200, 0])
    expect(foul.currentPlayer).toBe(1)
    // 8 号获胜 +300(玩家 1 清完己方 stripe 球)
    const cleared = { ...foul, currentPlayer: 1 as const, pocketed: [9, 10, 11, 12, 13, 14, 15], groups: ['solid', 'stripe'] as [BallGroup, BallGroup] }
    const win = applyShot(cleared, shot({ firstContactId: 8, pocketedIds: [8] }))
    expect(win.winner).toBe(1)
    expect(win.scores).toEqual([200, 300])
  })
})

describe('RuleModule 接口', () => {
  it('createGame 置 rule 判别为 eightball', () => {
    const g = createGame('ai')
    expect(g.rule).toBe('eightball')
    expect(g.phase).toBe('break')
  })
  it('八球 legalTargets:花色未定时全组开放(任意非8号)', () => {
    const g = createGame('ai')
    // 注:默认 sort() 按字典序(10 < 2),集合比较需数值比较器
    expect(legalTargets(g).sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5, 6, 7, 9, 10, 11, 12, 13, 14, 15])
  })
  it('legalTargets 不返回已经落袋的球', () => {
    const open: GameState = { ...createGame('ai'), pocketed: [1, 10] }
    expect(legalTargets(open)).not.toEqual(expect.arrayContaining([1, 10]))
    const assigned: GameState = { ...midState(), pocketed: [1, 2] }
    expect(legalTargets(assigned)).toEqual([3, 4, 5, 6, 7])
  })
  it('八球开球阶段自由球约束为开球线后', () => {
    expect(placeCueConstraint(createGame('ai'))).toBe('behind-head-string')
  })
})
