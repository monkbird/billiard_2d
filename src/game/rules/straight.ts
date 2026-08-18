// 14.1 连续式规则模块:RuleModule 接口实现(判别联合 GameState 的 straight 成员)。
// 规则要点(spec 4.4 + 评审修订):叫球叫袋(复用十球语义)——按声明(球 id + 袋口)进球继续击球,
// 未按声明进球 = Loss of turn:球留袋、换对方、不犯规、不给自由球;每球 +1 分,先到 150 胜;
// 打进第 14 颗触发重摆(breakBallId = 台面剩余那颗,留原位;顶点位空出),pocketed 清空与台面一致;
// 一杆双进清台(14+15 同杆)→ breakBallId = 最后进袋球(App 层复位 footSpot);重摆与胜负独立(先判重摆,≥150 判胜);
// 犯规(白球进袋/未碰球/无进球且触球后未碰库)→ 罚 1 分给对方 + D 区(placeCueConstraint free-ball → 'behind-head-string'),
// 犯规进袋球一律 spotPending 摆回置球点(评审修订——旧实现留袋致台面球永久流失、重摆判定
// state.pocketed.length>=14 被犯规洗袋污染提前触发;摆回后台面球数与合法进球一致);
// 开球不是叫球(WPA):跳过 called 校验;开球合法性 = railContactBallIds 中非白球 ≥2 颗碰库或有进球;
// ballStyle 同八球(1-15 实色/条纹带号码徽章)。
// 全局蓝图出处:docs/superpowers/plans/2026-08-14-multi-game-modes.md「全局接口蓝图」
import type { Ball } from '../types'
import { rackBalls as tableRackBalls } from '../table'
import type { TableGeom } from '../table'
import type { BallAppearance, BaseGameState, MatchMode, ShotOutcome } from './types'
import { BALL_COLOR, hexRgb } from '../render/textures'
import { TABLE_H, TABLE_W } from '../physics/constants'
import type { Vec2 } from '../physics/vec'
import { placeBall, placeCueBall } from '../physics/engine'
import type { Simulation } from '../physics/engine'

// 14.1 变体状态:pocketed 继承自 BaseGameState,变体追加 scores/target(150)/breakBallId(重摆破坏球)/
// called(当前声明,UI 管理)/spotPending(犯规进袋球,待 App 摆回置球点)
export interface StraightState extends BaseGameState {
  rule: 'straight'
  scores: [number, number]
  target: number
  breakBallId: number | null
  called: { ballId: number; pocket: number } | null
  spotPending: number[]
}

export function createGame(mode: MatchMode): StraightState {
  return {
    rule: 'straight',
    mode,
    phase: 'break',
    currentPlayer: 0,
    pocketed: [],
    winner: null,
    message: '开球!白球在开球线后',
    needsRerack: false,
    scores: [0, 0],
    target: 150,
    breakBallId: null,
    called: null,
    spotPending: []
  }
}

// 14.1 无顺序制:任何在台球均为合法目标
export function legalTargets(state: StraightState): number[] {
  return [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15].filter((id) => !state.pocketed.includes(id))
}

export function applyShot(state: StraightState, o: ShotOutcome): StraightState {
  if (state.phase === 'game-over') return state
  const cuePocketed = o.pocketedIds.includes(0)
  const pocketedOthers = o.pocketedIds.filter((id) => id !== 0)
  const first = o.firstContactId
  const called = o.called ?? null
  const me = state.currentPlayer

  // 犯规判定(同十球):白球进袋 / 未碰任何球 / 无进球时无触球后碰库。
  // 无进球须碰库用 railAfterContact(白球先碰库再轻蹭目标球、之后无球碰库且无进球是真实犯规)
  let foul = cuePocketed || first === null
  if (!foul && pocketedOthers.length === 0 && !o.railAfterContact) foul = true

  // 重摆时机(先于胜负判定,评审修正):本杆后台面非白球已进 14 颗(恰剩 1 颗未进)或全部进袋(一杆双进清台)。
  // breakBallId = 台面剩余那颗(留原位);双进清台 → breakId 为 null,取最后进袋球(App 复位 footSpot);
  // pocketed 清空与台面物理一致;scores 保留——重摆与胜负独立。
  // 仅非犯规路径触发(犯规进袋球摆回,不推进清台进度,避免重摆被犯规洗袋提前触发)
  let pocketed = [...state.pocketed]
  let needsRerack = false
  let breakBallId: number | null = null
  let spotPending = [...state.spotPending]
  if (!foul && state.pocketed.length + pocketedOthers.length >= 14) {
    const onTableBefore = legalTargets(state)
    const breakId = onTableBefore.find((id) => !pocketedOthers.includes(id)) ?? null
    needsRerack = true
    breakBallId = breakId ?? pocketedOthers[pocketedOthers.length - 1] ?? null
    pocketed = [] // 重摆后 14 颗全部回台,本次进袋球随重摆回台不记 pocketed
  } else if (pocketedOthers.length > 0) {
    // 非重摆:进袋球永久离台(合法进球/Loss of turn 留袋)
    pocketed = [...pocketed, ...pocketedOthers]
  }

  const scores: [number, number] = [...state.scores]

  // 开球阶段:14.1 开球不是叫球(WPA),跳过 called 校验(未声明不误判 Loss of turn);
  // 开球合法性:railContactBallIds 中非白球 ≥2 颗碰库,或有进球(既有字段,无协议改动)
  if (state.phase === 'break') {
    const twoRails = (o.railContactBallIds?.filter((id) => id !== 0).length ?? 0) >= 2
    const breakFoul = foul || (pocketedOthers.length === 0 && !twoRails)
    if (breakFoul) {
      scores[1 - me] += 1
      // 犯规进袋球摆回置球点,不计分、不推进清台进度
      return {
        ...state, pocketed: state.pocketed, scores, spotPending: [...spotPending, ...pocketedOthers],
        phase: 'free-ball', currentPlayer: (1 - me) as 0 | 1, message: '犯规!对方获得 1 分,白球摆回开球线后'
      }
    }
    if (pocketedOthers.length > 0) {
      scores[me] += pocketedOthers.length
      return { ...state, pocketed, scores, spotPending, needsRerack, breakBallId, phase: 'play', message: '开球进球,继续击球' }
    }
    return {
      ...state, pocketed, scores, spotPending, needsRerack, breakBallId, phase: 'play',
      currentPlayer: (1 - me) as 0 | 1, message: '换对方击球'
    }
  }

  // 犯规:罚 1 分给对方 + D 区(14.1 犯规后白球 in-hand 在开球线后,无任意位置自由球),
  // 犯规进袋球摆回置球点(评审修订:标准规则犯规进袋球必须摆回,不留袋)
  if (foul) {
    scores[1 - me] += 1
    return {
      ...state, pocketed: state.pocketed, scores, spotPending: [...spotPending, ...pocketedOthers],
      phase: 'free-ball', currentPlayer: (1 - me) as 0 | 1, message: '犯规!对方获得 1 分,白球摆回开球线后'
    }
  }

  // 叫球叫袋:进球匹配声明(球 id + 袋口)→ 每球 +1 分继续击球;
  // 不匹配(进错袋/蒙进非声明球)= Loss of turn:换人、不犯规,
  // 进袋球摆回置球点(评审修订——标准规则未按声明进球摆回;重摆已触发时随重摆回台)
  if (pocketedOthers.length > 0) {
    if (called === null) {
      // 规则层防御:play 阶段未声明目标球(UI 禁止此情况)→ Loss of turn
      return {
        ...state,
        pocketed: needsRerack ? pocketed : state.pocketed,
        scores, spotPending: needsRerack ? spotPending : [...spotPending, ...pocketedOthers],
        needsRerack, breakBallId, phase: 'play',
        currentPlayer: (1 - me) as 0 | 1, message: '未声明目标球,换对方击球'
      }
    }
    const ballOk = pocketedOthers.every((id) => id === called.ballId)
    // 袋口核验:outcome 未携带 pocketedPockets 时不额外校验(规则层测试可省略;
    // 物理层 GameCanvas 始终携带袋口信息,生产路径袋口始终核验)
    const pocketOk = o.pocketedPockets === undefined || o.pocketedPockets[called.ballId] === called.pocket
    if (ballOk && pocketOk) {
      scores[me] += pocketedOthers.length
      // 胜负与重摆独立:先判重摆——本杆同时达 150 与触发重摆时重摆优先(重摆后下杆 ≥150 判胜)
      if (scores[me] >= state.target && !needsRerack) {
        return { ...state, pocketed, scores, spotPending, needsRerack, breakBallId, phase: 'game-over', winner: me, message: '达到 150 分,获胜!' }
      }
      return { ...state, pocketed, scores, spotPending, needsRerack, breakBallId, phase: 'play', message: '进球,继续击球' }
    }
    // 未按声明进球 = Loss of turn:进袋球摆回置球点(重摆已触发则随重摆回台)
    return {
      ...state,
      pocketed: needsRerack ? pocketed : state.pocketed,
      scores, spotPending: needsRerack ? spotPending : [...spotPending, ...pocketedOthers],
      needsRerack, breakBallId, phase: 'play',
      currentPlayer: (1 - me) as 0 | 1, message: '未按声明进球,换对方击球'
    }
  }

  // 无进球:触球后碰库则合法换人;未碰库的犯规已在上方处理
  return {
    ...state, pocketed, scores, spotPending, needsRerack, breakBallId, phase: 'play',
    currentPlayer: (1 - me) as 0 | 1, message: '换对方击球'
  }
}

export function confirmCuePlaced(state: StraightState): StraightState {
  if (state.phase !== 'free-ball') return state
  return { ...state, phase: 'play', message: `玩家${state.currentPlayer + 1}击球` }
}

// 摆球:转发 table.ts 的多模式摆球(14.1/一袋球同八球 15 球三角,白球开球线后)
export function rackBalls(t: TableGeom): Ball[] { return tableRackBalls(t, 'straight') }

// 球型同八球:1-8 实色、9-15 条纹,均带号码徽章
export function ballStyle(id: number): BallAppearance {
  const stripe = id >= 9 && id <= 15
  return { base: hexRgb(BALL_COLOR[id]), stripe, badge: id !== 0 }
}

// 摆放约束:14.1 白球进袋与普通犯规同为 D 区(开球线后),无任意位置自由球;
// free-ball 优先于 break 判断——开球洗袋犯规后 phase 为 'free-ball' 同样返回开球线后
export function placeCueConstraint(state: StraightState): 'behind-head-string' | 'free' {
  if (state.phase === 'free-ball') return 'behind-head-string'
  if (state.phase === 'break') return 'behind-head-string'
  return 'free'
}

// 重摆布局:14 颗球摆回三角(标准 15 位三角去掉顶点位,顶点空出供原位破坏球),
// 行数 2+3+4+5,自第二排起向开球端展开(dir -1,与 table.ts 摆球同构)。
// 传入完整 TableGeom 时以 footSpot 为三角顶点;仅传 ballRadius(测试)时用默认球桌 footSpot
export function rerackLayout(table: { ballRadius: number; footSpot?: Vec2 }): Vec2[] {
  const spacing = table.ballRadius * 2 + 0.2
  const dy = spacing * Math.sin(Math.PI / 3)
  const apexX = table.footSpot ? table.footSpot.x : (3 * TABLE_W) / 4
  const apexY = table.footSpot ? table.footSpot.y : TABLE_H / 2
  const rows = [2, 3, 4, 5]
  const pts: Vec2[] = []
  rows.forEach((c, i) => {
    for (let j = 0; j < c; j++) {
      pts.push({
        x: apexX - (i + 1) * dy,
        y: apexY - ((c - 1) / 2) * spacing + j * spacing
      })
    }
  })
  return pts
}

// 重摆物理（纯函数，Ruling R11 裁决后的实现，由 App needsRerack effect 调用，不触碰 state）：
// 顺序①：白球在 footSpot 的 ±70×50 包围盒（三角区）内 → 先移开球线后（behind-head-string），
//   否则与 14 颗摆位重叠的 placeBall 被拒绝，约 5 颗球留在台外（R11 缺陷 1）；
// 顺序②：14 颗按 rerackLayout 摆回三角（顶点空出）；某摆位被原位破坏球占用（重叠拒绝）
//   → 该球重试摆到空顶点位（footSpot，apex 恒空置），保证 15 颗全部在台（R11 缺陷 2）；
// 顺序③：双进清台特例——破坏球已进袋（breakBallId 不在台上）→ 复位 footSpot（被占 → headSpot 兜底）。
// 破坏球在台时保持原位不动；返回 void，needsRerack/消息由 App 层处理。
// 回归测试：src/game/rules/straight.test.ts「rerackStraight」5 个场景
export function rerackStraight(sim: Simulation, table: TableGeom, breakBallId: number | null): void {
  const cue = sim.balls[0]
  if (Math.abs(cue.pos.x - table.footSpot.x) < 70 && Math.abs(cue.pos.y - table.footSpot.y) < 50) {
    placeCueBall(sim, { ...table.headSpot }, 'behind-head-string')
  }
  const layout = rerackLayout(table)
  const ids = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15].filter((id) => id !== breakBallId)
  ids.forEach((id, i) => {
    if (sim.balls[id] && !placeBall(sim, id, layout[i])) {
      placeBall(sim, id, { ...table.footSpot })
    }
  })
  if (breakBallId !== null && !sim.balls[breakBallId].inPlay) {
    if (!placeBall(sim, breakBallId, table.footSpot)) {
      placeBall(sim, breakBallId, { ...table.headSpot })
    }
  }
}
