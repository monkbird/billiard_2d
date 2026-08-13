// 成就定义与判定：纯函数，输入单局记录 + 累计统计 → 新解锁成就 id 列表
import type { MatchRecord } from './match'
import type { Totals } from './storage'

export interface AchievementDef {
  id: string
  name: string
  desc: string
  icon: string
  cat: '生涯' | '技巧' | '高分·AI'
}

export const ACHIEVEMENTS: AchievementDef[] = [
  { id: 'first-game', name: '首战', desc: '完成第一局对局', icon: '🎱', cat: '生涯' },
  { id: 'first-win', name: '首胜', desc: '赢得第一局对局', icon: '🏅', cat: '生涯' },
  { id: 'veteran', name: '常胜将军', desc: '累计获胜 10 局', icon: '👑', cat: '生涯' },
  { id: 'marathoner', name: '百战老兵', desc: '累计完成 50 局对局', icon: '🗿', cat: '生涯' },
  { id: 'pvp-king', name: '双人霸主', desc: '双人模式下赢得一局', icon: '🎭', cat: '生涯' },
  { id: 'streak-3', name: '连胜传说', desc: '跨局连胜达到 3 局', icon: '🔗', cat: '生涯' },
  { id: 'ai-slayer-20', name: 'AI 屠夫', desc: '累计击败 AI 20 次', icon: '💀', cat: '生涯' },
  { id: 'break-pot', name: '开球见血', desc: '开球直接进球', icon: '🎯', cat: '技巧' },
  { id: 'break-eight', name: '开球绝杀', desc: '开球直接打进 8 号球', icon: '💥', cat: '技巧' },
  { id: 'triple', name: '一杆三连', desc: '单局打出 3 连击', icon: '🔥', cat: '技巧' },
  { id: 'clear-table', name: '完美清台', desc: '连续得分杆内清完己方 7 颗球', icon: '✨', cat: '技巧' },
  { id: 'clean-win', name: '零犯获胜', desc: '无犯规赢得一局', icon: '🛡️', cat: '技巧' },
  { id: 'lightning', name: '闪电终结', desc: '10 杆以内获胜', icon: '⚡', cat: '技巧' },
  { id: 'rocket', name: '极速传说', desc: '6 杆以内获胜', icon: '🚀', cat: '技巧' },
  { id: 'tug-war', name: '拉锯战之王', desc: '30 杆以上获胜', icon: '⏳', cat: '技巧' },
  { id: 'every-shot', name: '步步为营', desc: '每杆都进球并获胜', icon: '🐢', cat: '技巧' },
  { id: 'double-pot', name: '一杆双响', desc: '单杆连进 2 球', icon: '2️⃣', cat: '技巧' },
  { id: 'triple-pot', name: '一杆三响', desc: '单杆连进 3 球', icon: '3️⃣', cat: '技巧' },
  { id: 'break-duo', name: '开球双响', desc: '开球直接打进 2 球', icon: '🎇', cat: '技巧' },
  { id: 'break-hattrick', name: '开球帽子戏法', desc: '开球直接打进 3 球', icon: '🧨', cat: '技巧' },
  { id: 'bank-eight', name: '翻袋绝杀', desc: '8 号翻袋进袋获胜', icon: '🌀', cat: '技巧' },
  { id: 'side-eight', name: '中袋绝杀', desc: '8 号进中袋获胜', icon: '🕳️', cat: '技巧' },
  { id: 'grand', name: '千分俱乐部', desc: '单局得分达到 1000', icon: '💰', cat: '高分·AI' },
  { id: 'comeback', name: '翻盘之王', desc: '落后 200 分以上反超获胜', icon: '🔄', cat: '高分·AI' },
  { id: 'hard-win', name: '高难度挑战', desc: '战胜困难难度 AI', icon: '🤖', cat: '高分·AI' },
  { id: 'ai-slayer', name: 'AI 克星', desc: '累计击败 AI 5 次', icon: '⚔️', cat: '高分·AI' },
  { id: 'headstart', name: '先声夺人', desc: '开球进球并获胜', icon: '🏁', cat: '高分·AI' },
  { id: 'iron-wall', name: '铁壁防守', desc: '领先 300 分以上获胜', icon: '🏰', cat: '高分·AI' },
  { id: 'epic-comeback', name: '逆转狂潮', desc: '落后 300 分以上翻盘获胜', icon: '🌋', cat: '高分·AI' },
  { id: 'brace', name: '梅开二度', desc: '单杆得分达到 200', icon: '💯', cat: '高分·AI' },
  { id: 'ton-300', name: '单杆三百', desc: '单杆得分达到 300', icon: '💎', cat: '高分·AI' },
  { id: 'grand-2000', name: '两千分俱乐部', desc: '单局得分达到 2000', icon: '🏆', cat: '高分·AI' },
  { id: 'pristine', name: '冰清玉洁', desc: '获胜且双方全场零犯规', icon: '🪶', cat: '高分·AI' },
  { id: 'moon-ball', name: '白球永生', desc: '获胜且白球从未落袋', icon: '🌕', cat: '高分·AI' }
]

// 判定新解锁成就（未在 unlocked 集合中的）。totals 为记录本局前的累计值（已含本局）
export function evaluateAchievements(record: MatchRecord, totals: Totals, unlocked: Set<string>): string[] {
  const fresh: string[] = []
  const unlock = (id: string, ok: boolean) => {
    if (ok && !unlocked.has(id)) fresh.push(id)
  }

  // 生涯
  unlock('first-game', totals.games >= 1)
  unlock('first-win', record.winner === 0 && totals.wins >= 1)
  unlock('veteran', record.winner === 0 && totals.wins >= 10)
  unlock('marathoner', totals.games >= 50)
  unlock('pvp-king', record.mode === 'pvp' && record.winner === 0)
  unlock('streak-3', totals.bestWinStreak >= 3)
  unlock('ai-slayer-20', record.mode === 'ai' && record.winner === 0 && totals.aiWins >= 20)

  // 技巧
  unlock('break-pot', record.breakPotted)
  unlock('break-eight', record.breakEight)
  unlock('triple', Math.max(record.maxStreak[0], record.maxStreak[1]) >= 3)
  unlock('clear-table', Math.max(record.maxPotRun[0], record.maxPotRun[1]) >= 7)
  unlock('clean-win', record.winner === 0 && record.fouls[0] === 0)
  unlock('lightning', record.winner === 0 && record.shots <= 10)
  unlock('rocket', record.winner === 0 && record.shots <= 6)
  unlock('tug-war', record.winner === 0 && record.shots >= 30)
  unlock('every-shot', record.winner === 0 && record.shotsByPlayer[0] > 0 && record.potShots[0] === record.shotsByPlayer[0])
  unlock('double-pot', Math.max(record.maxShotPots[0], record.maxShotPots[1]) >= 2)
  unlock('triple-pot', Math.max(record.maxShotPots[0], record.maxShotPots[1]) >= 3)
  unlock('break-duo', record.breakPottedCount >= 2)
  unlock('break-hattrick', record.breakPottedCount >= 3)
  unlock('bank-eight', record.winner === 0 && record.eightViaRail)
  unlock('side-eight', record.winner === 0 && (record.eightPocketIdx === 4 || record.eightPocketIdx === 5))

  // 高分与 AI
  unlock('grand', record.scores[0] >= 1000)
  unlock('comeback', record.winner === 0 && record.minLead[0] <= -200)
  unlock('hard-win', record.mode === 'ai' && record.difficulty === 'hard' && record.winner === 0)
  unlock('ai-slayer', record.mode === 'ai' && record.winner === 0 && totals.aiWins >= 5)
  unlock('headstart', record.winner === 0 && record.breakPotted)
  unlock('iron-wall', record.winner === 0 && record.maxLead[0] >= 300)
  unlock('epic-comeback', record.winner === 0 && record.minLead[0] <= -300)
  unlock('brace', Math.max(record.bestShotScore[0], record.bestShotScore[1]) >= 200)
  unlock('ton-300', Math.max(record.bestShotScore[0], record.bestShotScore[1]) >= 300)
  unlock('grand-2000', record.scores[0] >= 2000)
  unlock('pristine', record.winner === 0 && record.fouls[0] + record.fouls[1] === 0)
  unlock('moon-ball', record.winner === 0 && record.cuePocketed[0] === 0)

  return fresh
}
