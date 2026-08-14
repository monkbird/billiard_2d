// 14.1 连续式规则模块测试:叫球叫袋(复用十球语义);每球 +1 分,先到 150 胜;
// 打进第 14 颗触发重摆 14 颗(顶点空位、破坏球留原位);一杆双进清台 → 破坏球=最后进袋球(footSpot);
// 犯规(白球进袋/未碰球/未碰库)罚 1 分给对方 + D 区;开球 2 球碰库(railContactBallIds ≥2 或进球);
// 未按声明进球=Loss of turn(球留袋、换人、不犯规);重摆与胜负独立(先判重摆,score≥150 才胜)。
// 全局蓝图出处:docs/superpowers/plans/2026-08-14-multi-game-modes.md「全局接口蓝图」
import { describe, expect, it } from 'vitest'
import { applyShot, createGame, legalTargets, rerackLayout } from './straight'
import type { StraightState } from './straight'

// play 状态:createGame 后手动进入 play 阶段(声明随 shot 传入;called 由 UI 管理)
const play = { ...createGame('ai'), phase: 'play' as const }
const C = (ballId: number, pocket: number) => ({ ballId, pocket })

describe('straight', () => {
  it('任何在台球都是合法目标', () => {
    expect(legalTargets(play)).toHaveLength(15)
    expect(legalTargets({ ...play, pocketed: [1, 2, 3] } as StraightState)).toHaveLength(12)
  })

  it('按声明进球:+1 分继续击球', () => {
    const n = applyShot(play, { firstContactId: 3, railContact: true, railAfterContact: true, pocketedIds: [3], called: C(3, 0) })
    expect(n.phase).toBe('play')
    expect(n.currentPlayer).toBe(0)
    expect(n.scores[0]).toBe(1)
  })

  it('未按声明进球 = Loss of turn', () => {
    const n = applyShot(play, { firstContactId: 3, railContact: true, railAfterContact: true, pocketedIds: [5], called: C(3, 0) })
    expect(n.phase).toBe('play')
    expect(n.currentPlayer).toBe(1)
  })

  it('携带袋口信息时声明袋口不匹配 = Loss of turn(袋口核验)', () => {
    const n = applyShot(play, { firstContactId: 3, railContact: true, railAfterContact: true, pocketedIds: [3], pocketedPockets: { 3: 2 }, called: C(3, 0) })
    expect(n.phase).toBe('play')
    expect(n.currentPlayer).toBe(1)
  })

  it('犯规:白球进袋罚 1 分给对方 + D 区约束', () => {
    const n = applyShot(play, { firstContactId: 3, railContact: true, railAfterContact: true, pocketedIds: [0], called: C(3, 0) })
    expect(n.phase).toBe('free-ball')
    expect(n.scores[1]).toBe(1)
    expect(n.currentPlayer).toBe(1)
  })

  it('未碰库且无进球犯规', () => {
    const n = applyShot(play, { firstContactId: 3, railContact: false, railAfterContact: false, pocketedIds: [], called: C(3, 0) })
    expect(n.phase).toBe('free-ball')
  })

  it('R1 pin:整杆碰库(railContact=true)但触球后未碰库且无进球 = 犯规', () => {
    const n = applyShot(play, { firstContactId: 3, railContact: true, railAfterContact: false, pocketedIds: [], called: C(3, 0) })
    expect(n.phase).toBe('free-ball')
    expect(n.currentPlayer).toBe(1)
    expect(n.scores[1]).toBe(1)
  })

  it('打进第 14 颗(台面剩 2 颗时进 1 颗)触发重摆,破坏球=台面剩余那颗', () => {
    const near = { ...play, pocketed: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13] } as StraightState
    const n = applyShot(near, { firstContactId: 14, railContact: true, railAfterContact: true, pocketedIds: [14], called: C(14, 0) })
    expect(n.needsRerack).toBe(true)
    expect(n.breakBallId).toBe(15) // 破坏球未进袋,留原位
    expect(n.pocketed).toEqual([]) // 重摆后清空,与台面 15 颗在台一致
  })

  it('一杆同时打进最后两颗(14+15)→ 破坏球(最后进袋者)复位 footSpot,其余 14 颗重摆', () => {
    const near = { ...play, pocketed: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13] } as StraightState
    const n = applyShot(near, { firstContactId: 14, railContact: true, railAfterContact: true, pocketedIds: [14, 15], called: C(14, 0) })
    expect(n.needsRerack).toBe(true)
    expect(n.breakBallId).toBe(15) // 台面全空 → 破坏球 15 由 App 复位到 footSpot
    expect(n.pocketed).toEqual([])
  })

  it('达到 150 分获胜', () => {
    const near = { ...play, scores: [149, 0] } as StraightState
    const n = applyShot(near, { firstContactId: 5, railContact: true, railAfterContact: true, pocketedIds: [5], called: C(5, 0) })
    expect(n.phase).toBe('game-over')
    expect(n.winner).toBe(0)
  })

  it('rerackLayout:破坏球返回空位坐标,顶点留给破坏球', () => {
    const layout = rerackLayout({ ballRadius: 13 })
    expect(layout).toHaveLength(14) // 14 颗进三角,顶点位空出
    const xs = layout.map((p) => p.x)
    expect(Math.max(...xs)).toBeGreaterThan(Math.min(...xs))
  })

  it('开球:2 颗非白球碰库(railContactBallIds)或进球为合法;不满足 = 犯规罚 1 分', () => {
    const g = createGame('ai')
    // 合法:2 球碰库、无进球 → 换对方
    const ok = applyShot(g, { firstContactId: 1, railContact: true, railAfterContact: true, pocketedIds: [], railContactBallIds: [1, 4] })
    expect(ok.phase).toBe('play')
    expect(ok.currentPlayer).toBe(1)
    // 犯规:仅 1 球碰库、无进球 → 对方 +1 分,D 区
    const foul = applyShot(g, { firstContactId: 1, railContact: true, railAfterContact: true, pocketedIds: [], railContactBallIds: [1] })
    expect(foul.phase).toBe('free-ball')
    expect(foul.scores[1]).toBe(1)
  })

  it('开球进球:+1 分继续击球(开球不是叫球,跳过 called 校验)', () => {
    const g = createGame('ai')
    const n = applyShot(g, { firstContactId: 1, railContact: true, railAfterContact: true, pocketedIds: [3], called: undefined })
    expect(n.phase).toBe('play')
    expect(n.currentPlayer).toBe(0)
    expect(n.scores[0]).toBe(1)
  })
})
