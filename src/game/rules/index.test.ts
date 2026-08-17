import { describe, expect, it } from 'vitest'
import { RULES } from './index'

describe('RULES 注册表', () => {
  it('阶段 0 至少登记八球', () => {
    const s = RULES.eightball.createGame('ai')
    expect(s.rule).toBe('eightball')
    expect(s.phase).toBe('break')
  })

  it('nineball 已登记,createGame 判别正确', () => {
    const s = RULES.nineball.createGame('ai')
    expect(s.rule).toBe('nineball')
  })

  it('tenball 已登记', () => {
    expect(RULES.tenball.createGame('ai').rule).toBe('tenball')
  })

  it('straight 已登记', () => {
    expect(RULES.straight.createGame('ai').rule).toBe('straight')
  })

  it('onepocket 已登记', () => {
    expect(RULES.onepocket.createGame('ai').rule).toBe('onepocket')
  })

  it('snooker 已登记', () => {
    expect(RULES.snooker.createGame('ai').rule).toBe('snooker')
  })
})
