// 九球规则模块测试:顺序制(必须先碰最小号)、任意合法进球继续、打进 9 号即胜(含借球/开球直接进)、
// 犯规(白球进袋/未先碰最小号/无触球后碰库)→ 对方任意位置自由球;计分进 n 号 +n(仅 HUD,Rack 胜负制)。
// 全局蓝图出处:docs/superpowers/plans/2026-08-14-multi-game-modes.md「全局接口蓝图」
import { describe, expect, it } from 'vitest'
import { applyShot, confirmCuePlaced, createGame, legalTargets, placeCueConstraint } from './nineball'
import type { NineBallState } from './nineball'

// 带默认值的击球结果构造器:默认无碰库、无进球、无触球后碰库;
// 合法碰库场景显式传 railAfterContact: true(ShotOutcome.railAfterContact 为必填,
// 无进球须碰库按标准规则用触球后碰库判定,语义同八球)
const shot = (s: NineBallState, over: Partial<Parameters<typeof applyShot>[1]> = {}) =>
  applyShot(s, { firstContactId: null, railContact: false, railAfterContact: false, pocketedIds: [], ...over })

describe('nineball', () => {
  it('开球:break 阶段,白球开球线后摆放约束', () => {
    const g = createGame('ai')
    expect(g.rule).toBe('nineball')
    expect(g.phase).toBe('break')
    expect(g.currentPlayer).toBe(0)
  })

  it('legalTargets = 最小在台球', () => {
    const g = { ...createGame('ai'), phase: 'play' as const, onBreak: false }
    expect(legalTargets(g)).toEqual([1])
    // 3 号已进,最小在台为 4
    expect(legalTargets({ ...g, phase: 'play', pocketed: [1, 2, 3] })).toEqual([4])
  })

  it('顺序合法:先碰最小号且进球,继续击球', () => {
    const g = { ...createGame('ai'), phase: 'play' as const, onBreak: false }
    const n = shot(g, { firstContactId: 1, railContact: true, railAfterContact: true, pocketedIds: [1] })
    expect(n.phase).toBe('play')
    expect(n.currentPlayer).toBe(0)
    expect(n.scores[0]).toBe(1)
  })

  it('未先碰最小号犯规,对方任意位置自由球', () => {
    const g = { ...createGame('ai'), phase: 'play' as const, onBreak: false }
    const n = shot(g, { firstContactId: 3, railContact: true, railAfterContact: true, pocketedIds: [] })
    expect(n.phase).toBe('free-ball')
    expect(n.currentPlayer).toBe(1)
  })

  it('无碰库且无进球犯规(非开球)', () => {
    const g = { ...createGame('ai'), phase: 'play' as const, onBreak: false }
    const n = shot(g, { firstContactId: 1 })
    expect(n.phase).toBe('free-ball')
  })

  it('借球打进 9 号获胜', () => {
    const g = { ...createGame('ai'), phase: 'play' as const, onBreak: false }
    const n = shot(g, { firstContactId: 1, railContact: true, railAfterContact: true, pocketedIds: [9] })
    expect(n.phase).toBe('game-over')
    expect(n.winner).toBe(0)
  })

  it('开球直接进 9 号获胜', () => {
    const n = shot(createGame('ai'), { firstContactId: 1, railContact: true, railAfterContact: true, pocketedIds: [9] })
    expect(n.phase).toBe('game-over')
    expect(n.winner).toBe(0)
  })

  it('开球犯规(白球进袋)对方任意位置自由球', () => {
    const n = shot(createGame('ai'), { firstContactId: 1, railContact: true, railAfterContact: true, pocketedIds: [0] })
    expect(n.phase).toBe('free-ball')
    expect(n.currentPlayer).toBe(1)
  })

  it('开球洗袋后的自由球约束为任意位置(非开球线后)', () => {
    const n = shot(createGame('ai'), { firstContactId: 1, railContact: true, railAfterContact: true, pocketedIds: [0] })
    expect(placeCueConstraint(n)).toBe('free')
  })

  it('confirmCuePlaced 从 free-ball 进入 play', () => {
    const g = { ...createGame('ai'), phase: 'free-ball' as const, currentPlayer: 1 as 0 | 1 }
    expect(confirmCuePlaced(g).phase).toBe('play')
  })

  it('犯规后进球不定目标:对方自由球后从最小号继续', () => {
    // 犯规杆打进 3 号,下一杆最小号仍是 1(3 号留在袋内)
    const g = { ...createGame('ai'), phase: 'play' as const, onBreak: false }
    const n = shot(g, { firstContactId: 4, railContact: true, railAfterContact: true, pocketedIds: [3] })
    expect(n.phase).toBe('free-ball')
    expect(legalTargets({ ...n, phase: 'play' as const })).toEqual([1])
  })

  it('犯规 −50 分(下限钳制 0,不跌为负)', () => {
    const g = { ...createGame('ai'), phase: 'play' as const, onBreak: false, scores: [60, 0] as [number, number] }
    const n = shot(g, { firstContactId: 3, railContact: true, railAfterContact: true, pocketedIds: [] })
    expect(n.phase).toBe('free-ball')
    expect(n.currentPlayer).toBe(1)
    expect(n.scores).toEqual([10, 0]) // 60 − 50
    // 犯规方分数低于 50 时钳制为 0
    const n2 = shot({ ...n, currentPlayer: 1 as 0 | 1, phase: 'play' as const }, { firstContactId: 4, railContact: true, railAfterContact: true, pocketedIds: [] })
    expect(n2.scores).toEqual([10, 0]) // 0 − 50 → 钳制 0
  })
})
