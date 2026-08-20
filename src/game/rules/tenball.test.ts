// 十球规则模块测试:严格顺序制 + 叫球叫袋(called-shot)。要点(spec 4.2):
// 顺序制必须先碰最小号;按声明(球 id + 袋口)进球继续击球,进 n 号 +n 分(仅 HUD,Rack 胜负制);
// 未按声明进球(进错袋/蒙进非目标)= Loss of turn:球留袋、换对方、不犯规、不给自由球;
// 犯规(白球进袋/未先碰最小号/无进球且无触球后碰库)→ 对方任意位置自由球;
// 10 号为最后目标且按声明打进获胜；提前或开球进 10 号只复位 10 号；
// Open Break 开球无需叫袋(break 阶段跳过 called 校验,未声明不误判 Loss of turn)。
// 全局蓝图出处:docs/superpowers/plans/2026-08-14-multi-game-modes.md「全局接口蓝图」
import { describe, expect, it } from 'vitest'
import { applyShot, createGame, declarePushOut, legalTargets, resolveChoice } from './tenball'
import type { TenBallState } from './tenball'

// play 状态:createGame 后手动进入 play 阶段(声明随 shot 传入;onBreak 为九球遗留字段,仅测试辅助)
const play = { ...createGame('ai'), phase: 'play' as const, onBreak: false }
const C = (ballId: number, pocket: number) => ({ ballId, pocket })

describe('tenball', () => {
  it('顺序制:legalTargets = 最小在台球', () => {
    expect(legalTargets(play)).toEqual([1])
    expect(legalTargets({ ...play, pocketed: [1, 2] } as TenBallState)).toEqual([3])
  })

  it('按声明进球(球 id + 袋口匹配):继续击球并记分(进 n 号 +n)', () => {
    const n = applyShot(play, { firstContactId: 1, railContact: true, railAfterContact: true, pocketedIds: [1], pocketedPockets: { 1: 0 }, called: C(1, 0) })
    expect(n.phase).toBe('play')
    expect(n.currentPlayer).toBe(0)
    expect(n.scores).toEqual([1, 0])
  })

  it('未按声明进球(进错袋)= Loss of turn，普通球保持落袋', () => {
    const n = applyShot(play, { firstContactId: 1, railContact: true, railAfterContact: true, pocketedIds: [1], pocketedPockets: { 1: 0 }, called: C(1, 3) })
    expect(n.phase).toBe('play')
    expect(n.currentPlayer).toBe(1)
    expect(n.pocketed).toContain(1)
    expect(n.spotPending).not.toContain(1)
    expect(n.scores).toEqual([0, 0]) // 不按声明进球不计分
  })

  it('蒙进非目标球 = Loss of turn，普通球保持落袋', () => {
    const n = applyShot(play, { firstContactId: 1, railContact: true, railAfterContact: true, pocketedIds: [3], called: C(1, 0) })
    expect(n.phase).toBe('play')
    expect(n.currentPlayer).toBe(1)
    expect(n.scores).toEqual([0, 0])
    expect(n.spotPending).not.toContain(3)
    expect(n.pocketed).toContain(3)
  })

  it('play 阶段未声明目标球(规则层防御,UI 禁止)= Loss of turn，普通球留袋', () => {
    const n = applyShot(play, { firstContactId: 1, railContact: true, railAfterContact: true, pocketedIds: [1], called: undefined })
    expect(n.phase).toBe('play')
    expect(n.currentPlayer).toBe(1)
    expect(n.pocketed).toContain(1)
    expect(n.spotPending).not.toContain(1)
  })

  it('犯规进普通球保持落袋且不计分，只有 10 号复位', () => {
    const n = applyShot(play, { firstContactId: 3, railContact: true, railAfterContact: true, pocketedIds: [1], called: C(1, 0) })
    expect(n.phase).toBe('free-ball')
    expect(n.spotPending).not.toContain(1)
    expect(n.pocketed).toContain(1)
    expect(n.scores).toEqual([0, 0])
  })

  it('死锁回归(评审修订):顺序到 10 号进错袋 → 10 号摆回,序列可继续(旧实现永久留袋死锁)', () => {
    const nearEnd = { ...play, pocketed: [1, 2, 3, 4, 5, 6, 7, 8, 9] } as TenBallState
    const n = applyShot(nearEnd, { firstContactId: 10, railContact: true, railAfterContact: true, pocketedIds: [10], pocketedPockets: { 10: 0 }, called: C(10, 3) })
    expect(n.phase).toBe('play')
    expect(n.currentPlayer).toBe(1) // Loss of turn
    expect(n.spotPending).toContain(10) // 10 号摆回
    expect(n.pocketed).not.toContain(10)
    // 下一杆 10 号仍在台面,合法目标不为空——不死锁
    expect(legalTargets(n)).toEqual([10])
    const retry = applyShot({ ...resolveChoice(n, true), currentPlayer: 0 as const, spotPending: [] }, {
      firstContactId: 10, railContact: true, railAfterContact: true, pocketedIds: [10], pocketedPockets: { 10: 0 }, called: C(10, 0)
    })
    expect(retry.phase).toBe('game-over')
    expect(retry.winner).toBe(0)
  })

  it('死锁回归(评审修订):非顺序蒙进 10 号 → 10 号摆回,顺序推进到 10 时可再打(旧实现永久留袋死锁)', () => {
    // 顺序目标 1 号时借球蒙进 10 号:非声明球 → Loss of turn,10 号摆回
    const n = applyShot(play, { firstContactId: 1, railContact: true, railAfterContact: true, pocketedIds: [10], called: C(1, 0) })
    expect(n.phase).toBe('play')
    expect(n.currentPlayer).toBe(1)
    expect(n.spotPending).toContain(10)
    expect(n.pocketed).not.toContain(10)
    // 顺序推进到 9 号清完后,10 号仍在台 → 可合法目标
    const toTen = { ...resolveChoice(n, true), spotPending: [], pocketed: [1, 2, 3, 4, 5, 6, 7, 8, 9], currentPlayer: 0 as const } as TenBallState
    expect(legalTargets(toTen)).toEqual([10])
    const win = applyShot(toTen, { firstContactId: 10, railContact: true, railAfterContact: true, pocketedIds: [10], pocketedPockets: { 10: 0 }, called: C(10, 0) })
    expect(win.phase).toBe('game-over')
    expect(win.winner).toBe(0)
  })

  it('未先碰最小号犯规:对方任意位置自由球', () => {
    const n = applyShot(play, { firstContactId: 3, railContact: true, railAfterContact: true, pocketedIds: [], called: C(1, 0) })
    expect(n.phase).toBe('free-ball')
    expect(n.currentPlayer).toBe(1)
  })

  it('白球进袋犯规', () => {
    const n = applyShot(play, { firstContactId: 1, railContact: true, railAfterContact: true, pocketedIds: [0], called: C(1, 0) })
    expect(n.phase).toBe('free-ball')
  })

  it('无进球且触球后未碰库犯规(railAfterContact 语义:白球先碰库再蹭球不算)', () => {
    const n = applyShot(play, { firstContactId: 1, railContact: true, railAfterContact: false, pocketedIds: [], called: C(1, 0) })
    expect(n.phase).toBe('free-ball')
    expect(n.currentPlayer).toBe(1)
  })

  it('无进球但触球后碰库:合法,换对方击球(非犯规)', () => {
    const n = applyShot(play, { firstContactId: 1, railContact: true, railAfterContact: true, pocketedIds: [], called: C(1, 0) })
    expect(n.phase).toBe('play')
    expect(n.currentPlayer).toBe(1)
  })

  it('打进 10 号获胜(10 号为合法目标且按声明)', () => {
    const nearEnd = { ...play, pocketed: [1, 2, 3, 4, 5, 6, 7, 8, 9] } as TenBallState
    const n = applyShot(nearEnd, { firstContactId: 10, railContact: true, railAfterContact: true, pocketedIds: [10], pocketedPockets: { 10: 0 }, called: C(10, 0) })
    expect(n.phase).toBe('game-over')
    expect(n.winner).toBe(0)
  })

  it('开球进 10 号:只复位 10 号并继续，不重摆整局', () => {
    const g = createGame('ai')
    const n = applyShot(g, { firstContactId: 1, railContact: true, railAfterContact: true, pocketedIds: [10], called: C(1, 0) })
    expect(n.needsRerack).toBe(false)
    expect(n.phase).toBe('play')
    expect(n.spotPending).toContain(10)
    expect(n.winner).toBeNull()
  })

  it('声明球进指定袋时，附带进普通球不使合法声明失效', () => {
    const n = applyShot(play, {
      firstContactId: 1, railContact: true, railAfterContact: true,
      pocketedIds: [1, 3], pocketedPockets: { 1: 0, 3: 2 }, called: C(1, 0)
    })
    expect(n.currentPlayer).toBe(0)
    expect(n.pocketed).toEqual([1, 3])
    expect(n.scores[0]).toBe(4)
  })

  it('可先碰最小号后组合叫进其他在台球', () => {
    const n = applyShot(play, {
      firstContactId: 1, railContact: true, railAfterContact: true,
      pocketedIds: [3], pocketedPockets: { 3: 2 }, called: C(3, 2)
    })
    expect(n.currentPlayer).toBe(0)
    expect(n.pocketed).toContain(3)
    expect(n.scores[0]).toBe(3)
  })

  it('开球进球合法续杆(Open Break 无需叫袋,called 为 null 不误判 Loss of turn)', () => {
    const g = createGame('ai')
    const n = applyShot(g, { firstContactId: 1, railContact: true, railAfterContact: true, pocketedIds: [3], called: undefined })
    expect(n.phase).toBe('play')
    expect(n.currentPlayer).toBe(0)
    expect(n.scores).toEqual([3, 0]) // 开球进 3 号 +3
  })

  it('开球未进球须至少四颗目标球碰库', () => {
    const g = createGame('ai')
    const legal = applyShot(g, {
      firstContactId: 1, railContact: true, railAfterContact: true, pocketedIds: [], railContactBallIds: [1, 2, 3, 4]
    })
    expect(legal.phase).toBe('play')
    const foul = applyShot(g, {
      firstContactId: 1, railContact: true, railAfterContact: true, pocketedIds: [], railContactBallIds: [1, 2, 3]
    })
    expect(foul.phase).toBe('free-ball')
  })

  it('合法开球后 push out 无需叫袋，完成后由对手选择击球人', () => {
    const afterBreak = applyShot(createGame('ai'), {
      firstContactId: 1, railContact: true, railAfterContact: true, pocketedIds: [], railContactBallIds: [1, 2, 3, 4]
    })
    const declared = declarePushOut(afterBreak)
    const pushed = applyShot(declared, { firstContactId: 8, railContact: false, railAfterContact: false, pocketedIds: [] })
    expect(pushed.choicePending).toBe(true)
    expect(resolveChoice(pushed, false).currentPlayer).toBe(pushed.currentPlayer)
  })

  it('未按声明进球不是自动换手，而是由对手选择自己打或交还', () => {
    const n = applyShot(play, {
      firstContactId: 1, railContact: true, railAfterContact: true,
      pocketedIds: [2], pocketedPockets: { 2: 1 }, called: C(1, 0)
    })
    expect(n.choicePending).toBe(true)
    expect(resolveChoice(n, true).currentPlayer).toBe(0)
    expect(resolveChoice(n, false).currentPlayer).toBe(1)
  })

  it('连续三次犯规输掉当前局', () => {
    const g: TenBallState = { ...play, foulStreaks: [2, 0] }
    const n = applyShot(g, { firstContactId: 2, railContact: false, railAfterContact: false, pocketedIds: [] })
    expect(n.phase).toBe('game-over')
    expect(n.winner).toBe(1)
  })
})
