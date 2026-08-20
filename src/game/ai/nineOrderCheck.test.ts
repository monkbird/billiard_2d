import { describe, expect, it } from 'vitest'
import { createTable } from '../table'
import { createSimulation, isSettled, placeBall, placeCueBall, shoot, stepSimulation } from '../physics/engine'
import { RULES } from '../rules'
import type { GameState } from '../rules/types'
import { chooseAIShot, chooseBreakShot } from './aiPlayer'
import type { Difficulty } from './aiPlayer'

const table = createTable()

function placeAtFootSpot(sim: ReturnType<typeof createSimulation>, id: number) {
  placeBall(sim, id, { ...table.footSpot })
}

function outcomeOf(sim: ReturnType<typeof createSimulation>) {
  const pocketedPockets: Record<number, number> = {}
  const railContactCounts: Record<number, number> = {}
  for (const e of sim.events) {
    if (e.type === 'pocket' && e.pocketIndex !== undefined) pocketedPockets[e.ballId] = e.pocketIndex
    if (e.type === 'rail') railContactCounts[e.ballId] = (railContactCounts[e.ballId] ?? 0) + 1
  }
  return {
    firstContactId: sim.firstContactId,
    railContact: sim.anyRailContact,
    railAfterContact: sim.railAfterContact,
    pocketedIds: sim.events.filter((e) => e.type === 'pocket').map((e) => e.ballId),
    pocketedPockets,
    railContactBallIds: Object.keys(railContactCounts).map(Number),
    railContactCounts
  }
}

// 回归守卫(2026-08-18):球堆方向修正 + AI 首碰校验后——
// ① 开球必须首碰 1 号(顺序制,旧实现开球先撞球堆尾部 8 号)
// ② AI 全难度打满 20 局,"首碰非目标却进袋"的犯规杆 ≤4 次(旧实现 25 局 8 次,
// 且开局球堆内几乎每杆都打错球——用户报告"2 号没进 AI 直接打 5 号进袋")
// 残余容差 = 极端死锁局面(唯一合法目标被完全贴死,直推/一库/两库 kick 均无线路)
// 的真实台球困境——此时规则层正确判犯规(球摆回 + 对方自由球),对局不受损
describe('nineball AI 顺序制回归(球堆方向 + 首碰校验)', () => {
  it('20 局:开球恒首碰 1 号,打错球进袋犯规杆不回归', () => {
    const r9 = RULES.nineball as never as {
      createGame: (m: string) => GameState
      applyShot: (s: GameState, o: never) => GameState
      legalTargets: (s: GameState) => number[]
      confirmCuePlaced: (s: GameState) => GameState
    }
    let games = 0
    let breakFirstNotOne = 0
    let wrongBallPocket = 0 // 首碰非目标且进袋
    while (games < 20) {
      let state = r9.createGame('ai')
      const sim = createSimulation(RULES.nineball.rackBalls(table), table)
      stepSimulation(sim, 1 / 60)
      let guard = 0
      while (state.phase !== 'game-over' && guard++ < 6000) {
        if (sim.shotActive) { stepSimulation(sim, 1 / 60); continue }
        if (state.phase === 'free-ball') {
          placeCueBall(sim, { ...table.headSpot }, 'free')
          state = r9.confirmCuePlaced(state)
          continue
        }
        const difficulty: Difficulty = (games % 3 === 0 ? 'easy' : games % 3 === 1 ? 'medium' : 'hard') as Difficulty
        const s = state.phase === 'break' ? chooseBreakShot(table) : chooseAIShot(sim.balls[0].pos, sim.balls, table, state, difficulty)
        const target = r9.legalTargets(state)[0] ?? null
        shoot(sim, s.dir, s.power)
        for (let i = 0; i < 30000 && !isSettled(sim); i++) stepSimulation(sim, 1 / 60)
        const outcome = {
          ...outcomeOf(sim),
          ...(state.phase === 'break' ? { headStringCrossBallIds: [1, 2, 3] } : {})
        }
        // 本测试锁定 AI 首碰/目标选择，不重复验证 GameCanvas 的开球线穿越采样；
        // 给开球注入已由规则单测覆盖的合法三球进度，避免进入处置选择状态干扰后续杆。
        const pocketedOthers = outcome.pocketedIds.filter((id) => id !== 0)
        if (state.phase === 'break' && outcome.firstContactId !== 1) breakFirstNotOne++
        const foul = outcome.pocketedIds.includes(0) || outcome.firstContactId === null || outcome.firstContactId !== target
        if (foul && pocketedOthers.length > 0 && outcome.firstContactId !== null && outcome.firstContactId !== target) {
          wrongBallPocket++
        }
        const next = r9.applyShot(state, outcome as never)
        const sp = (next as never as { spotPending: number[] }).spotPending
        if (sp.length > 0) for (const id of sp) placeAtFootSpot(sim, id)
        state = next
      }
      games++
    }
    expect(breakFirstNotOne).toBe(0)
    expect(wrongBallPocket).toBeLessThanOrEqual(4)
  }, 120000)
})
