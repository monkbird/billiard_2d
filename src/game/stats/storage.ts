// 持久化存储：localStorage 读写（容错解析）+ 对局记录落库（更新累计/最高分/成就解锁）
import { normalizeRecord, ruleHasScore } from './match'
import type { MatchRecord } from './match'
import { ACHIEVEMENTS, evaluateAchievements } from './achievements'

const KEY = 'billiard2d.stats.v1'
const MAX_RECORDS = 200

export interface Totals {
  games: number      // 累计完成局数
  wins: number       // 本机累计胜场（同屏/AI 为玩家 1；联机 guest 为玩家 2）
  aiWins: number     // 累计击败 AI 局数
  currentWinStreak: number  // 当前连胜局数（输局归零）
  bestWinStreak: number     // 历史最长连胜
  totalPots: number  // 累计进球总数（双方合计）
  pvpGames: number   // 双人同屏模式累计局数
  pvpWins: number    // 双人同屏模式玩家 1 累计胜场
  onlineGames: number // 联机模式累计局数
  onlineWins: number  // 联机模式本机累计胜场（guest 视角 winner=1 也算胜）
}

export interface Best {
  score: number      // 玩家 1 单局最高分
  date: string
  mode: 'ai' | 'pvp'
  difficulty: 'easy' | 'medium' | 'hard' | null
  winner: 0 | 1 | null
}

export interface StatsData {
  records: MatchRecord[]
  achievements: Record<string, string> // 成就 id → 解锁时间
  best: Best | null
  totals: Totals
}

export function emptyStats(): StatsData {
  return {
    records: [],
    achievements: {},
    best: null,
    totals: { games: 0, wins: 0, aiWins: 0, currentWinStreak: 0, bestWinStreak: 0, totalPots: 0, pvpGames: 0, pvpWins: 0, onlineGames: 0, onlineWins: 0 }
  }
}

// localStorage 可能不可用（隐私模式/异常），任何失败都回退默认数据
export function loadStats(): StatsData {
  try {
    const raw = localStorage.getItem(KEY)
    if (!raw) return emptyStats()
    const parsed = JSON.parse(raw) as Partial<StatsData>
    const safeCount = (v: unknown): number => typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : 0
    const achievements = parsed.achievements && typeof parsed.achievements === 'object' && !Array.isArray(parsed.achievements)
      ? Object.fromEntries(Object.entries(parsed.achievements).filter(([, at]) => typeof at === 'string'))
      : {}
    const best = parsed.best && typeof parsed.best === 'object' &&
      typeof parsed.best.score === 'number' && Number.isFinite(parsed.best.score) &&
      typeof parsed.best.date === 'string' && (parsed.best.mode === 'ai' || parsed.best.mode === 'pvp')
      ? parsed.best : null
    return {
      // 旧存档（v1 仅八球）无 rule 字段：逐条 normalize 补齐缺省 eightball，保证筛选/展示不崩
      records: Array.isArray(parsed.records) ? parsed.records.map(normalizeRecord) : [],
      achievements,
      best,
      totals: {
        games: safeCount(parsed.totals?.games),
        wins: safeCount(parsed.totals?.wins),
        aiWins: safeCount(parsed.totals?.aiWins),
        currentWinStreak: safeCount(parsed.totals?.currentWinStreak),
        bestWinStreak: safeCount(parsed.totals?.bestWinStreak),
        totalPots: safeCount(parsed.totals?.totalPots),
        pvpGames: safeCount(parsed.totals?.pvpGames),
        pvpWins: safeCount(parsed.totals?.pvpWins),
        onlineGames: safeCount(parsed.totals?.onlineGames),
        onlineWins: safeCount(parsed.totals?.onlineWins)
      }
    }
  } catch {
    return emptyStats()
  }
}

export function saveStats(data: StatsData): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(data))
  } catch {
    // 存储失败不影响游戏
  }
}

export interface NewAchievement {
  id: string
  name: string
  icon: string
  unlockedAt: string
}

// 对局落库：追加记录 + 更新累计/最高分 + 判定新解锁成就（纯数据变换，可测）。
// now 可注入（测试用），默认本地时间字符串
export function applyRecord(
  data: StatsData,
  record: MatchRecord,
  now = new Date().toLocaleString('zh-CN', { hour12: false })
): { data: StatsData; newAchievements: NewAchievement[] } {
  // 联机记录落库时 mode 已转 pvp（stats 层只识别 ai/pvp），onlineRole 的存在即联机标记。
  // "本机获胜"：host 为玩家 0（winner=0 即本机赢），guest 为玩家 1（winner=1 即本机赢）。
  // 旧实现 guest 视角把 winner=0（host 赢、本机输）也计为本机胜——联机每局都会错记
  const isOnline = record.onlineRole !== undefined
  const myIdx = record.onlineRole === 'guest' ? 1 : 0
  const onlineWin = isOnline && record.winner === myIdx
  const localWin = record.winner === myIdx
  const currentWinStreak = localWin ? data.totals.currentWinStreak + 1 : 0
  const totals = {
    games: data.totals.games + 1,
    wins: data.totals.wins + (localWin ? 1 : 0),
    aiWins: data.totals.aiWins + (record.mode === 'ai' && record.winner === 0 ? 1 : 0),
    currentWinStreak,
    bestWinStreak: Math.max(data.totals.bestWinStreak, currentWinStreak),
    totalPots: data.totals.totalPots + record.pocketedCounts[0] + record.pocketedCounts[1],
    pvpGames: data.totals.pvpGames + (record.mode === 'pvp' && !isOnline ? 1 : 0),
    pvpWins: data.totals.pvpWins + (record.mode === 'pvp' && !isOnline && record.winner === 0 ? 1 : 0),
    onlineGames: data.totals.onlineGames + (isOnline ? 1 : 0),
    onlineWins: data.totals.onlineWins + (onlineWin ? 1 : 0)
  }
  // 成就判定用"含本局"的累计值
  const freshIds = evaluateAchievements(record, totals, new Set(Object.keys(data.achievements)))
  const achievements = { ...data.achievements }
  const newAchievements: NewAchievement[] = []
  const defs = new Map(ACHIEVEMENTS.map((a) => [a.id, a]))
  for (const id of freshIds) {
    achievements[id] = now
    const def = defs.get(id)
    if (def) newAchievements.push({ id, name: def.name, icon: def.icon, unlockedAt: now })
  }
  // 最高分：本机（人类玩家）单局分数——AI/pvp 人类为玩家 0，联机 guest 人类为玩家 1；
  // winner 也按人类视角归一（0=获胜 1=落败），StatsPanel 的"获胜/落败"展示无需感知角色。
  // 仅统计有正规比分的玩法（斯诺克/14.1/一袋球）；八球/九球/十球为无分玩法，不计最高分
  const best = ruleHasScore(record.rule) && (
    data.best === null || record.scores[myIdx] > data.best.score
  )
    ? {
        score: record.scores[myIdx],
        date: record.date,
        mode: record.mode,
        difficulty: record.difficulty,
        winner: (record.winner === null ? null : (record.winner === myIdx ? 0 : 1)) as Best['winner']
      }
    : data.best
  const records = [record, ...data.records].slice(0, MAX_RECORDS)
  return { data: { records, achievements, best, totals }, newAchievements }
}
