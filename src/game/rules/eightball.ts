import { ballGroup } from '../types'
import type { BallGroup } from '../types'

export type GameMode = 'pvp' | 'ai' | 'online'
export type Phase = 'break' | 'play' | 'free-ball' | 'game-over'

export interface ShotOutcome {
  firstContactId: number | null
  railContact: boolean
  // 触球后碰库：白球首次触球之后才发生的库壁碰撞。犯规豁免（无进球时有球碰库即合法）
  // 按标准规则用此字段而非 railContact——白球先碰库再轻蹭目标球（无触球后碰库）是真实犯规
  railAfterContact: boolean
  pocketedIds: number[]
  // 统计扩展（applyShot 不消费，透传给对局统计层）：
  // 球 id → 袋口索引（table.pockets 下标）；本杆内碰过库的球 id 集合（翻袋判定用）；
  // 球 id → 本杆碰库次数（多库反弹成就判定用）
  pocketedPockets?: Record<number, number>
  railContactBallIds?: number[]
  railContactCounts?: Record<number, number>
}

export interface GameState {
  mode: GameMode
  phase: Phase
  currentPlayer: 0 | 1
  groups: [BallGroup | null, BallGroup | null]
  pocketed: number[]
  winner: 0 | 1 | null
  message: string
  needsRerack: boolean
  // 计分：合法打进己方球 +100/颗；同一方连续得分杆每杆追加 +50 连杆奖（streak 计连续得分杆数）；
  // 犯规 −50（扣到 0 为止）；合法打进 8 号获胜 +300
  scores: [number, number]
  streak: number
}

export function createGame(mode: GameMode): GameState {
  return {
    mode,
    phase: 'break',
    currentPlayer: 0,
    groups: [null, null],
    pocketed: [],
    winner: null,
    message: '开球！白球请在开球线后摆放',
    needsRerack: false,
    scores: [0, 0],
    streak: 0
  }
}

export function countRemaining(state: GameState, player: 0 | 1): number {
  const g = state.groups[player]
  if (g === null) return 7
  const potted = state.pocketed.filter((id) => ballGroup(id) === g).length
  return Math.max(0, 7 - potted)
}

// 反弹进球奖励：进袋前碰库次数越多奖励越高（非线性鼓励多库走位）。
// 1 库 +60、2 库 +180、3 库 +540（60 × 3^(n-1)），碰库数超过 3 按 3 封顶
function railBonusFor(id: number, outcome: ShotOutcome): number {
  const c = Math.min(outcome.railContactCounts?.[id] ?? 0, 3)
  if (c < 1) return 0
  return 60 * Math.pow(3, c - 1)
}

function gameOver(state: GameState, winner: 0 | 1, message: string): GameState {
  return { ...state, phase: 'game-over', winner, message }
}

export function applyShot(state: GameState, outcome: ShotOutcome): GameState {
  if (state.phase === 'game-over') return state
  const pocketedOthers = outcome.pocketedIds.filter((id) => id !== 0)
  const cuePocketed = outcome.pocketedIds.includes(0)
  const first = outcome.firstContactId
  const me = state.currentPlayer
  const opp = (1 - me) as 0 | 1
  const myGroup = state.groups[me]
  const eightIn = pocketedOthers.includes(8)
  const eightIsLegal = myGroup !== null && countRemaining(state, me) === 0

  // 犯规判定。"有球碰库"豁免按标准规则用触球后碰库（railAfterContact）：
  // 白球先碰库再轻蹭目标球、之后无球碰库无进球是真实犯规，整杆任何碰库（railContact）会误判合法
  let foul = false
  if (cuePocketed) foul = true
  else if (first === null) foul = true
  else if (state.phase === 'break') {
    if (pocketedOthers.length === 0 && !outcome.railAfterContact) foul = true
  } else {
    const legalFirst = myGroup === null
      ? first !== 8
      : (eightIsLegal ? first === 8 : ballGroup(first) === myGroup)
    if (!legalFirst) foul = true
    else if (pocketedOthers.length === 0 && !outcome.railAfterContact) foul = true
  }

  // 开球 8 号进袋
  if (state.phase === 'break' && eightIn) {
    if (foul) return gameOver(state, opp, '开球白球与8号同进，判负！')
    return { ...state, needsRerack: true, message: '开球8号进袋，重摆重开' }
  }

  // 8 号进袋胜负（非开球阶段）
  if (eightIn) {
    if (foul) return gameOver(state, opp, '犯规打进8号球，判负！')
    if (eightIsLegal) {
      const scores: [number, number] = [...state.scores]
      const railBonus = railBonusFor(8, outcome) // 反弹奖励（含 8 号走库）
      scores[me] += 300 + railBonus // 获胜奖励
      return { ...gameOver(state, me, `玩家${me + 1}打进8号球，获胜！(+${300 + railBonus} 分)`), scores }
    }
    return gameOver(state, opp, '未清完己方球打进8号，判负！')
  }

  const pocketed = [...state.pocketed, ...pocketedOthers]
  let groups: [BallGroup | null, BallGroup | null] = [...state.groups]
  // 犯规击球的进球不定花色：犯规后球台保持开放，由对方自由球后的首个合法进球定花色；
  // 开球进球同样不定花色（WPA 标准：开球后球台仍开放，由首个非开球合法进球定花色）
  if (!foul && state.phase !== 'break' && groups[me] === null && pocketedOthers.length > 0) {
    const firstPotted = pocketedOthers[0]
    if (firstPotted !== 8) {
      const g = ballGroup(firstPotted)
      groups[me] = g
      groups[opp] = g === 'solid' ? 'stripe' : 'solid'
    }
  }

  if (foul) {
    const scores: [number, number] = [...state.scores]
    scores[me] = Math.max(0, scores[me] - 50)
    return {
      ...state, pocketed, groups, scores, streak: 0,
      phase: 'free-ball', currentPlayer: opp,
      message: '犯规！对方获得自由球（−50 分）'
    }
  }

  const myPottedIds = pocketedOthers.filter(
    (id) => groups[me] === null || ballGroup(id) === groups[me]
  )
  const myPotted = myPottedIds.length
  if (myPotted > 0) {
    const streak = state.streak + 1
    // 反弹奖励：进袋前碰库的球按库数加分（鼓励多库走位）
    const railBonus = myPottedIds.reduce((sum, id) => sum + railBonusFor(id, outcome), 0)
    const gained = myPotted * 100 + (streak - 1) * 50 + railBonus // 连杆奖：连续得分杆每杆 +50
    const scores: [number, number] = [...state.scores]
    scores[me] += gained
    const bonusText = railBonus > 0 ? `（含反弹奖励 +${railBonus}）` : ''
    return {
      ...state, pocketed, groups, scores, streak,
      phase: 'play',
      message: streak > 1
        ? `连杆 ×${streak}！+${gained} 分${bonusText}，继续击球`
        : `进球！+${gained} 分${bonusText}，继续击球`
    }
  }
  return {
    ...state, pocketed, groups, streak: 0,
    phase: 'play', currentPlayer: opp,
    message: pocketedOthers.length > 0 ? '对方球入袋，换对方击球' : '换对方击球'
  }
}

export function confirmCuePlaced(state: GameState): GameState {
  if (state.phase !== 'free-ball') return state
  return { ...state, phase: 'play', message: `玩家${state.currentPlayer + 1}击球` }
}
