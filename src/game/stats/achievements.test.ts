import { describe, expect, it } from 'vitest'
import { evaluateAchievements, ACHIEVEMENTS } from './achievements'
import type { MatchRecord } from './match'
import type { Totals } from './storage'

const base = (over: Partial<MatchRecord>): MatchRecord => ({
  date: '2026-08-13 16:52',
  mode: 'ai',
  difficulty: 'medium',
  winner: 0,
  scores: [300, 100],
  pocketedCounts: [4, 2],
  fouls: [0, 1],
  maxStreak: [1, 2],
  shots: 8,
  breakPotted: false,
  breakEight: false,
  maxPotRun: [1, 2],
  minLead: [-50, 0],
  maxLead: [0, 0],
  shotsByPlayer: [4, 0],
  bestShotScore: [100, 0],
  cuePocketed: [0, 0],
  breakPottedCount: 0,
  maxShotPots: [1, 1],
  potShots: [3, 0],
  eightPocketIdx: -1,
  eightViaRail: false,
  ...over
})

const totals = (over: Partial<Totals> = {}): Totals => ({
  games: 0, wins: 0, aiWins: 0, currentWinStreak: 0, bestWinStreak: 0,
  ...over
} as Totals)

const ids = (record: MatchRecord, t: Totals, unlocked: string[] = []): string[] =>
  evaluateAchievements(record, t, new Set(unlocked))

describe('成就定义', () => {
  it('34 个成就，id 唯一', () => {
    expect(ACHIEVEMENTS.length).toBe(34)
    expect(new Set(ACHIEVEMENTS.map((a) => a.id)).size).toBe(34)
  })
})

describe('evaluateAchievements 生涯类', () => {
  it('首战：完成第 1 局', () => {
    expect(ids(base({}), totals({ games: 1 }))).toContain('first-game')
    expect(ids(base({}), totals({ games: 2 }), ['first-game'])).not.toContain('first-game')
  })

  it('首胜：赢得第 1 局', () => {
    expect(ids(base({ winner: 0 }), totals({ wins: 1 }))).toContain('first-win')
    // 输局不解锁
    expect(ids(base({ winner: 1 }), totals({ wins: 1 }))).not.toContain('first-win')
  })

  it('常胜将军：累计胜 10 局', () => {
    expect(ids(base({ winner: 0 }), totals({ wins: 9 }))).not.toContain('veteran')
    expect(ids(base({ winner: 0 }), totals({ wins: 10 }))).toContain('veteran')
  })

  it('百战老兵：累计完成 50 局', () => {
    expect(ids(base({}), totals({ games: 49 }))).not.toContain('marathoner')
    expect(ids(base({}), totals({ games: 50 }))).toContain('marathoner')
  })

  it('双人霸主：双人模式获胜', () => {
    expect(ids(base({ mode: 'pvp', difficulty: null }), totals())).toContain('pvp-king')
    expect(ids(base({ mode: 'ai' }), totals())).not.toContain('pvp-king')
    expect(ids(base({ mode: 'pvp', difficulty: null, winner: 1 }), totals())).not.toContain('pvp-king')
  })

  it('连胜传说：跨局连胜 ≥3', () => {
    expect(ids(base({}), totals({ bestWinStreak: 2 }))).not.toContain('streak-3')
    expect(ids(base({}), totals({ bestWinStreak: 3 }))).toContain('streak-3')
  })

  it('AI 屠夫：累计击败 AI ≥20 次', () => {
    expect(ids(base({ mode: 'ai' }), totals({ aiWins: 19 }))).not.toContain('ai-slayer-20')
    expect(ids(base({ mode: 'ai' }), totals({ aiWins: 20 }))).toContain('ai-slayer-20')
  })
})

describe('evaluateAchievements 对局技巧类', () => {
  it('开球见血：开球直接进球', () => {
    expect(ids(base({ breakPotted: true }), totals())).toContain('break-pot')
    expect(ids(base({ breakPotted: false }), totals())).not.toContain('break-pot')
  })

  it('开球绝杀：开球直接进 8 号', () => {
    expect(ids(base({ breakEight: true }), totals())).toContain('break-eight')
  })

  it('一杆三连：单局连杆 ≥3', () => {
    expect(ids(base({ maxStreak: [3, 0] }), totals())).toContain('triple')
    expect(ids(base({ maxStreak: [2, 2] }), totals())).not.toContain('triple')
  })

  it('完美清台：连续得分杆内进满 7 颗己方球', () => {
    expect(ids(base({ maxPotRun: [7, 0] }), totals())).toContain('clear-table')
    expect(ids(base({ maxPotRun: [6, 0] }), totals())).not.toContain('clear-table')
  })

  it('零犯获胜：玩家 0 获胜且无犯规', () => {
    expect(ids(base({ winner: 0, fouls: [0, 2] }), totals())).toContain('clean-win')
    expect(ids(base({ winner: 0, fouls: [1, 0] }), totals())).not.toContain('clean-win')
    expect(ids(base({ winner: 1, fouls: [0, 0] }), totals())).not.toContain('clean-win')
  })

  it('闪电终结：≤10 杆获胜', () => {
    expect(ids(base({ shots: 11 }), totals())).not.toContain('lightning')
    expect(ids(base({ shots: 10 }), totals())).toContain('lightning')
    expect(ids(base({ shots: 8, winner: 1 }), totals())).not.toContain('lightning')
  })

  it('极速传说：≤6 杆获胜', () => {
    expect(ids(base({ shots: 7 }), totals())).not.toContain('rocket')
    expect(ids(base({ shots: 6 }), totals())).toContain('rocket')
  })

  it('拉锯战之王：≥30 杆获胜', () => {
    expect(ids(base({ shots: 29 }), totals())).not.toContain('tug-war')
    expect(ids(base({ shots: 30 }), totals())).toContain('tug-war')
    expect(ids(base({ shots: 40, winner: 1 }), totals())).not.toContain('tug-war')
  })

  it('步步为营：每杆都进球并获胜', () => {
    expect(ids(base({ shots: 4, shotsByPlayer: [4, 0], potShots: [4, 0] }), totals())).toContain('every-shot')
    expect(ids(base({ shots: 4, shotsByPlayer: [4, 0], potShots: [3, 0] }), totals())).not.toContain('every-shot')
    expect(ids(base({ shots: 4, shotsByPlayer: [4, 0], potShots: [4, 0], winner: 1 }), totals())).not.toContain('every-shot')
  })

  it('一杆双响：单杆连进 2 球', () => {
    expect(ids(base({ maxShotPots: [1, 2] }), totals())).toContain('double-pot')
    expect(ids(base({ maxShotPots: [1, 1] }), totals())).not.toContain('double-pot')
  })

  it('一杆三响：单杆连进 3 球', () => {
    expect(ids(base({ maxShotPots: [3, 0] }), totals())).toContain('triple-pot')
    expect(ids(base({ maxShotPots: [2, 0] }), totals())).not.toContain('triple-pot')
  })

  it('开球双响：开球直接进 2 球', () => {
    expect(ids(base({ breakPottedCount: 1 }), totals())).not.toContain('break-duo')
    expect(ids(base({ breakPottedCount: 2 }), totals())).toContain('break-duo')
  })

  it('开球帽子戏法：开球直接进 3 球', () => {
    expect(ids(base({ breakPottedCount: 2 }), totals())).not.toContain('break-hattrick')
    expect(ids(base({ breakPottedCount: 3 }), totals())).toContain('break-hattrick')
  })

  it('翻袋绝杀：8 号翻袋进袋获胜', () => {
    expect(ids(base({ eightViaRail: true }), totals())).toContain('bank-eight')
    expect(ids(base({ eightViaRail: false }), totals())).not.toContain('bank-eight')
    expect(ids(base({ eightViaRail: true, winner: 1 }), totals())).not.toContain('bank-eight')
  })

  it('中袋绝杀：8 号进中袋获胜', () => {
    expect(ids(base({ eightPocketIdx: 4 }), totals())).toContain('side-eight')
    expect(ids(base({ eightPocketIdx: 5 }), totals())).toContain('side-eight')
    expect(ids(base({ eightPocketIdx: 0 }), totals())).not.toContain('side-eight')
    expect(ids(base({ eightPocketIdx: 4, winner: 1 }), totals())).not.toContain('side-eight')
  })
})

describe('evaluateAchievements 高分与 AI 类', () => {
  it('千分俱乐部：玩家 0 单局 ≥1000 分', () => {
    expect(ids(base({ scores: [999, 0] }), totals())).not.toContain('grand')
    expect(ids(base({ scores: [1000, 0] }), totals())).toContain('grand')
  })

  it('翻盘之王：玩家 0 曾落后 ≥200 后获胜', () => {
    expect(ids(base({ winner: 0, minLead: [-150, 0] }), totals())).not.toContain('comeback')
    expect(ids(base({ winner: 0, minLead: [-200, 0] }), totals())).toContain('comeback')
    // 未获胜不解锁
    expect(ids(base({ winner: 1, minLead: [-300, 0] }), totals())).not.toContain('comeback')
  })

  it('高难度挑战：困难 AI 获胜', () => {
    expect(ids(base({ mode: 'ai', difficulty: 'hard', winner: 0 }), totals())).toContain('hard-win')
    expect(ids(base({ mode: 'ai', difficulty: 'medium', winner: 0 }), totals())).not.toContain('hard-win')
    expect(ids(base({ mode: 'ai', difficulty: 'hard', winner: 1 }), totals())).not.toContain('hard-win')
    expect(ids(base({ mode: 'pvp', difficulty: null, winner: 0 }), totals())).not.toContain('hard-win')
  })

  it('AI 克星：累计击败 AI 5 次', () => {
    expect(ids(base({ mode: 'ai', winner: 0 }), totals({ aiWins: 4 }))).not.toContain('ai-slayer')
    expect(ids(base({ mode: 'ai', winner: 0 }), totals({ aiWins: 5 }))).toContain('ai-slayer')
  })

  it('先声夺人：开球进球且获胜', () => {
    expect(ids(base({ breakPotted: true }), totals())).toContain('headstart')
    expect(ids(base({ breakPotted: false }), totals())).not.toContain('headstart')
    expect(ids(base({ breakPotted: true, winner: 1 }), totals())).not.toContain('headstart')
  })

  it('铁壁防守：领先 ≥300 分获胜', () => {
    expect(ids(base({ maxLead: [299, 0] }), totals())).not.toContain('iron-wall')
    expect(ids(base({ maxLead: [300, 0] }), totals())).toContain('iron-wall')
  })

  it('逆转狂潮：落后 ≥300 分翻盘获胜', () => {
    expect(ids(base({ minLead: [-299, 0] }), totals())).not.toContain('epic-comeback')
    expect(ids(base({ minLead: [-300, 0] }), totals())).toContain('epic-comeback')
    expect(ids(base({ minLead: [-400, 0], winner: 1 }), totals())).not.toContain('epic-comeback')
  })

  it('梅开二度：单杆得分 ≥200', () => {
    expect(ids(base({ bestShotScore: [199, 0] }), totals())).not.toContain('brace')
    expect(ids(base({ bestShotScore: [200, 0] }), totals())).toContain('brace')
  })

  it('单杆三百：单杆得分 ≥300', () => {
    expect(ids(base({ bestShotScore: [299, 0] }), totals())).not.toContain('ton-300')
    expect(ids(base({ bestShotScore: [300, 0] }), totals())).toContain('ton-300')
  })

  it('两千分俱乐部：玩家 0 单局 ≥2000 分', () => {
    expect(ids(base({ scores: [1999, 0] }), totals())).not.toContain('grand-2000')
    expect(ids(base({ scores: [2000, 0] }), totals())).toContain('grand-2000')
  })

  it('冰清玉洁：获胜且双方全场 0 犯规', () => {
    expect(ids(base({ winner: 0, fouls: [0, 0] }), totals())).toContain('pristine')
    expect(ids(base({ winner: 0, fouls: [0, 1] }), totals())).not.toContain('pristine')
    expect(ids(base({ winner: 0, fouls: [1, 0] }), totals())).not.toContain('pristine')
  })

  it('白球永生：获胜且白球从未落袋', () => {
    expect(ids(base({ cuePocketed: [0, 2] }), totals())).toContain('moon-ball')
    expect(ids(base({ cuePocketed: [1, 0] }), totals())).not.toContain('moon-ball')
    expect(ids(base({ cuePocketed: [0, 0], winner: 1 }), totals())).not.toContain('moon-ball')
  })

  it('已解锁的成就不再重复返回', () => {
    const r = base({ breakPotted: true })
    expect(ids(r, totals(), ['break-pot'])).not.toContain('break-pot')
  })
})
