import { ballGroup } from '../types'
import type { BallGroup } from '../types'

export type GameMode = 'pvp' | 'ai'
export type Phase = 'break' | 'play' | 'free-ball' | 'game-over'

export interface ShotOutcome {
  firstContactId: number | null
  railContact: boolean
  pocketedIds: number[]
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
    needsRerack: false
  }
}

export function countRemaining(state: GameState, player: 0 | 1): number {
  const g = state.groups[player]
  if (g === null) return 7
  const potted = state.pocketed.filter((id) => ballGroup(id) === g).length
  return Math.max(0, 7 - potted)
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

  // 犯规判定
  let foul = false
  if (cuePocketed) foul = true
  else if (first === null) foul = true
  else if (state.phase === 'break') {
    if (pocketedOthers.length === 0 && !outcome.railContact) foul = true
  } else {
    const legalFirst = myGroup === null
      ? first !== 8
      : (eightIsLegal ? first === 8 : ballGroup(first) === myGroup)
    if (!legalFirst) foul = true
    else if (pocketedOthers.length === 0 && !outcome.railContact) foul = true
  }

  // 开球 8 号进袋
  if (state.phase === 'break' && eightIn) {
    if (foul) return gameOver(state, opp, '开球白球与8号同进，判负！')
    return { ...state, needsRerack: true, message: '开球8号进袋，重摆重开' }
  }

  // 8 号进袋胜负（非开球阶段）
  if (eightIn) {
    if (foul) return gameOver(state, opp, '犯规打进8号球，判负！')
    if (eightIsLegal) return gameOver(state, me, `玩家${me + 1}打进8号球，获胜！`)
    return gameOver(state, opp, '未清完己方球打进8号，判负！')
  }

  const pocketed = [...state.pocketed, ...pocketedOthers]
  let groups: [BallGroup | null, BallGroup | null] = [...state.groups]
  if (groups[me] === null && pocketedOthers.length > 0) {
    const firstPotted = pocketedOthers[0]
    if (firstPotted !== 8) {
      const g = ballGroup(firstPotted)
      groups[me] = g
      groups[opp] = g === 'solid' ? 'stripe' : 'solid'
    }
  }

  if (foul) {
    return {
      ...state, pocketed, groups,
      phase: 'free-ball', currentPlayer: opp,
      message: '犯规！对方获得自由球'
    }
  }

  const pottedMyBalls = pocketedOthers.some(
    (id) => groups[me] === null || ballGroup(id) === groups[me]
  )
  if (pottedMyBalls) {
    return { ...state, pocketed, groups, phase: 'play', message: '进球！继续击球' }
  }
  return {
    ...state, pocketed, groups,
    phase: 'play', currentPlayer: opp,
    message: pocketedOthers.length > 0 ? '对方球入袋，换对方击球' : '换对方击球'
  }
}

export function confirmCuePlaced(state: GameState): GameState {
  if (state.phase !== 'free-ball') return state
  return { ...state, phase: 'play', message: `玩家${state.currentPlayer + 1}击球` }
}
