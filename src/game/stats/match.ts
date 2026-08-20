// 单局统计：跨杆累计（犯规/连杆/进球/开球绝杀/分差），供对局记录与成就判定使用。
// 统计与规则状态（GameState）分离——applyShot 保持纯规则流转，累计在 App 层逐杆调用
import { ballGroup } from '../types'
import { ALL_RULES } from '../settings'
import type { GameState, Rule, ShotOutcome } from '../rules/types'

export interface MatchStats {
  fouls: [number, number]          // 双方犯规次数
  shots: [number, number]          // 双方击球杆数
  maxStreak: [number, number]      // 双方单局最大连杆（连续得分杆）
  potRun: [number, number]         // 当前连续得分杆累计进球数
  maxPotRun: [number, number]      // 单局最大连续得分杆进球数（清台判定）
  minLead: [number, number]        // 各自最小领先（负=落后，翻盘判定）
  maxLead: [number, number]        // 各自最大领先
  breakPotted: boolean             // 开球直接进球
  breakEight: boolean              // 开球直接进 8 号（重摆）
  bestShotScore: [number, number]  // 双方各自单杆最高得分（含连杆奖）
  cuePocketed: [number, number]    // 双方各自白球落袋次数
  breakPottedCount: number         // 开球直接进球总数（8 号重摆计 1）
  maxShotPots: [number, number]    // 双方各自单杆最大进球数
  potShots: [number, number]       // 双方各自进球杆数（每杆有己方球入袋计 1）
  pottedCounts: [number, number]   // 双方实际击入目标球总数（跨重摆玩法也不丢失）
  eightPocketIdx: number           // 8 号进袋口索引（table.pockets 下标），未进为 -1
  eightViaRail: boolean            // 8 号进袋前本杆碰过库（翻袋判定）
  eightRailCount: number           // 8 号进袋前本杆碰库次数（多库反弹判定）
  maxRailBeforePot: number         // 本杆进袋球的最大碰库次数
}

export function emptyMatchStats(): MatchStats {
  return {
    fouls: [0, 0],
    shots: [0, 0],
    maxStreak: [0, 0],
    potRun: [0, 0],
    maxPotRun: [0, 0],
    minLead: [0, 0],
    maxLead: [0, 0],
    breakPotted: false,
    breakEight: false,
    bestShotScore: [0, 0],
    cuePocketed: [0, 0],
    breakPottedCount: 0,
    maxShotPots: [0, 0],
    potShots: [0, 0],
    pottedCounts: [0, 0],
    eightPocketIdx: -1,
    eightViaRail: false,
    eightRailCount: 0,
    maxRailBeforePot: 0
  }
}

// 每杆结算后累计：prev = applyShot 前的状态，next = applyShot 后的状态。
// 击球方取 prev.currentPlayer（犯规后 next.currentPlayer 已换手）。
// outcome 仅统计层消费（白球落袋/8 号进袋方式），可省略
export function accumulateMatchStats(stats: MatchStats, prev: GameState, next: GameState, outcome?: ShotOutcome): void {
  if (prev.phase === 'game-over') return
  const me = prev.currentPlayer
  const opp = (1 - me) as 0 | 1
  stats.shots[me]++

  const orderedThirdFoul = next.phase === 'game-over' && next.winner === opp &&
    ((next.rule === 'nineball' && next.foulStreaks[me] >= 3) ||
      (next.rule === 'tenball' && next.foulStreaks[me] >= 3))
  const foul = next.phase === 'free-ball' && prev.phase !== 'free-ball' || orderedThirdFoul ||
    ((prev.rule === 'straight' || prev.rule === 'onepocket') && next.scores[me] < prev.scores[me]) ||
    (prev.rule === 'snooker' && next.scores[opp] > prev.scores[opp] && next.scores[me] === prev.scores[me])
  const statePotted = Math.max(0, next.pocketed.length - prev.pocketed.length)
  // outcome 能覆盖彩球复位、14.1 重摆等“物理进球但 pocketed 净增为 0”的玩法；
  // 犯规杆进袋不计作有效进球。旧调用方未传 outcome 时仍以状态差兼容。
  const myPotted = foul ? 0 : (outcome?.pocketedIds.filter((id) => id !== 0).length ?? statePotted)
  stats.pottedCounts[me] += myPotted

  // 单杆得分（含连杆奖）与进球杆数
  stats.bestShotScore[me] = Math.max(stats.bestShotScore[me], next.scores[me] - prev.scores[me])
  stats.maxShotPots[me] = Math.max(stats.maxShotPots[me], myPotted)
  if (myPotted > 0) stats.potShots[me]++

  // 白球落袋（需 outcome：next 状态不区分犯规类型）
  if (outcome && outcome.pocketedIds.includes(0)) stats.cuePocketed[me]++

  // 8 号进袋方式（需 outcome：袋口索引与碰库信息只在事件流里）。
  // 仅八球局统计——十球无 8 号、斯诺克 id 8 是红球，防止跨玩法污染 8 号绝杀系列成就
  const eightPocketed = outcome?.pocketedIds.includes(8) ?? false
  if (eightPocketed && outcome && next.rule === 'eightball') {
    stats.eightPocketIdx = outcome.pocketedPockets?.[8] ?? -1
    stats.eightViaRail = outcome.railContactBallIds?.includes(8) ?? false
    stats.eightRailCount = outcome.railContactCounts?.[8] ?? 0
  }
  // 多库反弹：进袋球的最大碰库次数（需 outcome：碰库计数只在事件流里）
  if (outcome?.railContactCounts) {
    for (const id of outcome.pocketedIds) {
      stats.maxRailBeforePot = Math.max(stats.maxRailBeforePot, outcome.railContactCounts[id] ?? 0)
    }
  }

  // 开球事件：break 阶段结束的那一杆。8 号进袋后先等待选手选择复位或重摆，
  // 因此不能再只依赖 needsRerack，优先以物理击球事件识别。
  // 开球绝杀仅八球局判定（十球开球进 10 号重摆是 10 号不是 8 号,不误解锁"开球绝杀"）
  if (prev.phase === 'break') {
    const outcomePots = outcome?.pocketedIds.filter((id) => id !== 0).length
    const eightChoice = next.rule === 'eightball' && next.breakChoicePending
    const breakPots = outcomePots ?? (myPotted + (next.needsRerack || eightChoice ? 1 : 0))
    if (breakPots > 0) stats.breakPotted = true
    if (next.rule === 'eightball' && (outcome?.pocketedIds.includes(8) || next.needsRerack || next.breakChoicePending)) stats.breakEight = true
    stats.breakPottedCount += breakPots
  }

  if (foul) {
    stats.fouls[me]++
    stats.potRun[me] = 0
  } else if (myPotted > 0) {
    // potRun 自身就是跨杆累计状态，不能依赖八球专属 streak；否则九球、十球、
    // 斯诺克、14.1 与一袋球每次续杆都会被误重置为“本杆进球数”。
    stats.potRun[me] += myPotted
    stats.maxPotRun[me] = Math.max(stats.maxPotRun[me], stats.potRun[me])
    // 本杆虽有球入袋但规则要求换手（如一袋球打进对方袋）时，最大值已经记录，
    // 当前连续得分杆必须立即终止，避免该玩家下次上场接续旧 run。
    if (next.phase !== 'game-over' && next.currentPlayer !== me) stats.potRun[me] = 0
  } else {
    stats.potRun[me] = 0
  }

  stats.maxStreak[me] = Math.max(stats.maxStreak[me], next.rule === 'eightball' ? next.streak : 0)
  const lead = next.scores[me] - next.scores[opp]
  stats.minLead[me] = Math.min(stats.minLead[me], lead)
  stats.maxLead[me] = Math.max(stats.maxLead[me], lead)
}

// 玩法白名单（normalizeRecord 校验用；单一来源 = settings.ts 的 ALL_RULES，防双列表漂移）
const RULE_IDS: Rule[] = ALL_RULES

// 有正规比分（胜负由分数判定）的玩法：斯诺克/14.1/一袋球；
// 八球/九球/十球为无分玩法（Rack 胜负制，胜负由打进 8/9/10 号判定），
// 统计层不记录比分、成就层不按分数判定
export function ruleHasScore(rule: Rule): boolean {
  return rule === 'snooker' || rule === 'straight' || rule === 'onepocket'
}

// 兼容旧存档/脏数据：v1 存档（仅八球时代）无 rule 字段，缺失或非法值一律回退 eightball。
// 遵循 storage.ts 的容错校验模式——非法值取默认，不抛错。
// 入参类型如实声明"rule 可能缺失"（旧存档形状），无需调用方强转
export function normalizeRecord(rec: Omit<MatchRecord, 'rule'> & { rule?: Rule }): MatchRecord {
  // 缺省/非法 rule（旧存档无字段或存储被污染）→ 回退 eightball
  const rule = rec.rule !== undefined && RULE_IDS.includes(rec.rule) ? rec.rule : 'eightball'
  return { ...rec, rule }
}

export interface MatchRecord {
  rule: Rule                       // 玩法（旧存档缺省 eightball，loadStats 时经 normalizeRecord 补齐）
  date: string
  mode: 'ai' | 'pvp'
  difficulty: 'easy' | 'medium' | 'hard' | null
  winner: 0 | 1 | null
  scores: [number, number]
  pocketedCounts: [number, number]
  fouls: [number, number]
  maxStreak: [number, number]
  shots: number
  shotsByPlayer: [number, number]  // 双方各自击球杆数（步步为营等分玩家判定用）
  breakPotted: boolean
  breakEight: boolean
  maxPotRun: [number, number]
  minLead: [number, number]
  maxLead: [number, number]
  bestShotScore: [number, number]
  cuePocketed: [number, number]
  breakPottedCount: number
  maxShotPots: [number, number]
  potShots: [number, number]
  eightPocketIdx: number
  eightViaRail: boolean
  eightRailCount: number
  maxRailBeforePot: number
  onlineRole?: 'host' | 'guest'  // 联机模式本机角色（本机获胜判定：guest 视角 winner=1 也算胜）
}

// 局末构建记录；now 可注入（测试用），默认为本地时间字符串。
// rule 以 state.rule 为准（对局内恒为已登记玩法；settings.rule 可缺省——旧调用方不传时行为不变）
export function buildMatchRecord(
  state: GameState,
  stats: MatchStats,
  settings: { mode: 'ai' | 'pvp'; difficulty?: 'easy' | 'medium' | 'hard' | null; rule?: Rule },
  now = new Date().toLocaleString('zh-CN', { hour12: false }),
  onlineRole?: 'host' | 'guest'
): MatchRecord {
  const pocketedCounts: [number, number] = [0, 0]
  if (state.rule === 'eightball') {
    for (const id of state.pocketed) {
      const g = ballGroup(id)
      if (state.groups[0] === g) pocketedCounts[0]++
      else if (state.groups[1] === g) pocketedCounts[1]++
    }
  } else {
    pocketedCounts[0] = stats.pottedCounts[0]
    pocketedCounts[1] = stats.pottedCounts[1]
  }
  return {
    rule: state.rule,
    date: now,
    mode: settings.mode,
    difficulty: settings.difficulty ?? null,
    winner: state.winner,
    scores: state.scores,
    pocketedCounts,
    fouls: stats.fouls,
    maxStreak: stats.maxStreak,
    shots: stats.shots[0] + stats.shots[1],
    shotsByPlayer: stats.shots,
    breakPotted: stats.breakPotted,
    breakEight: stats.breakEight,
    maxPotRun: stats.maxPotRun,
    minLead: stats.minLead,
    maxLead: stats.maxLead,
    bestShotScore: stats.bestShotScore,
    cuePocketed: stats.cuePocketed,
    breakPottedCount: stats.breakPottedCount,
    maxShotPots: stats.maxShotPots,
    potShots: stats.potShots,
    eightPocketIdx: stats.eightPocketIdx,
    eightViaRail: stats.eightViaRail,
    eightRailCount: stats.eightRailCount,
    maxRailBeforePot: stats.maxRailBeforePot,
    onlineRole
  }
}
