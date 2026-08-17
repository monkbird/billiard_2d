// 一袋球规则模块测试:pick-pocket 选袋(foot 端两袋限定,非 foot 袋拒绝);
// 计分按袋归属——进自己袋 +1 续杆,进对方袋算对方 +1 换人;先到 8 颗胜;
// 犯规(白球进袋/未碰球/未碰库)扣自己 1 分(可负),有进球标记拿球复位;
// 犯规杆进袋球全部复位不计分(评审修正 #8);开球只炸散不计分(spotPending 复位,球不消失);
// 15 球全进且无人达 8 → 全量重摆续局(评审修正 #9);legalTargets = 全部在台球。
// R1 裁决:所有 applyShot 对象必带 railAfterContact;无进球时的碰库豁免用
// railAfterContact 判定(白球先碰库再轻蹭目标球、无触球后碰库且无进球是真实犯规)。
// 全局蓝图出处:docs/superpowers/plans/2026-08-14-multi-game-modes.md「全局接口蓝图」
import { describe, expect, it } from 'vitest'
import { applyShot, createGame, pickPocket, legalTargets, FOOT_POCKETS } from './onepocket'
import type { OnePocketState } from './onepocket'
import { FOOT_POCKET_INDICES } from '../table'

describe('onepocket', () => {
  it('FOOT_POCKETS = foot 端两角袋(源自 table.ts 共享常量,非硬编码)', () => {
    expect(FOOT_POCKETS).toEqual([1, 3])
    expect(FOOT_POCKETS).toEqual([...FOOT_POCKET_INDICES])
  })

  it('pick-pocket 阶段:玩家 0 选袋后轮到玩家 1', () => {
    const g = createGame('ai')
    expect(g.phase).toBe('pick-pocket')
    const g1 = pickPocket(g, 1)
    expect(g1.pockets[0]).toBe(1)
    expect(g1.phase).toBe('pick-pocket')
    expect(g1.currentPlayer).toBe(1)
  })

  it('非 foot 袋选择被拒绝', () => {
    const g = createGame('ai')
    expect(pickPocket(g, 0).pockets[0]).toBeNull() // 袋 0(左上)不可选,拒绝
  })

  it('同袋冲突:对方已选该袋口时拒绝(共袋会破坏计分归属)', () => {
    const g = createGame('ai')
    const g1 = pickPocket(g, 1)
    expect(pickPocket(g1, 1).pockets[1]).toBeNull() // 玩家 1 不能选玩家 0 已占的袋
    expect(pickPocket(g1, 3).pockets[1]).toBe(3)    // 选另一 foot 袋正常进入 break
  })

  it('双方选袋完成进入 break', () => {
    const g = createGame('ai')
    const g1 = pickPocket(g, 1)
    const g2 = pickPocket(g1, 3)
    expect(g2.phase).toBe('break')
    expect(g2.pockets).toEqual([1, 3])
  })

  it('进自己袋口 +1,继续击球', () => {
    const g: OnePocketState = { ...createGame('ai'), phase: 'play', pockets: [1, 3], pocketed: [] }
    const n = applyShot(g, { firstContactId: 2, railContact: true, railAfterContact: true, pocketedIds: [2], pocketedPockets: { 2: 1 } })
    expect(n.scores[0]).toBe(1)
    expect(n.currentPlayer).toBe(0)
  })

  it('打进对方袋口算对方 +1', () => {
    const g: OnePocketState = { ...createGame('ai'), phase: 'play', pockets: [1, 3], pocketed: [] }
    const n = applyShot(g, { firstContactId: 2, railContact: true, railAfterContact: true, pocketedIds: [2], pocketedPockets: { 2: 3 } })
    expect(n.scores[1]).toBe(1)
    expect(n.currentPlayer).toBe(1) // 非自己袋进球不续杆
  })

  it('先到 8 颗胜', () => {
    const g: OnePocketState = { ...createGame('ai'), phase: 'play', pockets: [1, 3], scores: [7, 0] }
    const n = applyShot(g, { firstContactId: 2, railContact: true, railAfterContact: true, pocketedIds: [2], pocketedPockets: { 2: 1 } })
    expect(n.phase).toBe('game-over')
    expect(n.winner).toBe(0)
  })

  it('混合进袋双方同时达 8(7:7 → 8:8)→ 胜者为当前玩家', () => {
    // 当前玩家一杆内打进自己袋 1 颗(+1)、对方袋 1 颗(对方 +1):双方同时达线,
    // 实现按 scores[me] 优先判定 → winner = 当前玩家
    const g: OnePocketState = { ...createGame('ai'), phase: 'play', pockets: [1, 3], scores: [7, 7], pocketed: [] }
    const n = applyShot(g, {
      firstContactId: 2, railContact: true, railAfterContact: true,
      pocketedIds: [2, 4], pocketedPockets: { 2: 1, 4: 3 }
    })
    expect(n.scores).toEqual([8, 8])
    expect(n.phase).toBe('game-over')
    expect(n.winner).toBe(0)
  })

  it('犯规杆打进自己袋(白球洗袋):不计分,进袋球全部复位(评审修正 #8)', () => {
    const g: OnePocketState = { ...createGame('ai'), phase: 'play', pockets: [1, 3], pocketed: [], scores: [2, 0] }
    const n = applyShot(g, { firstContactId: 2, railContact: true, railAfterContact: true, pocketedIds: [2, 0], pocketedPockets: { 2: 1 } })
    expect(n.scores[0]).toBe(1) // 2 - 1 = 1,只扣分不加分
    expect(n.spotPending).toContain(2) // 犯规杆进袋球复位,不消失
    expect(n.phase).toBe('free-ball')
  })

  it('犯规:扣自己 1 分(可负),有进球则标记拿球复位', () => {
    // 球 5 已进玩家 0 自己的袋(pocketedBy[0])——犯规后需拿一颗复位到 footSpot
    const g: OnePocketState = {
      ...createGame('ai'), phase: 'play', pockets: [1, 3], pocketed: [5],
      pocketedBy: [[5], []], scores: [2, 0]
    }
    const n = applyShot(g, { firstContactId: 2, railContact: false, railAfterContact: false, pocketedIds: [], pocketedPockets: {} })
    expect(n.scores[0]).toBe(1) // 2 - 1
    expect(n.phase).toBe('free-ball')
    expect(n.spotFromPocket).toBe(true) // 需拿一颗球复位
    expect(n.currentPlayer).toBe(1)
  })

  it('R1 pin:整杆碰库(railContact=true)但触球后未碰库且无进球 = 犯规', () => {
    const g: OnePocketState = { ...createGame('ai'), phase: 'play', pockets: [1, 3], scores: [2, 0] }
    const n = applyShot(g, { firstContactId: 2, railContact: true, railAfterContact: false, pocketedIds: [] })
    expect(n.phase).toBe('free-ball')
    expect(n.scores[0]).toBe(1) // 扣自己 1 分
    expect(n.currentPlayer).toBe(1)
  })

  it('犯规且无进球:只扣分不拿球', () => {
    const g: OnePocketState = { ...createGame('ai'), phase: 'play', pockets: [1, 3], pocketed: [], scores: [2, 0] }
    const n = applyShot(g, { firstContactId: 2, railContact: false, railAfterContact: false, pocketedIds: [] })
    expect(n.scores[0]).toBe(1)
    expect(n.spotFromPocket).toBe(false)
  })

  it('0:0 开局犯规 → 负分 -1:0(犯规扣分可为负)', () => {
    const g: OnePocketState = { ...createGame('ai'), phase: 'play', pockets: [1, 3], pocketed: [] }
    const n = applyShot(g, { firstContactId: null, railContact: false, railAfterContact: false, pocketedIds: [] })
    expect(n.scores).toEqual([-1, 0])
  })

  it('开球:只炸散不计分,但进球标记复位(spotPending,球不消失)', () => {
    const g: OnePocketState = { ...createGame('ai'), phase: 'break', pockets: [1, 3] }
    const n = applyShot(g, { firstContactId: 2, railContact: true, railAfterContact: true, pocketedIds: [5], pocketedPockets: { 5: 1 } })
    expect(n.scores[0]).toBe(0) // 开球进球不计
    expect(n.currentPlayer).toBe(1)
    expect(n.spotPending).toContain(5) // 5 号需摆回置球点,否则台面永久少球
  })

  it('15 球打光且双方均未达 8 分(犯规扣分致分数低于归属数)→ 全量重摆续局,不死锁', () => {
    // 玩家 0 已 9 颗归袋但被犯规扣 2 分 → 7 分;玩家 1 6 颗归袋 6 分;15 全进,无人达 8
    const g: OnePocketState = {
      ...createGame('ai'), phase: 'play', pockets: [1, 3], scores: [7, 6],
      pocketed: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14],
      pocketedBy: [[1, 2, 3, 4, 5, 6, 7, 8], [9, 10, 11, 12, 13, 14]]
    }
    const n = applyShot(g, { firstContactId: 15, railContact: true, railAfterContact: true, pocketedIds: [15], pocketedPockets: { 15: 3 } })
    expect(n.pocketed).toEqual([]) // 全量重摆:pocketed 复位与台面一致(评审修正 #9)
    expect(n.scores).toEqual([7, 7]) // 15 进玩家 1 袋 → 7:7,无人达 8
    expect(n.needsRerack).toBe(true) // 台面无球且无胜者 → 全量重摆续局
    expect(n.winner).toBeNull()
  })

  it('legalTargets = 全部在台球', () => {
    const g: OnePocketState = { ...createGame('ai'), phase: 'play', pockets: [1, 3], pocketed: [1, 2] }
    expect(legalTargets(g)).toHaveLength(13)
  })
})
