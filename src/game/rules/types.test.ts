import { describe, expect, it } from 'vitest'
import type { GameState, Rule } from './types'

describe('GameState 判别联合', () => {
  it('八球变体携带 rule 判别与八球专用字段', () => {
    const s = { rule: 'eightball', groups: [null, null], scores: [0, 0], streak: 0 } as GameState
    expect(s.rule).toBe('eightball')
    if (s.rule === 'eightball') {
      expect(s.groups).toHaveLength(2)
      expect(s.streak).toBe(0)
    }
  })
  it('Rule 枚举六种玩法', () => {
    const rules: Rule[] = ['eightball', 'nineball', 'tenball', 'snooker', 'straight', 'onepocket']
    expect(rules).toHaveLength(6)
  })
})
