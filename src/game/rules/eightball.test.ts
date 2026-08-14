import { describe, expect, it } from 'vitest'
import { applyShot, confirmCuePlaced, countRemaining, createGame, legalTargets, placeCueConstraint } from './eightball'
import type { GameState } from './eightball'
import type { ShotOutcome } from './types'
import type { BallGroup } from '../types'

function shot(partial: Partial<ShotOutcome>): ShotOutcome {
  return { firstContactId: 1, railContact: true, railAfterContact: true, pocketedIds: [], railContactCounts: {}, ...partial }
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

  it('开球 8 号进袋不犯规 → 重摆重开', () => {
    const s = applyShot(createGame('pvp'), shot({ firstContactId: 8, pocketedIds: [8] }))
    expect(s.needsRerack).toBe(true)
    expect(s.phase).not.toBe('game-over')
  })

  it('开球白球与 8 号同进 → 判负', () => {
    const s = applyShot(createGame('pvp'), shot({ firstContactId: 8, pocketedIds: [0, 8] }))
    expect(s.phase).toBe('game-over')
    expect(s.winner).toBe(1)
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
  it('合法进球 +100/颗', () => {
    const s = applyShot(midState(), shot({ firstContactId: 2, pocketedIds: [2] }))
    expect(s.scores[0]).toBe(100)
    const s2 = applyShot(midState(), shot({ firstContactId: 2, pocketedIds: [2, 3] }))
    expect(s2.scores[0]).toBe(200)
  })

  it('连续得分杆追加 +50 连杆奖', () => {
    const s1 = applyShot(midState(), shot({ firstContactId: 2, pocketedIds: [2] }))
    expect(s1.streak).toBe(1)
    const s2 = applyShot(s1, shot({ firstContactId: 3, pocketedIds: [3] }))
    expect(s2.scores[0]).toBe(250) // 100 + (100+50)
    expect(s2.streak).toBe(2)
    // 未进球换人：连杆中断
    const s3 = applyShot(s2, shot({ firstContactId: 4, pocketedIds: [] }))
    expect(s3.streak).toBe(0)
  })

  it('犯规 −50，扣到 0 为止', () => {
    const rich: GameState = { ...midState(), scores: [200, 0] }
    expect(applyShot(rich, shot({ firstContactId: 9, pocketedIds: [] })).scores[0]).toBe(150)
    const poor: GameState = { ...midState(), scores: [30, 0] }
    expect(applyShot(poor, shot({ firstContactId: 9, pocketedIds: [] })).scores[0]).toBe(0)
  })

  it('合法打进 8 号获胜 +300', () => {
    const mid: GameState = { ...midState(), pocketed: [1, 2, 3, 4, 5, 6, 7], scores: [420, 100] }
    const s = applyShot(mid, shot({ firstContactId: 8, pocketedIds: [8] }))
    expect(s.winner).toBe(0)
    expect(s.scores[0]).toBe(720)
  })
})

describe('反弹奖励计分', () => {
  it('直射进球（0 库）无奖励', () => {
    const s = applyShot(midState(), shot({ firstContactId: 2, pocketedIds: [2] }))
    expect(s.scores[0]).toBe(100)
  })

  it('碰 1 库进球 +60', () => {
    const s = applyShot(midState(), shot({ firstContactId: 2, pocketedIds: [2], railContactCounts: { 2: 1 } }))
    expect(s.scores[0]).toBe(160)
  })

  it('碰 2 库进球 +180，碰 3 库 +540（非线性递增）', () => {
    const s2 = applyShot(midState(), shot({ firstContactId: 2, pocketedIds: [2], railContactCounts: { 2: 2 } }))
    expect(s2.scores[0]).toBe(280)
    const s3 = applyShot(midState(), shot({ firstContactId: 2, pocketedIds: [2], railContactCounts: { 2: 3 } }))
    expect(s3.scores[0]).toBe(640)
  })

  it('一杆多球：奖励按每颗球分别计算', () => {
    const s = applyShot(midState(), shot({
      firstContactId: 2, pocketedIds: [2, 3], railContactCounts: { 2: 1, 3: 2 }
    }))
    expect(s.scores[0]).toBe(200 + 60 + 180) // 100×2 + 60 + 180
  })

  it('犯规进球的进球无奖励', () => {
    const s = applyShot(midState(), shot({ firstContactId: 9, pocketedIds: [2, 9], railContactCounts: { 2: 3 } }))
    expect(s.phase).toBe('free-ball')
    expect(s.scores[0]).toBe(0) // 犯规 −50 扣到 0
  })

  it('8 号反弹进袋获胜：+300 + 反弹奖励', () => {
    const mid: GameState = { ...midState(), pocketed: [1, 2, 3, 4, 5, 6, 7] }
    const s = applyShot(mid, shot({ firstContactId: 8, pocketedIds: [8], railContactCounts: { 8: 2 } }))
    expect(s.winner).toBe(0)
    expect(s.scores[0]).toBe(300 + 180)
  })

  it('碰库数超过 3 库按 3 库封顶奖励', () => {
    const s = applyShot(midState(), shot({ firstContactId: 2, pocketedIds: [2], railContactCounts: { 2: 5 } }))
    expect(s.scores[0]).toBe(100 + 540)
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
  it('八球开球阶段自由球约束为开球线后', () => {
    expect(placeCueConstraint(createGame('ai'))).toBe('behind-head-string')
  })
})
