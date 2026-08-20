// 14.1 连续式规则模块:RuleModule 接口实现(判别联合 GameState 的 straight 成员)。
// 规则要点(spec 4.4 + 评审修订):叫球叫袋(复用十球语义)——按声明(球 id + 袋口)进球继续击球,
// 未按声明进球 = Loss of turn:球留袋、换对方、不犯规、不给自由球;每球 +1 分,先到 150 胜;
// 打进第 14 颗触发重摆(breakBallId = 台面剩余那颗,留原位;顶点位空出),pocketed 清空与台面一致;
// 一杆双进清台(14+15 同杆)→ breakBallId = 最后进袋球(App 层复位 footSpot);重摆与胜负独立(先判重摆,≥150 判胜);
// 普通犯规扣本方 1 分；开球犯规扣 2 分；仅白球落袋时对方在开球线后手摆，
// 犯规进袋球一律 spotPending 摆回置球点(评审修订——旧实现留袋致台面球永久流失、重摆判定
// state.pocketed.length>=14 被犯规洗袋污染提前触发;摆回后台面球数与合法进球一致);
// 开球可叫球；未合法叫进球时，白球与至少两颗目标球必须各碰库；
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
  foulStreaks: [number, number]
  breakChoicePending: boolean
  breakFoulPlayer: 0 | 1
  fullRerack: boolean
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
    spotPending: [], foulStreaks: [0, 0], breakChoicePending: false, breakFoulPlayer: 0, fullRerack: false
  }
}

// 14.1 无顺序制:任何在台球均为合法目标
export function legalTargets(state: StraightState): number[] {
  return [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15].filter((id) => !state.pocketed.includes(id))
}

export function applyShot(state: StraightState, o: ShotOutcome): StraightState {
  if (state.phase === 'game-over' || state.breakChoicePending) return state
  const cuePocketed = o.pocketedIds.includes(0)
  const pocketedOthers = o.pocketedIds.filter((id) => id !== 0)
  const first = o.firstContactId
  const called = o.called ?? null
  const me = state.currentPlayer

  // 犯规判定(同十球):白球进袋 / 未碰任何球 / 无进球时无触球后碰库。
  // 无进球须碰库用 railAfterContact(白球先碰库再轻蹭目标球、之后无球碰库且无进球是真实犯规)
  let foul = cuePocketed || first === null
  if (!foul && pocketedOthers.length === 0 && !o.railAfterContact) foul = true

  // 只有合法叫进球才推进清台并可能触发重摆；犯规或未按声明进球都复位，不能误触第 14 球重摆。
  let pocketed = [...state.pocketed]
  let needsRerack = false
  let breakBallId: number | null = null
  let spotPending = [...state.spotPending]
  const acceptLegalPots = () => {
    if (state.pocketed.length + pocketedOthers.length >= 14) {
      const onTableBefore = legalTargets(state)
      const breakId = onTableBefore.find((id) => !pocketedOthers.includes(id)) ?? null
      needsRerack = true
      breakBallId = breakId ?? pocketedOthers[pocketedOthers.length - 1] ?? null
      pocketed = []
    } else {
      pocketed = [...state.pocketed, ...pocketedOthers]
    }
  }

  const scores: [number, number] = [...state.scores]
  const foulStreaks: [number, number] = [...state.foulStreaks]

  // 开球可声明进球；若没有合法叫进球，白球及至少两颗目标球必须各碰库。
  if (state.phase === 'break') {
    const railIds = new Set(o.railContactBallIds ?? [])
    const cueAndTwoObjects = railIds.has(0) && [...railIds].filter((id) => id !== 0).length >= 2
    const calledSuccess = called !== null
      && pocketedOthers.includes(called.ballId)
      && (o.pocketedPockets === undefined || o.pocketedPockets[called.ballId] === called.pocket)
    const breakFoul = cuePocketed || first === null || (!calledSuccess && !cueAndTwoObjects)
    if (breakFoul) {
      scores[me] -= 2
      // 犯规进袋球摆回置球点,不计分、不推进清台进度
      return {
        ...state, pocketed: state.pocketed, scores, spotPending: [...spotPending, ...pocketedOthers],
        phase: cuePocketed ? 'free-ball' : 'play', currentPlayer: (1 - me) as 0 | 1,
        breakChoicePending: true, breakFoulPlayer: me, called: null,
        message: '开球犯规!扣 2 分,对方可接受台面或要求重新开球'
      }
    }
    foulStreaks[me] = 0
    if (calledSuccess) {
      acceptLegalPots()
      scores[me] += pocketedOthers.length
      if (scores[me] >= state.target) {
        return {
          ...state, pocketed: [...state.pocketed, ...pocketedOthers], scores, foulStreaks, spotPending: [],
          needsRerack: false, breakBallId: null, phase: 'game-over', winner: me,
          message: `达到 ${state.target} 分,获胜!`
        }
      }
      return { ...state, pocketed, scores, spotPending, foulStreaks, needsRerack, breakBallId, phase: 'play', message: '开球进球,继续击球' }
    }
    return {
      ...state, pocketed: state.pocketed, scores, foulStreaks,
      spotPending: [...spotPending, ...pocketedOthers], needsRerack: false, breakBallId: null, phase: 'play',
      currentPlayer: (1 - me) as 0 | 1,
      message: pocketedOthers.length > 0 ? '未按声明进球,进袋球摆回并换对方击球' : '合法安全开球,换对方击球'
    }
  }

  // 普通犯规扣本方 1 分；只有白球落袋时，对方才在开球线后获得手中球。
  // 犯规进袋球摆回置球点(评审修订:标准规则犯规进袋球必须摆回,不留袋)
  if (foul) {
    scores[me] -= 1
    foulStreaks[me]++
    if (foulStreaks[me] >= 3) {
      scores[me] -= 15
      foulStreaks[me] = 0
      return {
        ...state, scores, foulStreaks, pocketed: [], spotPending: [], called: null,
        needsRerack: true, fullRerack: true, breakBallId: null, phase: 'break', currentPlayer: me,
        message: `玩家${me + 1}连续三次犯规,追加扣 15 分并重新开球`
      }
    }
    return {
      ...state, pocketed: state.pocketed, scores, foulStreaks, spotPending: [...spotPending, ...pocketedOthers],
      phase: cuePocketed ? 'free-ball' : 'play', currentPlayer: (1 - me) as 0 | 1,
      message: foulStreaks[me] === 2 ? `犯规!扣 1 分;玩家${me + 1}已连续两次犯规`
        : cuePocketed ? '犯规!扣 1 分,对方开球线后自由球' : '犯规!扣 1 分,换对方击球'
    }
  }
  foulStreaks[me] = 0

  // 叫球叫袋:进球匹配声明(球 id + 袋口)→ 每球 +1 分继续击球;
  // 不匹配(进错袋/蒙进非声明球)= Loss of turn:换人、不犯规,
  // 未按声明进球全部摆回置球点，不计分。
  if (pocketedOthers.length > 0) {
    if (called === null) {
      // 规则层防御:play 阶段未声明目标球(UI 禁止此情况)→ Loss of turn
      return {
        ...state,
        pocketed: needsRerack ? pocketed : state.pocketed,
        scores, foulStreaks, spotPending: needsRerack ? spotPending : [...spotPending, ...pocketedOthers],
        needsRerack, breakBallId, phase: 'play',
        currentPlayer: (1 - me) as 0 | 1, message: '未声明目标球,换对方击球'
      }
    }
    // 14.1 只核验声明球是否进入声明袋；同杆附带进球同样有效并计分。
    const ballOk = pocketedOthers.includes(called.ballId)
    // 袋口核验:outcome 未携带 pocketedPockets 时不额外校验(规则层测试可省略;
    // 物理层 GameCanvas 始终携带袋口信息,生产路径袋口始终核验)
    const pocketOk = o.pocketedPockets === undefined || o.pocketedPockets[called.ballId] === called.pocket
    if (ballOk && pocketOk) {
      acceptLegalPots()
      scores[me] += pocketedOthers.length
      // 先到目标分立即获胜。若本杆恰好同时触发第 14 球重摆，终局优先，不再做无意义重摆；
      // pocketed 保留真实终局台面，避免 UI 在结束画面错误显示全部球已回台。
      if (scores[me] >= state.target) {
        return {
          ...state,
          pocketed: [...state.pocketed, ...pocketedOthers],
          scores, foulStreaks,
          spotPending: [],
          needsRerack: false,
          breakBallId: null,
          phase: 'game-over', winner: me, message: `达到 ${state.target} 分,获胜!`
        }
      }
      return { ...state, pocketed, scores, foulStreaks, spotPending, needsRerack, breakBallId, phase: 'play', message: '进球,继续击球' }
    }
    // 未按声明进球 = Loss of turn：进袋球摆回，且不得触发第 14 球重摆。
    return {
      ...state,
      pocketed: needsRerack ? pocketed : state.pocketed,
      scores, foulStreaks, spotPending: needsRerack ? spotPending : [...spotPending, ...pocketedOthers],
      needsRerack, breakBallId, phase: 'play',
      currentPlayer: (1 - me) as 0 | 1, message: '未按声明进球,换对方击球'
    }
  }

  // 无进球:触球后碰库则合法换人;未碰库的犯规已在上方处理
  return {
    ...state, pocketed, scores, foulStreaks, spotPending, needsRerack, breakBallId, phase: 'play',
    currentPlayer: (1 - me) as 0 | 1, message: '换对方击球'
  }
}

export function resolveBreakChoice(state: StraightState, replay: boolean): StraightState {
  if (!state.breakChoicePending) return state
  if (replay) {
    return { ...state, breakChoicePending: false, currentPlayer: state.breakFoulPlayer, phase: 'break',
      spotPending: [], called: null, message: `玩家${state.breakFoulPlayer + 1}重新开球` }
  }
  return { ...state, breakChoicePending: false, called: null,
    message: `玩家${state.currentPlayer + 1}接受当前台面` }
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

// 摆放约束:14.1 只有白球进袋才进入手中球阶段，并限制在开球线后；
// free-ball 优先于 break 判断——开球洗袋犯规后 phase 为 'free-ball' 同样返回开球线后
export function placeCueConstraint(state: StraightState): 'behind-head-string' | 'free' {
  if (state.phase === 'free-ball') return 'behind-head-string'
  if (state.phase === 'break') return 'behind-head-string'
  return 'free'
}

// 重摆布局:14 颗球摆回三角(标准 15 位三角去掉顶点位,顶点空出供原位破坏球),
// 行数 2+3+4+5,自第二排起向顶库端展开(dir +1,与 table.ts 摆球同构)。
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
        x: apexX + (i + 1) * dy,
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
