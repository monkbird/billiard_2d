// 十球规则模块:RuleModule 接口实现(判别联合 GameState 的 tenball 成员)。
// 规则要点(spec 4.2 + 评审修订):严格顺序制必须先碰最小号;叫球叫袋——按声明(球 id + 袋口)
// 进球继续击球,进 n 号 +n 分(仅展示,Rack 胜负制);
// 未按声明进球(进错袋/蒙进非目标)= Loss of turn:换对方、不犯规、不给自由球；
// 普通球保持落袋，只有提前或错误打进的 10 号复位，避免顺序推进后的死锁；
// 犯规(白球进袋/未先碰最小号/无进球且无触球后碰库)→ 对方任意位置自由球,
// 犯规进普通球保持落袋，犯规进 10 号复位；10 号为最后目标且按声明打进才获胜；
// 开球进 10 号仅复位 10 号并继续，不重摆整局；
// Open Break 开球无需叫袋(break 阶段跳过 called 校验,进球合法续杆)。
// 全局蓝图出处:docs/superpowers/plans/2026-08-14-multi-game-modes.md「全局接口蓝图」
import type { Ball } from '../types'
import { rackBalls as tableRackBalls } from '../table'
import type { TableGeom } from '../table'
import type { BallAppearance, BaseGameState, MatchMode, ShotOutcome } from './types'
import { BALL_COLOR, hexRgb } from '../render/textures'

// 十球变体状态:pocketed 继承自 BaseGameState(公共基类),变体追加 scores 与 called(当前声明,UI 管理)
// 与 spotPending(需要复位的 10 号,待 App 摆回置球点)
export interface TenBallState extends BaseGameState {
  rule: 'tenball'
  scores: [number, number]
  called: { ballId: number; pocket: number } | null
  spotPending: number[]
  foulStreaks: [number, number]
  pushOutAvailable: boolean
  pushOutActive: boolean
  choicePending: boolean
  choiceShooter: 0 | 1
}

export function createGame(mode: MatchMode): TenBallState {
  return {
    rule: 'tenball',
    mode,
    phase: 'break',
    currentPlayer: 0,
    pocketed: [],
    winner: null,
    message: '开球！白球请在开球线后摆放',
    needsRerack: false,
    scores: [0, 0],
    called: null,
    spotPending: [],
    foulStreaks: [0, 0], pushOutAvailable: false, pushOutActive: false,
    choicePending: false, choiceShooter: 0
  }
}

// 顺序制:合法目标 = 最小在台球(1-10)
export function legalTargets(state: TenBallState): number[] {
  const onTable = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].filter((id) => !state.pocketed.includes(id))
  return onTable.length ? [Math.min(...onTable)] : []
}

export function applyShot(state: TenBallState, o: ShotOutcome): TenBallState {
  if (state.phase === 'game-over' || state.choicePending) return state
  const cuePocketed = o.pocketedIds.includes(0)
  const pocketedOthers = o.pocketedIds.filter((id) => id !== 0)
  const first = o.firstContactId
  const target = legalTargets(state)[0] ?? null
  const called = o.called ?? null
  const me = state.currentPlayer
  // 犯规判定同九球:白球进袋 / 未碰任何球 / 未先碰最小号 / 无进球时无触球后碰库。
  // "无进球须碰库"按标准规则用触球后碰库 railAfterContact(语义同八球/九球):
  // 白球先碰库再轻蹭目标球、之后无球碰库且无进球是真实犯规;开球与普通杆同一判定
  const pushOut = state.pushOutActive
  let foul = cuePocketed || (!pushOut && (first === null || first !== target))
  if (!foul && !pushOut && pocketedOthers.length === 0 && !o.railAfterContact) foul = true
  if (!foul && state.phase === 'break' && pocketedOthers.length === 0) {
    const objectRails = new Set((o.railContactBallIds ?? []).filter((id) => id !== 0))
    if (objectRails.size < 4) foul = true
  }

  const scores: [number, number] = [...state.scores]
  const foulStreaks: [number, number] = [...state.foulStreaks]
  const pocketed = [...state.pocketed]
  let spotPending = [...state.spotPending]
  const opp = (1 - me) as 0 | 1
  const baseFlags = { pushOutAvailable: false, pushOutActive: false, choicePending: false, called: null }
  const foulResult = (down: number[], pending: number[], message: string): TenBallState => {
    foulStreaks[me]++
    if (foulStreaks[me] >= 3) {
      return { ...state, ...baseFlags, pocketed: down, scores, spotPending: pending, foulStreaks,
        phase: 'game-over', winner: opp, currentPlayer: opp,
        message: `玩家${me + 1}连续三次犯规,玩家${opp + 1}获胜!` }
    }
    return { ...state, ...baseFlags, pocketed: down, scores, spotPending: pending, foulStreaks,
      phase: 'free-ball', currentPlayer: opp,
      message: foulStreaks[me] === 2 ? `${message};玩家${me + 1}已连续两次犯规` : message }
  }

  if (pushOut && !foul) {
    foulStreaks[me] = 0
    return { ...state, ...baseFlags,
      pocketed: [...pocketed, ...pocketedOthers.filter((id) => id !== 10)], scores,
      spotPending: pocketedOthers.includes(10) ? [...spotPending, 10] : spotPending, foulStreaks,
      phase: 'play', currentPlayer: opp, choicePending: true, choiceShooter: me,
      message: `推杆完成,玩家${opp + 1}选择自己击球或交还` }
  }
  foulStreaks[me] = foul ? foulStreaks[me] : 0

  // 开球阶段:Open Break 无需叫袋,跳过 called 校验(未声明不误判 Loss of turn)
  if (state.phase === 'break') {
    const tenOnBreak = pocketedOthers.includes(10)
    const otherDown = pocketedOthers.filter((id) => id !== 10)
    // WPA：开球进 10 号只摆回 10 号，不重摆整局；其余球保持落袋。
    if (foul) {
      return foulResult([...pocketed, ...otherDown], tenOnBreak ? [...spotPending, 10] : spotPending, '犯规!对方获得自由球')
    }
    if (pocketedOthers.length > 0) {
      scores[me] += otherDown.reduce((s, id) => s + id, 0)
      return {
        ...state, ...baseFlags, pocketed: [...pocketed, ...otherDown], scores,
        spotPending: tenOnBreak ? [...spotPending, 10] : spotPending,
        foulStreaks, pushOutAvailable: true, phase: 'play', message: tenOnBreak ? '开球进 10 号,10 号摆回,继续击球' : '进球,继续击球'
      }
    }
    return {
      ...state, ...baseFlags, pocketed, scores, foulStreaks, phase: 'play', currentPlayer: opp,
      pushOutAvailable: true, message: '换对方击球'
    }
  }

  const tenIn = pocketedOthers.includes(10)
  // 犯规优先：普通球保持落袋，10 号复位，对方任意位置自由球。
  // 不能因关键球同时落袋把普通犯规升级为直接判负。
  if (foul) {
    const tenToSpot = pocketedOthers.includes(10) ? [10] : []
    const otherDown = pocketedOthers.filter((id) => id !== 10)
    return foulResult([...pocketed, ...otherDown], [...spotPending, ...tenToSpot], '犯规!对方获得自由球')
  }

  // 合法打进 10 号:10 号是顺序目标且按声明(球 id + 袋口)进袋 → 获胜
  if (tenIn && target === 10 && called !== null && called.ballId === 10 && o.pocketedPockets?.[10] === called.pocket) {
    scores[me] += 10 // 获胜杆照记分(仅展示;胜负由 winner 判定)
    return { ...state, ...baseFlags, pocketed: [...pocketed, ...pocketedOthers], scores, foulStreaks, phase: 'game-over', winner: me, message: '打进 10 号,获胜!' }
  }

  // 叫球叫袋:进球匹配声明(球 id + 袋口)→ 继续击球并记分;
  // 不匹配(进错袋/蒙进非声明球,含 10 号)→ Loss of turn；普通球留袋，10 号复位
  if (pocketedOthers.length > 0) {
    if (called === null) {
      // 规则层防御:play 阶段未声明目标球(UI 禁止此情况)→ Loss of turn,进袋球摆回
      return {
        ...state, ...baseFlags,
        pocketed: [...pocketed, ...pocketedOthers.filter((id) => id !== 10)],
        scores, spotPending: tenIn ? [...spotPending, 10] : spotPending,
        foulStreaks, phase: 'play', currentPlayer: opp, choicePending: true, choiceShooter: me,
        message: `未声明进球,玩家${opp + 1}选择自己击球或交还`
      }
    }
    // 叫球成功只要求“声明球进入声明袋”。同杆附带进球不应反过来使声明球失效。
    const ballOk = pocketedOthers.includes(called.ballId)
    // 袋口核验:outcome 缺失袋口信息时按不匹配处理(fail-closed;物理层 GameCanvas 始终携带 pocketedPockets)
    const pocketOk = o.pocketedPockets?.[called.ballId] === called.pocket
    if (ballOk && pocketOk) {
      // 非终局阶段意外带进 10 号必须摆回，避免顺序推进后台面已无 10 号的死锁；
      // 其余附带球与声明球均留袋并计展示分。
      const accepted = pocketedOthers.filter((id) => id !== 10)
      const earlyTen = tenIn ? [10] : []
      scores[me] += accepted.reduce((s, id) => s + id, 0)
      return {
        ...state, ...baseFlags,
        pocketed: [...pocketed, ...accepted],
        scores,
        spotPending: [...spotPending, ...earlyTen],
        foulStreaks, phase: 'play',
        message: earlyTen.length ? '声明进球,10 号摆回,继续击球' : '进球,继续击球'
      }
    }
    // 未按声明进球：普通球保持落袋，10 号摆回，避免顺序推进后的死锁。
    return {
      ...state, ...baseFlags,
      pocketed: [...pocketed, ...pocketedOthers.filter((id) => id !== 10)],
      scores, spotPending: tenIn ? [...spotPending, 10] : spotPending,
      foulStreaks, phase: 'play', currentPlayer: opp, choicePending: true, choiceShooter: me,
      message: `未按声明进球,玩家${opp + 1}选择自己击球或交还`
    }
  }

  // 无进球:触球后碰库则合法换人(未触发犯规时);未碰库的犯规已在上方处理
  return {
    ...state, ...baseFlags, pocketed, scores, foulStreaks, phase: 'play', currentPlayer: opp,
    message: '换对方击球'
  }
}

export function declarePushOut(state: TenBallState): TenBallState {
  if (!state.pushOutAvailable || state.choicePending || state.phase !== 'play') return state
  return { ...state, called: null, pushOutAvailable: false, pushOutActive: true, message: '已声明推杆(push out)' }
}

export function resolveChoice(state: TenBallState, passBack: boolean): TenBallState {
  if (!state.choicePending) return state
  return { ...state, choicePending: false, currentPlayer: passBack ? state.choiceShooter : state.currentPlayer,
    message: passBack ? `交还玩家${state.choiceShooter + 1}击球` : `玩家${state.currentPlayer + 1}选择继续击球` }
}

export function confirmCuePlaced(state: TenBallState): TenBallState {
  if (state.phase !== 'free-ball') return state
  return { ...state, phase: 'play', message: `玩家${state.currentPlayer + 1}击球` }
}

// 摆球:转发 table.ts 的多模式摆球(十球三角,1 号顶点朝开球端,10 号居中)
export function rackBalls(t: TableGeom): Ball[] { return tableRackBalls(t, 'tenball') }

// 十球无花色:1-10 号全为实色带号码徽章,无条纹
export function ballStyle(id: number): BallAppearance {
  return { base: hexRgb(BALL_COLOR[id]), stripe: false, badge: id !== 0 }
}

// 摆放约束:free-ball 优先于 break 判断——开球洗袋犯规后 phase 为 'free-ball',
// 必须返回 'free' 任意位置(同九球,十球无 onBreak 字段)
export function placeCueConstraint(state: TenBallState): 'behind-head-string' | 'free' {
  if (state.phase === 'free-ball') return 'free'
  if (state.phase === 'break') return 'behind-head-string'
  return 'free'
}
