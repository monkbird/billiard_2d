// 八球规则模块:RuleModule 接口实现(判别联合 GameState 的 eightball 成员)。
// 全局蓝图出处:docs/superpowers/plans/2026-08-14-multi-game-modes.md「全局接口蓝图」
// 计分(街机分,仅展示:胜负由打进 8 号判定):合法进球 +100/颗、连杆追加 +50/杆、
// 犯规 −50(犯规者)、打进 8 号获胜 +300。
import { ballGroup } from '../types'
import type { Ball, BallGroup } from '../types'
import { rackBalls as tableRackBalls } from '../table'
import type { TableGeom } from '../table'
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
  called: { ballId: number; pocket: number } | null
  breakChoicePending: boolean
  breakChoicePlayer: 0 | 1
  breakCueBehindHead: boolean
  spotPending: number[]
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
    streak: 0,
    called: null, breakChoicePending: false, breakChoicePlayer: 0, breakCueBehindHead: false, spotPending: []
  }
}

export function countRemaining(state: EightBallState, player: 0 | 1): number {
  const g = state.groups[player]
  if (g === null) return 7
  const potted = state.pocketed.filter((id) => ballGroup(id) === g).length
  return Math.max(0, 7 - potted)
}

function gameOver(state: EightBallState, winner: 0 | 1, message: string): EightBallState {
  return { ...state, phase: 'game-over', winner, message }
}

export function applyShot(state: EightBallState, outcome: ShotOutcome): EightBallState {
  if (state.phase === 'game-over' || state.breakChoicePending) return state
  const pocketedOthers = outcome.pocketedIds.filter((id) => id !== 0)
  const cuePocketed = outcome.pocketedIds.includes(0)
  const first = outcome.firstContactId
  const me = state.currentPlayer
  const opp = (1 - me) as 0 | 1
  const myGroup = state.groups[me]
  const eightIn = pocketedOthers.includes(8)
  const eightIsLegal = myGroup !== null && countRemaining(state, me) === 0
  const scores: [number, number] = [...state.scores]
  const called = outcome.called ?? null
  const calledSuccess = called !== null && pocketedOthers.includes(called.ballId) &&
    outcome.pocketedPockets?.[called.ballId] === called.pocket

  // 犯规判定。"有球碰库"豁免按标准规则用触球后碰库（railAfterContact）：
  // 白球先碰库再轻蹭目标球、之后无球碰库无进球是真实犯规，整杆任何碰库（railContact）会误判合法
  let foul = false
  if (cuePocketed) foul = true
  else if (first === null) foul = true
  else if (state.phase === 'break') {
    if (pocketedOthers.length === 0 && !outcome.railAfterContact) foul = true
    if (!foul && pocketedOthers.length === 0) {
      const objectRails = new Set((outcome.railContactBallIds ?? []).filter((id) => id !== 0))
      if (objectRails.size < 4) foul = true
    }
  } else {
    const legalFirst = myGroup === null
      ? first !== 8
      : (eightIsLegal ? first === 8 : ballGroup(first) === myGroup)
    if (!legalFirst) foul = true
    else if (pocketedOthers.length === 0 && !outcome.railAfterContact) foul = true
  }

  // 开球 8 号进袋
  if (state.phase === 'break' && eightIn) {
    const chooser = foul ? opp : me
    return {
      ...state, called: null, pocketed: [...state.pocketed, ...pocketedOthers.filter((id) => id !== 8)],
      currentPlayer: chooser, phase: foul ? 'free-ball' : 'play', breakChoicePending: true,
      breakChoicePlayer: chooser, breakCueBehindHead: foul,
      message: foul ? `开球犯规并进8号,玩家${chooser + 1}选择复位8号或重开`
        : `开球进8号,玩家${chooser + 1}选择复位8号继续或重开`
    }
  }

  // 8 号进袋胜负（非开球阶段）;打进 8 号获胜 +300 街机分(仅展示)
  if (eightIn) {
    if (foul) return gameOver({ ...state, called: null }, opp, '犯规打进8号球，判负！')
    if (eightIsLegal && called?.ballId === 8 && calledSuccess) {
      scores[me] += 300
      return { ...gameOver({ ...state, called: null }, me, `玩家${me + 1}打进8号球，获胜！`), scores }
    }
    return gameOver({ ...state, called: null }, opp, eightIsLegal ? '8号未进入声明袋口，判负！' : '未清完己方球打进8号，判负！')
  }

  const pocketed = [...state.pocketed, ...pocketedOthers]
  let groups: [BallGroup | null, BallGroup | null] = [...state.groups]
  // 犯规击球的进球不定花色：犯规后球台保持开放，由对方自由球后的首个合法进球定花色；
  // 开球进球同样不定花色（WPA 标准：开球后球台仍开放，由首个非开球合法进球定花色）
  if (!foul && state.phase !== 'break' && groups[me] === null && calledSuccess && called !== null) {
    const firstPotted = called.ballId
    if (firstPotted !== 8) {
      const g = ballGroup(firstPotted)
      groups[me] = g
      groups[opp] = g === 'solid' ? 'stripe' : 'solid'
    }
  }

  if (foul) {
    // 犯规:街机分 −50(犯规者,扣到 0 为止);花色不定(进球不归属)
    scores[me] = Math.max(0, scores[me] - 50)
    return {
      ...state, pocketed, groups, streak: 0, scores, called: null,
      phase: 'free-ball', currentPlayer: opp,
      message: '犯规！对方获得自由球'
    }
  }

  const myPottedIds = pocketedOthers.filter(
    (id) => groups[me] === null || ballGroup(id) === groups[me]
  )
  const myPotted = myPottedIds.length
  if (calledSuccess && myPotted > 0) {
    // 街机分:合法进球 +100/颗 + 连杆追加 +50/杆(连续得分杆,首杆无追加)
    const streak = state.streak + 1
    scores[me] += myPotted * 100 + (streak >= 2 ? 50 : 0)
    return {
      ...state, pocketed, groups, streak, scores, called: null,
      phase: 'play',
      message: streak > 1
        ? `连杆 ×${streak}！继续击球`
        : '进球！继续击球'
    }
  }
  return {
    ...state, pocketed, groups, streak: 0, scores, called: null,
    phase: 'play', currentPlayer: opp,
    message: pocketedOthers.length > 0 ? '对方球入袋，换对方击球' : '换对方击球'
  }
}

export function confirmCuePlaced(state: EightBallState): EightBallState {
  if (state.phase !== 'free-ball') return state
  return { ...state, phase: 'play', breakCueBehindHead: false, message: `玩家${state.currentPlayer + 1}击球` }
}

export function resolveBreakEightChoice(state: EightBallState, rerack: boolean): EightBallState {
  if (!state.breakChoicePending) return state
  if (rerack) {
    return { ...state, breakChoicePending: false, breakCueBehindHead: false, needsRerack: true,
      pocketed: [], spotPending: [], phase: 'break', currentPlayer: state.breakChoicePlayer,
      message: `玩家${state.breakChoicePlayer + 1}选择重开` }
  }
  return { ...state, breakChoicePending: false, spotPending: [...state.spotPending, 8],
    phase: state.breakCueBehindHead ? 'free-ball' : 'play', currentPlayer: state.breakChoicePlayer,
    message: state.breakCueBehindHead ? '8号复位,请在开球线后摆放白球' : '8号复位,继续击球' }
}

export function legalTargets(state: EightBallState): number[] {
  // 花色未定:除 8 号外全部;已定:己方花色球;清完己方球:8 号
  const me = state.currentPlayer
  const g = state.groups[me]
  const onTable = (id: number) => !state.pocketed.includes(id)
  if (g === null) return [1, 2, 3, 4, 5, 6, 7, 9, 10, 11, 12, 13, 14, 15].filter(onTable)
  if (countRemaining(state, me) === 0) return [8]
  return (g === 'solid' ? [1, 2, 3, 4, 5, 6, 7] : [9, 10, 11, 12, 13, 14, 15]).filter(onTable)
}

// 摆球:转发 table.ts 的多模式摆球(模块接口保持单参,Task 4 合并后原内联逻辑已迁走)
export function rackBalls(t: TableGeom): Ball[] { return tableRackBalls(t, 'eightball') }

export function ballStyle(id: number): BallAppearance {
  const stripe = id >= 9 && id <= 15
  return { base: hexRgb(BALL_COLOR[id]), stripe, badge: id !== 0 }
}

export function placeCueConstraint(state: EightBallState): 'behind-head-string' | 'free' {
  return state.phase === 'break' || state.breakCueBehindHead ? 'behind-head-string' : 'free'
}
