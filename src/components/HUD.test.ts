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
  it('八球/九球/十球为无分玩法,不显示比分', () => {
    const eight: GameState = { ...base, rule: 'eightball', groups: [null, null], scores: [0, 0], streak: 0 }
    expect(formatScore(eight)).toBe('')
    const nine: GameState = { ...base, rule: 'nineball', scores: [0, 0], onBreak: false }
    expect(formatScore(nine)).toBe('')
    const ten: GameState = { ...base, rule: 'tenball', scores: [0, 0], called: null }
    expect(formatScore(ten)).toBe('')
  })

  it('14.1 显示进度分(当前分 / 150 目标)', () => {
    const g: GameState = { ...base, rule: 'straight', scores: [12, 8], target: 150, breakBallId: null, called: null }
    expect(formatScore(g)).toBe('12 / 150')
  })

  it('一袋球显示进度分(当前分 / 8,允许负分)', () => {
    const g: GameState = {
      ...base, rule: 'onepocket', scores: [3, -1], pockets: [1, 3],
      ballsToWin: [8, 8], pocketedBy: [[], []], spotFromPocket: false, spotPending: []
    }
    expect(formatScore(g)).toBe('3 / 8')
  })

  it('斯诺克显示真实比分(罚分制,如 57 : 45)', () => {
    const g: GameState = {
      ...base, rule: 'snooker', scores: [57, 45], redsLeft: 0, colorOn: 21,
      freeBall: null, spotPending: [], currentColorIdx: 5, replayBlack: false
    }
    expect(formatScore(g)).toBe('57 : 45')
  })
})
