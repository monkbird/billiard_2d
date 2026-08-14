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

// 数值递增成就归档：同一主题的阶梯成就折叠为一组（组内顺序即 ACHIEVEMENTS 定义顺序，按数值递增）。
// 无映射的成就独立展示
export const ACHIEVEMENT_GROUPS: Record<string, string> = {
  // 单局得分
  'grand': '单局得分', 'grand-2000': '单局得分', 'grand-3000': '单局得分', 'grand-4000': '单局得分', 'grand-5000': '单局得分',
  // 单杆得分
  'brace': '单杆得分', 'ton-300': '单杆得分', 'ton-400': '单杆得分', 'ton-500': '单杆得分',
  // 单杆进球
  'double-pot': '单杆进球', 'triple-pot': '单杆进球', 'quad-pot': '单杆进球', 'quint-pot': '单杆进球',
  // 连击
  'triple': '连击', 'streak-5': '连击', 'streak-6': '连击', 'streak-7': '连击',
  // 开球
  'break-pot': '开球', 'break-duo': '开球', 'break-hattrick': '开球', 'break-quad': '开球', 'break-eight': '开球',
  // 累计胜场
  'first-win': '累计胜场', 'veteran': '累计胜场', 'marshal': '累计胜场', 'marshal-50': '累计胜场',
  // 击败 AI
  'ai-slayer': '击败 AI', 'ai-slayer-20': '击败 AI', 'ai-terminator': '击败 AI',
  // 翻盘逆转
  'comeback': '翻盘逆转', 'epic-comeback': '翻盘逆转', 'abyss': '翻盘逆转', 'abyss-800': '翻盘逆转',
  // 领先碾压
  'iron-wall': '领先碾压', 'crush': '领先碾压', 'crush-800': '领先碾压',
  // 8 号绝杀
  'bank-eight': '8 号绝杀', 'side-eight': '8 号绝杀', 'corner-eight': '8 号绝杀', 'double-bank': '8 号绝杀',
  // 杆数挑战
  'lightning': '杆数挑战', 'rocket': '杆数挑战', 'blitz': '杆数挑战', 'tug-war': '杆数挑战',
  // 双人
  'pvp-king': '双人', 'pvp-duel': '双人', 'pvp-ace': '双人', 'pvp-grand': '双人',
  // 联机
  'online-novice': '联机', 'online-ace': '联机', 'online-master': '联机',
  // 累计对局
  'first-game': '累计对局', 'marathoner': '累计对局', 'iron-100': '累计对局',
  // 累计进球
  'pot-century': '累计进球', 'pot-1000': '累计进球'
}

export function achievementGroup(id: string): string | undefined {
  return ACHIEVEMENT_GROUPS[id]
}

export const ACHIEVEMENTS: AchievementDef[] = [
  { id: 'first-game', name: '首战', desc: '完成第一局对局', icon: '🎱', cat: '生涯' },
  { id: 'first-win', name: '首胜', desc: '赢得第一局对局', icon: '🏅', cat: '生涯' },
  { id: 'veteran', name: '常胜将军', desc: '累计获胜 10 局', icon: '👑', cat: '生涯' },
  { id: 'marathoner', name: '百战老兵', desc: '累计完成 50 局对局', icon: '🗿', cat: '生涯' },
  { id: 'pvp-king', name: '双人霸主', desc: '双人模式下赢得一局', icon: '🎭', cat: '生涯' },
  { id: 'streak-3', name: '连胜传说', desc: '跨局连胜达到 3 局', icon: '🔗', cat: '生涯' },
  { id: 'ai-slayer-20', name: 'AI 屠夫', desc: '累计击败 AI 20 次', icon: '💀', cat: '高分·AI' },
  { id: 'marshal', name: '常胜元帅', desc: '累计获胜 25 局', icon: '🎖️', cat: '生涯' },
  { id: 'marshal-50', name: '常胜大帅', desc: '累计获胜 50 局', icon: '🪖', cat: '生涯' },
  { id: 'online-novice', name: '网络新秀', desc: '完成一局联机对局', icon: '🛰️', cat: '生涯' },
  { id: 'online-ace', name: '网战胜手', desc: '联机模式本机获胜 3 局', icon: '🌐', cat: '生涯' },
  { id: 'online-master', name: '网络宗师', desc: '联机模式本机获胜 10 局', icon: '📡', cat: '生涯' },
  { id: 'pvp-duel', name: '同屏对决', desc: '完成一局双人模式对局', icon: '👥', cat: '生涯' },
  { id: 'pvp-ace', name: '同屏霸主', desc: '双人模式获胜 5 局', icon: '🏯', cat: '生涯' },
  { id: 'pvp-grand', name: '同屏至尊', desc: '双人模式获胜 10 局', icon: '🎎', cat: '生涯' },
  { id: 'iron-100', name: '百战铁人', desc: '累计完成 100 局对局', icon: '🏛️', cat: '生涯' },
  { id: 'pot-century', name: '百球大师', desc: '累计打进 100 颗球', icon: '🎳', cat: '生涯' },
  { id: 'pot-1000', name: '千球大师', desc: '累计打进 1000 颗球', icon: '🪬', cat: '生涯' },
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
  { id: 'shutout', name: '零封', desc: '获胜且对方一球未进', icon: '🧹', cat: '技巧' },
  { id: 'quad-pot', name: '一杆四响', desc: '单杆连进 4 球', icon: '4️⃣', cat: '技巧' },
  { id: 'quint-pot', name: '一杆五响', desc: '单杆连进 5 球（终极一杆）', icon: '5️⃣', cat: '技巧' },
  { id: 'streak-5', name: '五连鞭', desc: '单局打出 5 连击', icon: '🐍', cat: '技巧' },
  { id: 'streak-6', name: '六连鞭', desc: '单局打出 6 连击', icon: '🐊', cat: '技巧' },
  { id: 'streak-7', name: '七连鞭', desc: '单局打出 7 连击（完美清台）', icon: '🐉', cat: '技巧' },
  { id: 'break-quad', name: '开球大四喜', desc: '开球直接打进 4 球', icon: '🀄', cat: '技巧' },
  { id: 'blitz', name: '电光石火', desc: '4 杆以内获胜', icon: '🫰', cat: '技巧' },
  { id: 'corner-eight', name: '角袋绝杀', desc: '8 号进角袋获胜', icon: '🧭', cat: '技巧' },
  { id: 'double-bank', name: '双库绝杀', desc: '8 号碰 2 次库后进袋获胜', icon: '🎢', cat: '技巧' },
  { id: 'triple-bank', name: '三库奇兵', desc: '任一球碰 3 次库后进袋', icon: '🪂', cat: '技巧' },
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
  { id: 'moon-ball', name: '白球永生', desc: '获胜且白球从未落袋', icon: '🌕', cat: '高分·AI' },
  { id: 'ton-400', name: '单杆四百', desc: '单杆得分达到 400', icon: '💠', cat: '高分·AI' },
  { id: 'ton-500', name: '单杆五百', desc: '单杆得分达到 500', icon: '🪙', cat: '高分·AI' },
  { id: 'grand-3000', name: '三千分俱乐部', desc: '单局得分达到 3000', icon: '🗻', cat: '高分·AI' },
  { id: 'grand-4000', name: '四千分俱乐部', desc: '单局得分达到 4000', icon: '🏔️', cat: '高分·AI' },
  { id: 'grand-5000', name: '五千分俱乐部', desc: '单局得分达到 5000', icon: '⛰️', cat: '高分·AI' },
  { id: 'crush', name: '绝对碾压', desc: '领先 500 分以上获胜', icon: '💣', cat: '高分·AI' },
  { id: 'crush-800', name: '无敌压制', desc: '领先 800 分以上获胜', icon: '👊', cat: '高分·AI' },
  { id: 'abyss', name: '深渊归来', desc: '落后 500 分以上翻盘获胜', icon: '🌊', cat: '高分·AI' },
  { id: 'abyss-800', name: '涅槃重生', desc: '落后 800 分以上翻盘获胜', icon: '🕯️', cat: '高分·AI' },
  { id: 'ai-terminator', name: 'AI 终结者', desc: '累计击败 AI 50 次', icon: '☠️', cat: '高分·AI' }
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
  unlock('marshal', record.winner === 0 && totals.wins >= 25)
  unlock('marshal-50', record.winner === 0 && totals.wins >= 50)
  unlock('online-novice', totals.onlineGames >= 1)
  // 联机记录落库时 mode 已转 pvp，onlineRole 的存在即联机标记。
  // "本机获胜"：host 为玩家 0（winner=0 即本机赢），guest 为玩家 1（winner=1 即本机赢）；
  // 旧实现 guest 视角把 winner=0（host 赢）误解锁联机胜场成就
  const isOnline = record.onlineRole !== undefined
  const onlineWin = isOnline && record.winner === (record.onlineRole === 'guest' ? 1 : 0)
  unlock('online-ace', onlineWin && totals.onlineWins >= 3)
  unlock('online-master', onlineWin && totals.onlineWins >= 10)
  unlock('pvp-duel', totals.pvpGames >= 1)
  unlock('pvp-ace', record.mode === 'pvp' && record.winner === 0 && totals.pvpWins >= 5)
  unlock('pvp-grand', record.mode === 'pvp' && record.winner === 0 && totals.pvpWins >= 10)
  unlock('iron-100', totals.games >= 100)
  unlock('pot-century', totals.totalPots >= 100)
  unlock('pot-1000', totals.totalPots >= 1000)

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
  unlock('shutout', record.winner !== null && record.pocketedCounts[1 - record.winner] === 0)
  unlock('quad-pot', Math.max(record.maxShotPots[0], record.maxShotPots[1]) >= 4)
  unlock('quint-pot', Math.max(record.maxShotPots[0], record.maxShotPots[1]) >= 5)
  unlock('streak-5', Math.max(record.maxStreak[0], record.maxStreak[1]) >= 5)
  unlock('streak-6', Math.max(record.maxStreak[0], record.maxStreak[1]) >= 6)
  unlock('streak-7', Math.max(record.maxStreak[0], record.maxStreak[1]) >= 7)
  unlock('break-quad', record.breakPottedCount >= 4)
  unlock('blitz', record.winner === 0 && record.shots <= 4)
  unlock('corner-eight', record.winner === 0 && record.eightPocketIdx >= 0 && record.eightPocketIdx <= 3)
  unlock('double-bank', record.winner === 0 && record.eightRailCount >= 2)
  unlock('triple-bank', record.maxRailBeforePot >= 3)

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
  unlock('ton-400', Math.max(record.bestShotScore[0], record.bestShotScore[1]) >= 400)
  unlock('ton-500', Math.max(record.bestShotScore[0], record.bestShotScore[1]) >= 500)
  unlock('grand-3000', record.scores[0] >= 3000)
  unlock('grand-4000', record.scores[0] >= 4000)
  unlock('grand-5000', record.scores[0] >= 5000)
  unlock('crush', record.winner === 0 && record.maxLead[0] >= 500)
  unlock('crush-800', record.winner === 0 && record.maxLead[0] >= 800)
  unlock('abyss', record.winner === 0 && record.minLead[0] <= -500)
  unlock('abyss-800', record.winner === 0 && record.minLead[0] <= -800)
  unlock('ai-terminator', record.mode === 'ai' && record.winner === 0 && totals.aiWins >= 50)

  return fresh
}
