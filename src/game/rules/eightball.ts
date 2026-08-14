// 八球规则模块:RuleModule 接口实现(判别联合 GameState 的 eightball 成员)。
// 全局蓝图出处:docs/superpowers/plans/2026-08-14-multi-game-modes.md「全局接口蓝图」
import { ballGroup } from '../types'
import type { Ball, BallGroup } from '../types'
import type { TableGeom } from '../table'
import { BALL_RADIUS } from '../physics/constants'
import type { BallAppearance, BaseGameState, MatchMode, ShotOutcome } from './types'
import { BALL_COLOR, hexRgb } from '../render/textures'

// 八球变体状态:形状与重构前一致,仅新增 rule 判别字段(pocketed 继承自 BaseGameState)。
// GameState 别名兼容既有导入方(net/App/HUD/stats 仍按 GameState 引用八球状态),
// 迁移到 types.ts 的判别联合后移除
export interface EightBallState extends BaseGameState {
  rule: 'eightball'
  groups: [BallGroup | null, BallGroup | null]
  scores: [number, number]
  streak: number
}

export type GameState = EightBallState

export function createGame(mode: MatchMode): EightBallState {
  return {
    rule: 'eightball',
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

export function countRemaining(state: EightBallState, player: 0 | 1): number {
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

function gameOver(state: EightBallState, winner: 0 | 1, message: string): EightBallState {
  return { ...state, phase: 'game-over', winner, message }
}

export function applyShot(state: EightBallState, outcome: ShotOutcome): EightBallState {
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

export function confirmCuePlaced(state: EightBallState): EightBallState {
  if (state.phase !== 'free-ball') return state
  return { ...state, phase: 'play', message: `玩家${state.currentPlayer + 1}击球` }
}

export function legalTargets(state: EightBallState): number[] {
  // 花色未定:除 8 号外全部;已定:己方花色球;清完己方球:8 号
  const me = state.currentPlayer
  const g = state.groups[me]
  if (g === null) return [1, 2, 3, 4, 5, 6, 7, 9, 10, 11, 12, 13, 14, 15]
  if (countRemaining(state, me) === 0) return [8]
  return g === 'solid' ? [1, 2, 3, 4, 5, 6, 7] : [9, 10, 11, 12, 13, 14, 15]
}

// 摆球:标准八球三角堆(原 table.ts 逻辑)。Task 4 将把多模式摆球合并进 table.ts,
// 届时本函数迁走,此处先内联原逻辑保持行为不变
export function rackBalls(t: TableGeom): Ball[] { return rackBallsForEightBall(t) }

function rackBallsForEightBall(t: TableGeom): Ball[] {
  // 标准摆球：1 号顶点、8 号第三排居中、两底角一全色一花色（原排列两底角 11/15 同为花色球）
  const RACK_ORDER: number[][] = [
    [1],
    [2, 3],
    [4, 8, 5],
    [6, 15, 9, 10],
    [11, 12, 13, 14, 7]
  ]
  const balls: Ball[] = []
  const spacing = BALL_RADIUS * 2 + 0.2
  const dy = spacing * Math.sin(Math.PI / 3)
  // 白球必须放在数组首位：engine 的 shoot/placeCueBall 与 GameCanvas 均以 balls[0] 作为白球
  balls.push({
    id: 0,
    pos: { ...t.headSpot },
    vel: { x: 0, y: 0 },
    radius: BALL_RADIUS,
    inPlay: true
  })
  RACK_ORDER.forEach((row, i) => {
    row.forEach((id, j) => {
      balls.push({
        id,
        // 球堆在右侧：从 footSpot 向左逐行延伸（1 号顶点朝左对开球端），行内沿 y 展开
        pos: {
          x: t.footSpot.x - i * dy,
          y: t.footSpot.y - (i * spacing) / 2 + j * spacing
        },
        vel: { x: 0, y: 0 },
        radius: BALL_RADIUS,
        inPlay: true
      })
    })
  })
  return balls
}

export function ballStyle(id: number): BallAppearance {
  const stripe = id >= 9 && id <= 15
  return { base: hexRgb(BALL_COLOR[id]), stripe, badge: id !== 0 }
}

export function placeCueConstraint(state: EightBallState): 'behind-head-string' | 'free' {
  return state.phase === 'break' ? 'behind-head-string' : 'free'
}
