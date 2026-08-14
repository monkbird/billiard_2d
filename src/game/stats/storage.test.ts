import { afterEach, describe, expect, it } from 'vitest'
import { applyRecord, emptyStats, loadStats, saveStats } from './storage'
import type { MatchRecord } from './match'

const record = (over: Partial<MatchRecord>): MatchRecord => ({
  date: '2026-08-13 16:52',
  mode: 'ai',
  difficulty: 'medium',
  winner: 0,
  scores: [300, 100],
  pocketedCounts: [4, 2],
  fouls: [0, 1],
  maxStreak: [1, 2],
  shots: 8,
  shotsByPlayer: [4, 4],
  breakPotted: false,
  breakEight: false,
  maxPotRun: [1, 2],
  minLead: [-50, 0],
  maxLead: [0, 0],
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

describe('applyRecord', () => {
  it('追加记录并更新累计统计', () => {
    const { data } = applyRecord(emptyStats(), record({}))
    expect(data.records.length).toBe(1)
    expect(data.records[0].date).toBe('2026-08-13 16:52')
    expect(data.totals).toEqual({ games: 1, wins: 1, aiWins: 1, currentWinStreak: 1, bestWinStreak: 1, totalPots: 6, pvpGames: 0, pvpWins: 0, onlineGames: 0, onlineWins: 0 })
  })

  it('输局不记胜场与 AI 胜场', () => {
    const { data } = applyRecord(emptyStats(), record({ winner: 1, scores: [0, 300] }))
    expect(data.totals).toEqual({ games: 1, wins: 0, aiWins: 0, currentWinStreak: 0, bestWinStreak: 0, totalPots: 6, pvpGames: 0, pvpWins: 0, onlineGames: 0, onlineWins: 0 })
  })

  it('PvP 获胜计胜场不计 AI 胜场', () => {
    const { data } = applyRecord(emptyStats(), record({ mode: 'pvp', difficulty: null }))
    expect(data.totals).toEqual({ games: 1, wins: 1, aiWins: 0, currentWinStreak: 1, bestWinStreak: 1, totalPots: 6, pvpGames: 1, pvpWins: 1, onlineGames: 0, onlineWins: 0 })
  })

  it('最高分只更新更高的玩家分数', () => {
    let { data } = applyRecord(emptyStats(), record({ scores: [300, 0] }))
    expect(data.best).toEqual({ score: 300, date: '2026-08-13 16:52', mode: 'ai', difficulty: 'medium', winner: 0 })
    const r2 = applyRecord(data, record({ date: '2026-08-14 10:00', scores: [250, 0] }))
    expect(r2.data.best?.score).toBe(300) // 不降级
    const r3 = applyRecord(data, record({ date: '2026-08-14 11:00', scores: [500, 0] }))
    expect(r3.data.best?.score).toBe(500)
    expect(r3.data.best?.date).toBe('2026-08-14 11:00')
  })

  it('连胜累计：连续获胜 current/best 同步增长', () => {
    let { data } = applyRecord(emptyStats(), record({ winner: 0 }))
    expect(data.totals.currentWinStreak).toBe(1)
    expect(data.totals.bestWinStreak).toBe(1)
    const r2 = applyRecord(data, record({ winner: 0 }))
    expect(r2.data.totals.currentWinStreak).toBe(2)
    expect(r2.data.totals.bestWinStreak).toBe(2)
    const r3 = applyRecord(r2.data, record({ winner: 0 }))
    expect(r3.data.totals.currentWinStreak).toBe(3)
    expect(r3.data.totals.bestWinStreak).toBe(3)
  })

  it('输局打断连胜，best 保留历史峰值', () => {
    let { data } = applyRecord(emptyStats(), record({ winner: 0 }))
    let r2 = applyRecord(data, record({ winner: 0 })) // best=2
    r2 = applyRecord(r2.data, record({ winner: 1 }))  // 输局打断
    expect(r2.data.totals.currentWinStreak).toBe(0)
    expect(r2.data.totals.bestWinStreak).toBe(2)
    const r3 = applyRecord(r2.data, record({ winner: 0 })) // 重新起步
    expect(r3.data.totals.currentWinStreak).toBe(1)
    expect(r3.data.totals.bestWinStreak).toBe(2)
  })

  it('跨局累计：总进球数、双人局/胜、联机局/胜（含 guest 视角）', () => {
    let { data } = applyRecord(emptyStats(), record({ pocketedCounts: [4, 2] }))
    expect(data.totals.totalPots).toBe(6)
    // 双人模式：赢 1 局计 pvpGames+pvpWins
    let r = applyRecord(data, record({ mode: 'pvp', difficulty: null, winner: 0 }))
    expect(r.data.totals.pvpGames).toBe(1)
    expect(r.data.totals.pvpWins).toBe(1)
    // 联机（落库 mode 已转 pvp + onlineRole 标记）：guest 视角获胜（winner=1 + onlineRole guest）计 onlineGames+onlineWins，不计 pvp
    r = applyRecord(r.data, record({ mode: 'pvp', difficulty: null, winner: 1, onlineRole: 'guest' }))
    expect(r.data.totals.onlineGames).toBe(1)
    expect(r.data.totals.onlineWins).toBe(1)
    expect(r.data.totals.pvpGames).toBe(1)
    // 联机 host 输局：onlineGames 增、onlineWins 不增
    r = applyRecord(r.data, record({ mode: 'pvp', difficulty: null, winner: 1, onlineRole: 'host' }))
    expect(r.data.totals.onlineGames).toBe(2)
    expect(r.data.totals.onlineWins).toBe(1)
    // 普通 ai 局不计 pvp/online
    r = applyRecord(r.data, record({}))
    expect(r.data.totals.pvpGames).toBe(1)
    expect(r.data.totals.onlineGames).toBe(2)
    expect(r.data.totals.totalPots).toBe(30) // 5 局 × 每局 6 球
  })

  it('记录上限 200 条', () => {
    let data = emptyStats()
    for (let i = 0; i < 205; i++) {
      const r = applyRecord(data, record({ date: `d${i}` }))
      data = r.data
    }
    expect(data.records.length).toBe(200)
    expect(data.records[0].date).toBe('d204')
    expect(data.totals.games).toBe(205)
  })

  it('解锁新成就并记录时间，已解锁不重复', () => {
    const { data, newAchievements } = applyRecord(emptyStats(), record({ breakPotted: true }), '2026-08-13 16:52')
    const ids = newAchievements.map((a) => a.id)
    expect(ids).toContain('break-pot')
    expect(data.achievements['break-pot']).toBe('2026-08-13 16:52')
    // 同一成就再次达成不再解锁
    const r2 = applyRecord(data, record({ breakPotted: true }), '2026-08-14 10:00')
    expect(r2.newAchievements.map((a) => a.id)).not.toContain('break-pot')
  })

  it('成就解锁携带名称与图标', () => {
    const { newAchievements } = applyRecord(emptyStats(), record({ breakPotted: true }))
    expect(newAchievements).toContainEqual(
      expect.objectContaining({ id: 'break-pot', name: '开球见血', icon: '🎯' })
    )
  })
})

describe('loadStats / saveStats', () => {
  afterEach(() => {
    delete (globalThis as { localStorage?: unknown }).localStorage
  })

  it('无数据时返回空统计', () => {
    const store = new Map<string, string>()
    ;(globalThis as { localStorage: unknown }).localStorage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v)
    }
    expect(loadStats()).toEqual(emptyStats())
  })

  it('保存后能读回', () => {
    const store = new Map<string, string>()
    ;(globalThis as { localStorage: unknown }).localStorage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v)
    }
    const { data } = applyRecord(emptyStats(), record({ breakPotted: true }))
    saveStats(data)
    const loaded = loadStats()
    expect(loaded.records.length).toBe(1)
    expect(loaded.totals.games).toBe(1)
    expect(loaded.achievements['break-pot']).toBeTruthy()
  })

  it('损坏数据容错回退空统计', () => {
    ;(globalThis as { localStorage: unknown }).localStorage = {
      getItem: () => '{broken json!!!',
      setItem: () => {}
    }
    expect(loadStats()).toEqual(emptyStats())
  })

  it('localStorage 不可用时静默失败', () => {
    delete (globalThis as { localStorage?: unknown }).localStorage
    expect(loadStats()).toEqual(emptyStats())
    saveStats(emptyStats()) // 不抛异常
  })
})
