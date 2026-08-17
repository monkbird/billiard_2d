import { describe, expect, it } from 'vitest'
import { evaluateAchievements, ACHIEVEMENTS, achievementGroup } from './achievements'
import type { MatchRecord } from './match'
import type { Totals } from './storage'

const base = (over: Partial<MatchRecord>): MatchRecord => ({
  rule: 'eightball',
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
  eightRailCount: 0,
  maxRailBeforePot: 0,
  ...over
})

const totals = (over: Partial<Totals> = {}): Totals => ({
  games: 0, wins: 0, aiWins: 0, currentWinStreak: 0, bestWinStreak: 0,
  ...over
} as Totals)

const ids = (record: MatchRecord, t: Totals, unlocked: string[] = []): string[] =>
  evaluateAchievements(record, t, new Set(unlocked))

describe('成就定义', () => {
  it('66 个成就，id 唯一', () => {
    expect(ACHIEVEMENTS.length).toBe(66)
    expect(new Set(ACHIEVEMENTS.map((a) => a.id)).size).toBe(66)
  })

  it('所有数值阶梯成就已归档到组', () => {
    const tiered = [
      'grand', 'grand-2000', 'grand-3000', 'grand-4000', 'grand-5000',
      'brace', 'ton-300', 'ton-400', 'ton-500',
      'double-pot', 'triple-pot', 'quad-pot', 'quint-pot',
      'triple', 'streak-5', 'streak-6', 'streak-7',
      'break-pot', 'break-duo', 'break-hattrick', 'break-quad', 'break-eight',
      'first-win', 'veteran', 'marshal', 'marshal-50',
      'ai-slayer', 'ai-slayer-20', 'ai-terminator',
      'comeback', 'epic-comeback', 'abyss', 'abyss-800',
      'iron-wall', 'crush', 'crush-800',
      'bank-eight', 'side-eight', 'corner-eight', 'double-bank',
      'lightning', 'rocket', 'blitz', 'tug-war',
      'pvp-king', 'pvp-duel', 'pvp-ace', 'pvp-grand',
      'online-novice', 'online-ace', 'online-master',
      'first-game', 'marathoner', 'iron-100',
      'pot-century', 'pot-1000'
    ]
    for (const id of tiered) {
      expect(achievementGroup(id), id).toBeTruthy()
    }
  })

  it('同一组内的成就属于同一分类（不跨 cat）', () => {
    const groups = new Map<string, Set<string>>()
    for (const a of ACHIEVEMENTS) {
      const g = achievementGroup(a.id)
      if (!g) continue
      if (!groups.has(g)) groups.set(g, new Set())
      groups.get(g)!.add(a.cat)
    }
    for (const [g, cats] of groups) {
      expect(cats.size, g).toBe(1)
    }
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

  it('零封：获胜且对方一球未进', () => {
    expect(ids(base({ pocketedCounts: [7, 0] }), totals())).toContain('shutout')
    expect(ids(base({ pocketedCounts: [5, 2] }), totals())).not.toContain('shutout')
    expect(ids(base({ pocketedCounts: [0, 7], winner: 1 }), totals())).toContain('shutout')
  })

  it('一杆四响：单杆连进 4 球', () => {
    expect(ids(base({ maxShotPots: [4, 0] }), totals())).toContain('quad-pot')
    expect(ids(base({ maxShotPots: [3, 0] }), totals())).not.toContain('quad-pot')
  })

  it('五连鞭 / 七连鞭：单局连击 5 / 7', () => {
    expect(ids(base({ maxStreak: [4, 0] }), totals())).not.toContain('streak-5')
    expect(ids(base({ maxStreak: [5, 0] }), totals())).toContain('streak-5')
    expect(ids(base({ maxStreak: [6, 0] }), totals())).not.toContain('streak-7')
    expect(ids(base({ maxStreak: [7, 0] }), totals())).toContain('streak-7')
  })

  it('角袋绝杀：8 号进角袋获胜', () => {
    expect(ids(base({ eightPocketIdx: 0 }), totals())).toContain('corner-eight')
    expect(ids(base({ eightPocketIdx: 3 }), totals())).toContain('corner-eight')
    expect(ids(base({ eightPocketIdx: 4 }), totals())).not.toContain('corner-eight')
    expect(ids(base({ eightPocketIdx: 0, winner: 1 }), totals())).not.toContain('corner-eight')
  })

  it('双库绝杀：8 号碰 2 库进袋获胜', () => {
    expect(ids(base({ eightRailCount: 1 }), totals())).not.toContain('double-bank')
    expect(ids(base({ eightRailCount: 2 }), totals())).toContain('double-bank')
    expect(ids(base({ eightRailCount: 2, winner: 1 }), totals())).not.toContain('double-bank')
  })

  it('三库奇兵：任一球碰 3 库后进袋', () => {
    expect(ids(base({ maxRailBeforePot: 2 }), totals())).not.toContain('triple-bank')
    expect(ids(base({ maxRailBeforePot: 3 }), totals())).toContain('triple-bank')
  })

  it('单杆四百：单杆得分 ≥400', () => {
    expect(ids(base({ bestShotScore: [399, 0] }), totals())).not.toContain('ton-400')
    expect(ids(base({ bestShotScore: [400, 0] }), totals())).toContain('ton-400')
  })

  it('三千分俱乐部：单局 ≥3000 分', () => {
    expect(ids(base({ scores: [2999, 0] }), totals())).not.toContain('grand-3000')
    expect(ids(base({ scores: [3000, 0] }), totals())).toContain('grand-3000')
  })

  it('绝对碾压：领先 ≥500 分获胜', () => {
    expect(ids(base({ maxLead: [499, 0] }), totals())).not.toContain('crush')
    expect(ids(base({ maxLead: [500, 0] }), totals())).toContain('crush')
  })

  it('深渊归来：落后 ≥500 分翻盘获胜', () => {
    expect(ids(base({ minLead: [-499, 0] }), totals())).not.toContain('abyss')
    expect(ids(base({ minLead: [-500, 0] }), totals())).toContain('abyss')
    expect(ids(base({ minLead: [-600, 0], winner: 1 }), totals())).not.toContain('abyss')
  })

  it('常胜元帅：累计获胜 25 局', () => {
    expect(ids(base({ winner: 0 }), totals({ wins: 24 }))).not.toContain('marshal')
    expect(ids(base({ winner: 0 }), totals({ wins: 25 }))).toContain('marshal')
  })

  it('网络新秀：完成一局联机', () => {
    expect(ids(base({}), totals({ onlineGames: 0 }))).not.toContain('online-novice')
    expect(ids(base({}), totals({ onlineGames: 1 }))).toContain('online-novice')
  })

  it('网战胜手：联机本机获胜 3 局', () => {
    // 联机记录落库 mode 已转 pvp，onlineRole 标记联机；guest 视角（winner=1 + onlineRole guest）也计本机胜
    expect(ids(base({ difficulty: null, winner: 0, onlineRole: 'host' }), totals({ onlineWins: 2 }))).not.toContain('online-ace')
    expect(ids(base({ difficulty: null, winner: 0, onlineRole: 'host' }), totals({ onlineWins: 3 }))).toContain('online-ace')
    expect(ids(base({ difficulty: null, winner: 1, onlineRole: 'guest' }), totals({ onlineWins: 3 }))).toContain('online-ace')
    // host 输局（winner=1 且 host）不计本机胜；guest 输局（winner=0 即 host 赢）也不计
    //（旧实现把 guest 视角 winner=0 误解锁联机胜场成就）；无 onlineRole 的纯 pvp 不计联机
    expect(ids(base({ difficulty: null, winner: 1, onlineRole: 'host' }), totals({ onlineWins: 3 }))).not.toContain('online-ace')
    expect(ids(base({ difficulty: null, winner: 0, onlineRole: 'guest' }), totals({ onlineWins: 3 }))).not.toContain('online-ace')
    expect(ids(base({ winner: 0 }), totals({ onlineWins: 3 }))).not.toContain('online-ace')
  })

  it('同屏对决：完成一局双人模式', () => {
    expect(ids(base({}), totals({ pvpGames: 0 }))).not.toContain('pvp-duel')
    expect(ids(base({}), totals({ pvpGames: 1 }))).toContain('pvp-duel')
  })

  it('同屏霸主：双人模式获胜 5 局', () => {
    expect(ids(base({ mode: 'pvp', difficulty: null, winner: 0 }), totals({ pvpWins: 4 }))).not.toContain('pvp-ace')
    expect(ids(base({ mode: 'pvp', difficulty: null, winner: 0 }), totals({ pvpWins: 5 }))).toContain('pvp-ace')
  })

  it('百球大师 / 千球大师：累计打进 100 / 1000 球', () => {
    expect(ids(base({}), totals({ totalPots: 99 }))).not.toContain('pot-century')
    expect(ids(base({}), totals({ totalPots: 100 }))).toContain('pot-century')
    expect(ids(base({}), totals({ totalPots: 999 }))).not.toContain('pot-1000')
    expect(ids(base({}), totals({ totalPots: 1000 }))).toContain('pot-1000')
  })

  it('四千分 / 五千分俱乐部：单局 ≥4000 / ≥5000 分', () => {
    expect(ids(base({ scores: [3999, 0] }), totals())).not.toContain('grand-4000')
    expect(ids(base({ scores: [4000, 0] }), totals())).toContain('grand-4000')
    expect(ids(base({ scores: [4999, 0] }), totals())).not.toContain('grand-5000')
    expect(ids(base({ scores: [5000, 0] }), totals())).toContain('grand-5000')
  })

  it('单杆五百：单杆得分 ≥500', () => {
    expect(ids(base({ bestShotScore: [499, 0] }), totals())).not.toContain('ton-500')
    expect(ids(base({ bestShotScore: [500, 0] }), totals())).toContain('ton-500')
  })

  it('一杆五响：单杆连进 5 球', () => {
    expect(ids(base({ maxShotPots: [4, 0] }), totals())).not.toContain('quint-pot')
    expect(ids(base({ maxShotPots: [5, 0] }), totals())).toContain('quint-pot')
  })

  it('六连鞭：单局连击 6', () => {
    expect(ids(base({ maxStreak: [5, 0] }), totals())).not.toContain('streak-6')
    expect(ids(base({ maxStreak: [6, 0] }), totals())).toContain('streak-6')
  })

  it('开球大四喜：开球直接进 4 球', () => {
    expect(ids(base({ breakPottedCount: 3 }), totals())).not.toContain('break-quad')
    expect(ids(base({ breakPottedCount: 4 }), totals())).toContain('break-quad')
  })

  it('常胜大帅：累计获胜 50 局', () => {
    expect(ids(base({ winner: 0 }), totals({ wins: 49 }))).not.toContain('marshal-50')
    expect(ids(base({ winner: 0 }), totals({ wins: 50 }))).toContain('marshal-50')
  })

  it('AI 终结者：累计击败 AI 50 次', () => {
    expect(ids(base({ mode: 'ai' }), totals({ aiWins: 49 }))).not.toContain('ai-terminator')
    expect(ids(base({ mode: 'ai' }), totals({ aiWins: 50 }))).toContain('ai-terminator')
  })

  it('涅槃重生：落后 ≥800 分翻盘获胜', () => {
    expect(ids(base({ minLead: [-799, 0] }), totals())).not.toContain('abyss-800')
    expect(ids(base({ minLead: [-800, 0] }), totals())).toContain('abyss-800')
  })

  it('无敌压制：领先 ≥800 分获胜', () => {
    expect(ids(base({ maxLead: [799, 0] }), totals())).not.toContain('crush-800')
    expect(ids(base({ maxLead: [800, 0] }), totals())).toContain('crush-800')
  })

  it('电光石火：4 杆以内获胜', () => {
    expect(ids(base({ shots: 5 }), totals())).not.toContain('blitz')
    expect(ids(base({ shots: 4 }), totals())).toContain('blitz')
  })

  it('百战铁人：累计完成 100 局', () => {
    expect(ids(base({}), totals({ games: 99 }))).not.toContain('iron-100')
    expect(ids(base({}), totals({ games: 100 }))).toContain('iron-100')
  })

  it('同屏至尊：双人模式获胜 10 局', () => {
    expect(ids(base({ mode: 'pvp', difficulty: null, winner: 0 }), totals({ pvpWins: 9 }))).not.toContain('pvp-grand')
    expect(ids(base({ mode: 'pvp', difficulty: null, winner: 0 }), totals({ pvpWins: 10 }))).toContain('pvp-grand')
  })

  it('网络宗师：联机本机获胜 10 局', () => {
    expect(ids(base({ difficulty: null, winner: 0, onlineRole: 'host' }), totals({ onlineWins: 9 }))).not.toContain('online-master')
    expect(ids(base({ difficulty: null, winner: 0, onlineRole: 'host' }), totals({ onlineWins: 10 }))).toContain('online-master')
  })

  it('已解锁的成就不再重复返回', () => {
    const r = base({ breakPotted: true })
    expect(ids(r, totals(), ['break-pot'])).not.toContain('break-pot')
  })
})
