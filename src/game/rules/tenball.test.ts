// 十球规则模块测试:严格顺序制 + 叫球叫袋(called-shot)。要点(spec 4.2):
// 顺序制必须先碰最小号;按声明(球 id + 袋口)进球继续击球,进 n 号 +n 分(仅 HUD,Rack 胜负制);
// 未按声明进球(进错袋/蒙进非目标)= Loss of turn:球留袋、换对方、不犯规、不给自由球;
// 犯规(白球进袋/未先碰最小号/无进球且无触球后碰库)→ 对方任意位置自由球;
// 打进 10 号(是顺序目标且按声明)获胜;开球进 10 号重摆重开不判胜;
// Open Break 开球无需叫袋(break 阶段跳过 called 校验,未声明不误判 Loss of turn)。
// 全局蓝图出处:docs/superpowers/plans/2026-08-14-multi-game-modes.md「全局接口蓝图」
import { describe, expect, it } from 'vitest'
import { applyShot, createGame, legalTargets } from './tenball'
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

  it('未按声明进球(进错袋)= Loss of turn:换对方、无自由球、球摆回(评审修订)', () => {
    const n = applyShot(play, { firstContactId: 1, railContact: true, railAfterContact: true, pocketedIds: [1], pocketedPockets: { 1: 0 }, called: C(1, 3) })
    expect(n.phase).toBe('play')
    expect(n.currentPlayer).toBe(1)
    expect(n.pocketed).not.toContain(1) // 球不再留袋
    expect(n.spotPending).toContain(1) // 摆回置球点(App 层复位)
    expect(n.scores).toEqual([0, 0]) // 不按声明进球不计分
  })

  it('蒙进非目标球 = Loss of turn,球摆回', () => {
    const n = applyShot(play, { firstContactId: 1, railContact: true, railAfterContact: true, pocketedIds: [3], called: C(1, 0) })
    expect(n.phase).toBe('play')
    expect(n.currentPlayer).toBe(1)
    expect(n.scores).toEqual([0, 0])
    expect(n.spotPending).toContain(3)
    expect(n.pocketed).not.toContain(3)
  })

  it('play 阶段未声明目标球(规则层防御,UI 禁止)= Loss of turn,球摆回', () => {
    const n = applyShot(play, { firstContactId: 1, railContact: true, railAfterContact: true, pocketedIds: [1], called: undefined })
    expect(n.phase).toBe('play')
    expect(n.currentPlayer).toBe(1)
    expect(n.pocketed).not.toContain(1)
    expect(n.spotPending).toContain(1) // 摆回,不再留袋
  })

  it('犯规进袋球摆回置球点(标准规则,评审修订)', () => {
    // 未先碰最小号犯规但 1 号进袋(撞袋):球摆回、不计分、对方自由球
    const n = applyShot(play, { firstContactId: 3, railContact: true, railAfterContact: true, pocketedIds: [1], called: C(1, 0) })
    expect(n.phase).toBe('free-ball')
    expect(n.spotPending).toContain(1)
    expect(n.pocketed).not.toContain(1)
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
    const retry = applyShot({ ...n, currentPlayer: 0 as const, spotPending: [] }, {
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
    const toTen = { ...n, spotPending: [], pocketed: [1, 2, 3, 4, 5, 6, 7, 8, 9], currentPlayer: 0 as const } as TenBallState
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

  it('开球进 10 号:重摆重开,不判胜', () => {
    const g = createGame('ai')
    const n = applyShot(g, { firstContactId: 1, railContact: true, railAfterContact: true, pocketedIds: [10], called: C(1, 0) })
    expect(n.needsRerack).toBe(true)
    expect(n.phase).toBe('break')
    expect(n.winner).toBeNull()
  })

  it('开球进球合法续杆(Open Break 无需叫袋,called 为 null 不误判 Loss of turn)', () => {
    const g = createGame('ai')
    const n = applyShot(g, { firstContactId: 1, railContact: true, railAfterContact: true, pocketedIds: [3], called: undefined })
    expect(n.phase).toBe('play')
    expect(n.currentPlayer).toBe(0)
    expect(n.scores).toEqual([3, 0]) // 开球进 3 号 +3
  })
})
