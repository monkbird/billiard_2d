// 九球规则模块测试:顺序制(必须先碰最小号)、任意合法进球继续、打进 9 号即胜(含借球/开球直接进)、
// 犯规(白球进袋/未先碰最小号/无触球后碰库)→ 对方任意位置自由球;计分进 n 号 +n(仅 HUD,Rack 胜负制)。
// 全局蓝图出处:docs/superpowers/plans/2026-08-14-multi-game-modes.md「全局接口蓝图」
import { describe, expect, it } from 'vitest'
import { applyShot, confirmCuePlaced, createGame, declarePushOut, legalTargets, placeCueConstraint, resolveChoice } from './nineball'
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

  it('顺序合法:先碰最小号且进球,继续击球并记分(进 n 号 +n)', () => {
    const g = { ...createGame('ai'), phase: 'play' as const, onBreak: false }
    const n = shot(g, { firstContactId: 1, railContact: true, railAfterContact: true, pocketedIds: [1] })
    expect(n.phase).toBe('play')
    expect(n.currentPlayer).toBe(0)
    expect(n.scores).toEqual([1, 0])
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
    const n = shot(createGame('ai'), { firstContactId: 1, railContact: true, railAfterContact: true,
      pocketedIds: [9], headStringCrossBallIds: [1, 2] })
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

  it('犯规杆中的普通目标球保持落袋，只有 9 号复位', () => {
    const g = { ...createGame('ai'), phase: 'play' as const, onBreak: false }
    const n = shot(g, { firstContactId: 4, railContact: true, railAfterContact: true, pocketedIds: [3] })
    expect(n.phase).toBe('free-ball')
    expect(n.spotPending).not.toContain(3)
    expect(n.pocketed).toContain(3)
    expect(legalTargets({ ...n, phase: 'play' as const })).toEqual([1])
  })

  it('开球未进球须至少四颗目标球碰库', () => {
    const legal = shot(createGame('ai'), {
      firstContactId: 1, railContact: true, railAfterContact: true, pocketedIds: [], railContactBallIds: [1, 2, 3, 4], headStringCrossBallIds: [1, 2, 3]
    })
    expect(legal.phase).toBe('play')
    const foul = shot(createGame('ai'), {
      firstContactId: 1, railContact: true, railAfterContact: true, pocketedIds: [], railContactBallIds: [1, 2, 3]
    })
    expect(foul.phase).toBe('free-ball')
  })

  it('犯规进 9 号不判负，9 号复位并给对方自由球', () => {
    const g = { ...createGame('ai'), phase: 'play' as const, onBreak: false }
    const n = shot(g, { firstContactId: 3, railContact: true, railAfterContact: true, pocketedIds: [9] })
    expect(n.winner).toBeNull()
    expect(n.phase).toBe('free-ball')
    expect(n.spotPending).toContain(9)
  })

  it('犯规不扣分:仅对方自由球 + 进袋球摆回(无分玩法)', () => {
    const g = { ...createGame('ai'), phase: 'play' as const, onBreak: false }
    const n = shot(g, { firstContactId: 3, railContact: true, railAfterContact: true, pocketedIds: [] })
    expect(n.phase).toBe('free-ball')
    expect(n.currentPlayer).toBe(1)
    expect(n.scores).toEqual([0, 0])
  })

  it('合法开球后可声明 push out，忽略最小球首碰/碰库并由对手选择', () => {
    const afterBreak = shot(createGame('ai'), { firstContactId: 1, railAfterContact: true, railContactBallIds: [1, 2, 3, 4], headStringCrossBallIds: [1, 2, 3] })
    expect(afterBreak.pushOutAvailable).toBe(true)
    const declared = declarePushOut(afterBreak)
    const pushed = shot(declared, { firstContactId: 8, pocketedIds: [9] })
    expect(pushed.phase).toBe('play')
    expect(pushed.choicePending).toBe(true)
    expect(pushed.spotPending).toContain(9)
    expect(resolveChoice(pushed, true).currentPlayer).toBe(pushed.choiceShooter)
  })

  it('九球无进球开球不足三颗目标球过开球线为非法开球，对手可接受或交还', () => {
    const n = shot(createGame('ai'), {
      firstContactId: 1, railAfterContact: true, railContactBallIds: [1, 2, 3, 4], headStringCrossBallIds: [1, 2]
    })
    expect(n.phase).toBe('play')
    expect(n.choicePending).toBe(true)
    expect(n.phase).not.toBe('free-ball')
    expect(resolveChoice(n, true).currentPlayer).toBe(0)
  })

  it('九球开球三球规则按进袋与过线的不同目标球合计', () => {
    const illegal = shot(createGame('ai'), {
      firstContactId: 1, railAfterContact: true, pocketedIds: [2], headStringCrossBallIds: [3]
    })
    expect(illegal.choicePending).toBe(true) // 进 1 + 过线 1，仍不足三颗
    expect(illegal.pocketed).toContain(2) // 非法开球不是犯规，普通进袋球仍须与物理台面一致
    const legal = shot(createGame('ai'), {
      firstContactId: 1, railAfterContact: true, pocketedIds: [2], headStringCrossBallIds: [2, 3, 4]
    })
    expect(legal.choicePending).toBe(false) // 2 号重复不双算：不同球为 2、3、4
    expect(legal.currentPlayer).toBe(0)
  })

  it('同一玩家连续三次犯规直接输局，合法击球会清零连续犯规', () => {
    const base = { ...createGame('ai'), phase: 'play' as const, foulStreaks: [2, 0] as [number, number] }
    const lost = shot(base, { firstContactId: 2 })
    expect(lost.phase).toBe('game-over')
    expect(lost.winner).toBe(1)
    const legal = shot({ ...base, foulStreaks: [1, 0] }, { firstContactId: 1, railAfterContact: true })
    expect(legal.foulStreaks[0]).toBe(0)
  })
})
