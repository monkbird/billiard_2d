import { describe, expect, it } from 'vitest'
import { applyShot, createGame } from '../rules/eightball'
import { applyShot as applyNineBallShot, createGame as createNineBallGame } from '../rules/nineball'
import type { GameState } from '../rules/eightball'
import type { ShotOutcome } from '../rules/types'
import { RULES } from '../rules'
import { accumulateMatchStats, buildMatchRecord, emptyMatchStats, normalizeRecord } from './match'
import type { MatchRecord } from './match'

const shot = (over: Partial<ShotOutcome>): ShotOutcome => {
  const ids = over.pocketedIds ?? []
  const firstObject = ids.find((id) => id !== 0)
  const callPocket = firstObject === undefined ? 0 : over.pocketedPockets?.[firstObject] ?? 0
  return {
    firstContactId: 1, railContact: true, railAfterContact: true, pocketedIds: [],
    pocketedPockets: firstObject === undefined ? {} : { [firstObject]: 0 },
    called: firstObject === undefined ? undefined : { ballId: firstObject, pocket: callPocket },
    railContactBallIds: [], railContactCounts: {}, ...over
  }
}

// 完整对局记录基准（rule 字段由各用例显式覆盖/删除）
const baseRecord: MatchRecord = {
  rule: 'eightball',
  date: '2026-08-13 16:52',
  mode: 'ai',
  difficulty: null,
  winner: 0,
  scores: [0, 0],
  pocketedCounts: [0, 0],
  fouls: [0, 0],
  maxStreak: [0, 0],
  shots: 0,
  shotsByPlayer: [0, 0],
  breakPotted: false,
  breakEight: false,
  maxPotRun: [0, 0],
  minLead: [0, 0],
  maxLead: [0, 0],
  bestShotScore: [0, 0],
  cuePocketed: [0, 0],
  breakPottedCount: 0,
  maxShotPots: [0, 0],
  potShots: [0, 0],
  eightPocketIdx: -1,
  eightViaRail: false,
  eightRailCount: 0,
  maxRailBeforePot: 0
}

describe('accumulateMatchStats', () => {
  it('空统计初始为零', () => {
    const s = emptyMatchStats()
    expect(s.fouls).toEqual([0, 0])
    expect(s.shots).toEqual([0, 0])
    expect(s.maxStreak).toEqual([0, 0])
    expect(s.maxPotRun).toEqual([0, 0])
  })

  it('进球：shots 累计、potRun 建立、maxPotRun 更新', () => {
    const stats = emptyMatchStats()
    const prev = createGame('ai')
    const next = applyShot(prev, shot({ pocketedIds: [1] }))
    accumulateMatchStats(stats, prev, next)
    expect(stats.shots[0]).toBe(1)
    expect(stats.potRun[0]).toBe(1)
    expect(stats.maxPotRun[0]).toBe(1)
    expect(stats.maxStreak[0]).toBe(1)
    expect(stats.fouls[0]).toBe(0)
  })

  it('连杆：连续得分杆 potRun 累加', () => {
    const stats = emptyMatchStats()
    let prev = createGame('ai')
    let next = applyShot(prev, shot({ pocketedIds: [1] }))
    accumulateMatchStats(stats, prev, next)
    prev = next
    next = applyShot(prev, shot({ pocketedIds: [2] })) // 同方继续击球（streak=2）
    accumulateMatchStats(stats, prev, next)
    expect(stats.potRun[0]).toBe(2)
    expect(stats.maxPotRun[0]).toBe(2)
    expect(stats.maxStreak[0]).toBe(2)
  })

  it('犯规：fouls 累计、potRun 重置', () => {
    const stats = emptyMatchStats()
    const prev = createGame('ai')
    const next = applyShot(prev, shot({ firstContactId: null })) // 未碰球犯规
    accumulateMatchStats(stats, prev, next)
    expect(stats.fouls[0]).toBe(1)
    expect(stats.potRun[0]).toBe(0)
  })

  it('换手（未进球）potRun 重置', () => {
    const stats = emptyMatchStats()
    const prev = createGame('ai')
    const next = applyShot(prev, shot({ pocketedIds: [] }))
    accumulateMatchStats(stats, prev, next)
    expect(stats.potRun[0]).toBe(0)
    expect(stats.shots[0]).toBe(1)
  })

  it('开球进球：breakPotted 置位', () => {
    const stats = emptyMatchStats()
    const prev = createGame('ai')
    const next = applyShot(prev, shot({ pocketedIds: [3] }))
    accumulateMatchStats(stats, prev, next)
    expect(stats.breakPotted).toBe(true)
    expect(stats.breakEight).toBe(false)
  })

  it('开球 8 号进袋：breakEight 置位（重摆不犯规）', () => {
    const stats = emptyMatchStats()
    const prev = createGame('ai')
    const next = applyShot(prev, shot({ pocketedIds: [8] }))
    accumulateMatchStats(stats, prev, next)
    expect(stats.breakEight).toBe(true)
    expect(stats.breakPotted).toBe(true)
    expect(stats.fouls[0]).toBe(0)
    expect(stats.shots[0]).toBe(1)
  })

  it('跨玩法防污染：十球开球进 10 号只复位该球，不置 breakEight', () => {
    const stats = emptyMatchStats()
    const prev = RULES.tenball.createGame('ai')
    const outcome = { firstContactId: 1, railContact: true, railAfterContact: true, pocketedIds: [10] }
    const next = RULES.tenball.applyShot(prev, outcome)
    expect(next.needsRerack).toBe(false)
    expect(next.spotPending).toContain(10)
    accumulateMatchStats(stats, prev, next, outcome)
    expect(stats.breakEight).toBe(false)
    expect(stats.breakPotted).toBe(true) // 开球进球通用统计保留
  })

  it('跨玩法防污染：斯诺克打进 8 号红球不记录 8 号绝杀统计（id 8 是红球）', () => {
    const stats = emptyMatchStats()
    const prev = RULES.snooker.createGame('ai')
    const next = RULES.snooker.applyShot(prev, { firstContactId: 1, railContact: true, railAfterContact: true, pocketedIds: [8] })
    accumulateMatchStats(stats, prev, next, { firstContactId: 1, railContact: true, railAfterContact: true, pocketedIds: [8], pocketedPockets: { 8: 3 }, railContactBallIds: [8], railContactCounts: { 8: 2 } })
    expect(stats.eightPocketIdx).toBe(-1)
    expect(stats.eightViaRail).toBe(false)
    expect(stats.eightRailCount).toBe(0)
  })

  it('非八球玩法续杆也会跨杆累计 potRun', () => {
    const stats = emptyMatchStats()
    let prev = createNineBallGame('ai')
    const breakOutcome = shot({ pocketedIds: [1], headStringCrossBallIds: [1, 2, 3] })
    let next = applyNineBallShot(prev, breakOutcome)
    accumulateMatchStats(stats, prev, next, breakOutcome)
    prev = next
    next = applyNineBallShot(prev, shot({ firstContactId: 2, pocketedIds: [2] }))
    accumulateMatchStats(stats, prev, next, shot({ firstContactId: 2, pocketedIds: [2] }))
    expect(stats.potRun[0]).toBe(2)
    expect(stats.maxPotRun[0]).toBe(2)
  })

  it('斯诺克彩球复位仍计入有效进球与累计进球', () => {
    const stats = emptyMatchStats()
    const prev = { ...RULES.snooker.createGame('ai'), phase: 'play' as const, redsLeft: 14, colorOn: 21 }
    const outcome = { firstContactId: 21, railContact: false, railAfterContact: false, pocketedIds: [21] }
    const next = RULES.snooker.applyShot(prev, outcome)
    accumulateMatchStats(stats, prev, next, outcome)
    expect(next.spotPending).toContain(21)
    expect(stats.maxShotPots[0]).toBe(1)
    expect(stats.pottedCounts[0]).toBe(1)
    const record = buildMatchRecord(next, stats, { mode: 'ai' })
    expect(record.pocketedCounts).toEqual([1, 0])
  })

  it('双方击球统计互不混淆', () => {
    const stats = emptyMatchStats()
    let prev: GameState = { ...createGame('ai'), phase: 'play' }
    // 玩家 0 未进球（换手给玩家 1）
    let next = applyShot(prev, shot({ pocketedIds: [] }))
    accumulateMatchStats(stats, prev, next)
    // 玩家 1（AI）进球
    prev = next
    next = applyShot(prev, shot({ pocketedIds: [9] }))
    accumulateMatchStats(stats, prev, next)
    expect(stats.shots).toEqual([1, 1])
    expect(stats.maxStreak).toEqual([0, 1])
    expect(stats.potRun).toEqual([0, 1])
    expect(stats.fouls).toEqual([0, 0])
  })

  it('八球街机分:单杆得分记录为 +100/杆(仅展示,胜负仍按 Rack)', () => {
    const stats = emptyMatchStats()
    let prev = createGame('ai')
    let next = applyShot(prev, shot({ pocketedIds: [1] }))
    accumulateMatchStats(stats, prev, next)
    expect(stats.bestShotScore[0]).toBe(100)
    prev = next
    next = applyShot(prev, shot({ pocketedIds: [2] })) // 连杆 ×2:单杆 100+50
    accumulateMatchStats(stats, prev, next)
    expect(stats.bestShotScore[0]).toBe(150)
  })

  it('白球落袋：cuePocketed 累计', () => {
    const stats = emptyMatchStats()
    const prev = createGame('ai')
    const next = applyShot(prev, shot({ pocketedIds: [0, 1] })) // 白球与 1 号同进（犯规）
    accumulateMatchStats(stats, prev, next, shot({ pocketedIds: [0, 1] }))
    expect(stats.cuePocketed[0]).toBe(1)
  })

  it('开球进球数：breakPottedCount 累计', () => {
    const stats = emptyMatchStats()
    const prev = createGame('ai')
    const next = applyShot(prev, shot({ pocketedIds: [1, 2] }))
    accumulateMatchStats(stats, prev, next)
    expect(stats.breakPottedCount).toBe(2)
  })

  it('开球 8 号进袋重摆：breakPottedCount 计 1', () => {
    const stats = emptyMatchStats()
    const prev = createGame('ai')
    const next = applyShot(prev, shot({ pocketedIds: [8] }))
    accumulateMatchStats(stats, prev, next)
    expect(stats.breakPottedCount).toBe(1)
  })

  it('单杆最大进球与进球杆数', () => {
    const stats = emptyMatchStats()
    let prev = createGame('ai')
    let next = applyShot(prev, shot({ pocketedIds: [1, 2] })) // 一杆双响
    accumulateMatchStats(stats, prev, next)
    expect(stats.maxShotPots[0]).toBe(2)
    expect(stats.potShots[0]).toBe(1)
    prev = next
    next = applyShot(prev, shot({ pocketedIds: [] })) // 未进球换手
    accumulateMatchStats(stats, prev, next)
    expect(stats.potShots[0]).toBe(1)
  })

  it('8 号进袋方式：袋口索引与翻袋标记', () => {
    const stats = emptyMatchStats()
    const prev = createGame('ai')
    const next = applyShot(prev, shot({ pocketedIds: [8], pocketedPockets: { 8: 3 }, railContactBallIds: [8, 5] }))
    accumulateMatchStats(stats, prev, next, shot({ pocketedIds: [8], pocketedPockets: { 8: 3 }, railContactBallIds: [8, 5] }))
    expect(stats.eightPocketIdx).toBe(3)
    expect(stats.eightViaRail).toBe(true)
  })

  it('8 号直射进袋：eightViaRail 为 false', () => {
    const stats = emptyMatchStats()
    const prev = createGame('ai')
    const next = applyShot(prev, shot({ pocketedIds: [8], pocketedPockets: { 8: 0 } }))
    accumulateMatchStats(stats, prev, next, shot({ pocketedIds: [8], pocketedPockets: { 8: 0 } }))
    expect(stats.eightPocketIdx).toBe(0)
    expect(stats.eightViaRail).toBe(false)
  })

  it('8 号碰 2 库进袋：eightRailCount 记录', () => {
    const stats = emptyMatchStats()
    const prev = createGame('ai')
    const next = applyShot(prev, shot({ pocketedIds: [8], pocketedPockets: { 8: 0 } }))
    accumulateMatchStats(stats, prev, next, shot({ pocketedIds: [8], pocketedPockets: { 8: 0 }, railContactBallIds: [8], railContactCounts: { 8: 2 } }))
    expect(stats.eightRailCount).toBe(2)
    expect(stats.eightViaRail).toBe(true)
  })

  it('多库反弹：进袋球的最大碰库次数记录到 maxRailBeforePot', () => {
    const stats = emptyMatchStats()
    const prev = createGame('ai')
    const next = applyShot(prev, shot({ pocketedIds: [1] }))
    accumulateMatchStats(stats, prev, next, shot({ pocketedIds: [1], railContactCounts: { 1: 3 } }))
    expect(stats.maxRailBeforePot).toBe(3)
  })

  it('buildMatchRecord 透传碰库统计与 onlineRole', () => {
    const stats = emptyMatchStats()
    stats.eightRailCount = 2
    stats.maxRailBeforePot = 3
    const over: GameState = { ...createGame('online'), phase: 'game-over', winner: 1, scores: [0, 0], message: 'x' }
    const record = buildMatchRecord(over, stats, { mode: 'pvp' }, '2026-08-14 10:00', 'guest')
    expect(record.eightRailCount).toBe(2)
    expect(record.maxRailBeforePot).toBe(3)
    expect(record.onlineRole).toBe('guest')
  })

  it('翻盘记录:八球街机分反映领先差(仅展示,胜负仍按 Rack)', () => {
    const stats = emptyMatchStats()
    let prev = createGame('ai')
    // 玩家 0 犯规(-50)→ 玩家 1 连进两杆(+100、+100+50 连杆)→ 换手 →
    // 玩家 0 进球追分——minLead/maxLead 按街机分差值记录
    let next = applyShot(prev, shot({ firstContactId: null }))
    accumulateMatchStats(stats, prev, next)
    prev = next
    next = applyShot(prev, shot({ firstContactId: 9, pocketedIds: [9] }))
    accumulateMatchStats(stats, prev, next)
    prev = next
    next = applyShot(prev, shot({ firstContactId: 10, pocketedIds: [10] }))
    accumulateMatchStats(stats, prev, next)
    prev = next
    next = applyShot(prev, shot({ firstContactId: 10 })) // 玩家 1 未进球，换手回玩家 0
    accumulateMatchStats(stats, prev, next)
    prev = next
    next = applyShot(prev, shot({ firstContactId: 1, pocketedIds: [1] })) // 玩家 0 进球
    accumulateMatchStats(stats, prev, next)
    // 玩家 0(击球时):0 → 犯规扣分触底 0 → 进球追分 −150(对 250):minLead=−150
    // 玩家 1(击球时):0 → +100 → +250(连杆):minLead=0, maxLead=250
    expect(stats.minLead).toEqual([-150, 0])
    expect(stats.maxLead).toEqual([0, 250])
    expect(stats.fouls).toEqual([1, 0])
  })
})

describe('buildMatchRecord', () => {
  it('构建完整对局记录（含日期与胜负）', () => {
    // 玩家 0（全色）清台获胜：pocketed 含全部 7 颗全色球（八球无分，scores 恒为 [0,0]）
    const stats = emptyMatchStats()
    const over: GameState = {
      ...createGame('ai'),
      phase: 'game-over', winner: 0, scores: [0, 0], message: '获胜',
      groups: ['solid', 'stripe'],
      pocketed: [1, 2, 3, 4, 5, 6, 7]
    }
    const record = buildMatchRecord(over, stats, { mode: 'ai', difficulty: 'hard' }, '2026-08-13 16:52')
    expect(record.date).toBe('2026-08-13 16:52')
    expect(record.mode).toBe('ai')
    expect(record.difficulty).toBe('hard')
    expect(record.winner).toBe(0)
    expect(record.scores).toEqual([0, 0])
    expect(record.pocketedCounts).toEqual([7, 0])
  })

  it('PvP 模式 difficulty 为 null', () => {
    const over: GameState = { ...createGame('pvp'), phase: 'game-over', winner: 1, scores: [0, 0], message: 'x' }
    const record = buildMatchRecord(over, emptyMatchStats(), { mode: 'pvp' }, '2026-08-13 16:52')
    expect(record.mode).toBe('pvp')
    expect(record.difficulty).toBeNull()
  })
})

describe('rule 字段与旧存档兼容', () => {
  it('对局记录携带玩法 rule', () => {
    const state = RULES.nineball.createGame('ai')
    const rec = buildMatchRecord({ ...state, phase: 'game-over', winner: 0 }, emptyMatchStats(), { mode: 'ai', rule: 'nineball' })
    expect(rec.rule).toBe('nineball')
  })

  it('旧存档缺 rule 字段回退 eightball', () => {
    // 旧存档形状：rule 缺失（normalizeRecord 入参声明 rule 可选，无需强转）
    const rec = { ...baseRecord, rule: undefined }
    expect(normalizeRecord(rec).rule).toBe('eightball')
  })

  it('九球局末 buildMatchRecord 不崩溃并产出正确记录（Task 8 崩溃路径回归锁定）', () => {
    // 崩溃路径：九球状态无 groups 字段——Task 8 前 buildMatchRecord 在局末读 state.groups 崩溃。
    // 真实规则流转到 game-over（开球直接进 9 号即胜），统计累计 + 记录构建全链路
    const stats = emptyMatchStats()
    const prev = RULES.nineball.createGame('ai')
    const next = RULES.nineball.applyShot(prev, { firstContactId: 1, railContact: true, railAfterContact: true,
      pocketedIds: [9], headStringCrossBallIds: [1, 2] })
    expect(next.phase).toBe('game-over')
    expect(next.winner).toBe(0)
    accumulateMatchStats(stats, prev, next)
    const rec = buildMatchRecord(next, stats, { mode: 'ai' })
    expect(rec.rule).toBe('nineball')
    expect(rec.winner).toBe(0)
    expect(rec.scores).toEqual([9, 0]) // 九球进 9 号获胜杆照记分(仅展示,Rack 胜负制)
    // 非八球按击球方累计有效进球，不再因缺少花色归属而丢失终身进球统计。
    expect(rec.pocketedCounts).toEqual([1, 0])
  })
})
