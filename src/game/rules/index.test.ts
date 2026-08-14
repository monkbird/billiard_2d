import { describe, expect, it } from 'vitest'
import { RULES } from './index'

describe('RULES 注册表', () => {
  it('阶段 0 至少登记八球', () => {
    const s = RULES.eightball.createGame('ai')
    expect(s.rule).toBe('eightball')
    expect(s.phase).toBe('break')
  })
})
