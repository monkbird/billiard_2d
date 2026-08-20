import { describe, expect, it } from 'vitest'
import { formatScore } from './HUD'
import type { GameState } from '../game/rules/types'

const base = {
  mode: 'ai' as const,
  phase: 'break' as const,
  currentPlayer: 0 as const,
  pocketed: [],
  winner: null,
  message: '',
  needsRerack: false
}

describe('formatScore(比分按 rule 分发,无分玩法契约保护)', () => {
  it('八球显示街机分、九球/十球显示进 n 号累计(Rack 胜负制,仅展示)', () => {
    const eight: GameState = { ...base, rule: 'eightball', groups: [null, null], scores: [1250, 300], streak: 2, called: null,
      breakChoicePending: false, breakChoicePlayer: 0, breakCueBehindHead: false, spotPending: [] }
    expect(formatScore(eight)).toBe('1250 : 300')
    const nine: GameState = { ...base, rule: 'nineball', scores: [12, 3], onBreak: false, spotPending: [], foulStreaks: [0, 0], pushOutAvailable: false, pushOutActive: false, choicePending: false, choiceShooter: 0 }
    expect(formatScore(nine)).toBe('12 : 3')
    const ten: GameState = { ...base, rule: 'tenball', scores: [10, 0], called: null, spotPending: [], foulStreaks: [0, 0], pushOutAvailable: false, pushOutActive: false, choicePending: false, choiceShooter: 0 }
    expect(formatScore(ten)).toBe('10 : 0')
  })

  it('14.1 显示进度分(当前分 / 150 目标)', () => {
    const g: GameState = { ...base, rule: 'straight', scores: [12, 8], target: 150, breakBallId: null, called: null, spotPending: [], foulStreaks: [0, 0], breakChoicePending: false, breakFoulPlayer: 0, fullRerack: false }
    expect(formatScore(g)).toBe('12 / 150 : 8 / 150')
  })

  it('一袋球显示进度分(当前分 / 8,允许负分)', () => {
    const g: GameState = {
      ...base, rule: 'onepocket', scores: [3, -1], pockets: [1, 3],
      ballsToWin: [8, 8], pocketedBy: [[], []], spotFromPocket: false, spotPending: []
    }
    expect(formatScore(g)).toBe('3 / 8 : -1 / 8')
  })

  it('斯诺克显示真实比分(罚分制,如 57 : 45)', () => {
    const g: GameState = {
      ...base, rule: 'snooker', scores: [57, 45], redsLeft: 0, colorOn: 21,
      freeBall: null, freeBallPending: false, spotPending: [], currentColorIdx: 5,
      colorSeqActive: true, replayBlack: false, missPending: false, missFoulPlayer: 0
    }
    expect(formatScore(g)).toBe('57 : 45')
  })
})
