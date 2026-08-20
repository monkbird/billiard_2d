// 九球规则模块:RuleModule 接口实现(判别联合 GameState 的 nineball 成员)。
// 规则要点(spec 4.1 + 评审修订):顺序制必须先碰最小号;任意合法进球继续;打进 9 号即胜(含借球);
// 开球直接进 9 号获胜;犯规(白球进袋/未先碰最小号/无进球且无触球后碰库)→ 对方任意位置自由球,
// 犯规进普通球保持落袋，只有 9 号复位；犯规不会因 9 号落袋升级为判负；
// 计分进 n 号 +n(仅展示,Rack 胜负制:胜负由打进 9 号判定;犯规杆不加分)。
// 全局蓝图出处:docs/superpowers/plans/2026-08-14-multi-game-modes.md「全局接口蓝图」
import type { Ball } from '../types'
import { rackBalls as tableRackBalls } from '../table'
import type { TableGeom } from '../table'
import type { BallAppearance, BaseGameState, MatchMode, ShotOutcome } from './types'
import { BALL_COLOR, hexRgb } from '../render/textures'

// 九球变体状态:pocketed 继承自 BaseGameState(公共基类),变体追加 scores/onBreak 与
// spotPending(犯规进 9 号时待 App 摆回置球点)
export interface NineBallState extends BaseGameState {
  rule: 'nineball'
  scores: [number, number]
  onBreak: boolean
  spotPending: number[]
  foulStreaks: [number, number]
  pushOutAvailable: boolean
  pushOutActive: boolean
  choicePending: boolean
  choiceShooter: 0 | 1
}

export function createGame(mode: MatchMode): NineBallState {
  return {
    rule: 'nineball',
    mode,
    phase: 'break',
    currentPlayer: 0,
    pocketed: [],
    winner: null,
    message: '开球！白球请在开球线后摆放',
    needsRerack: false,
    scores: [0, 0],
    onBreak: true,
    spotPending: [],
    foulStreaks: [0, 0],
    pushOutAvailable: false,
    pushOutActive: false,
    choicePending: false,
    choiceShooter: 0
  }
}

// 顺序制:合法目标 = 最小在台球
export function legalTargets(state: NineBallState): number[] {
  const onTable = [1, 2, 3, 4, 5, 6, 7, 8, 9].filter((id) => !state.pocketed.includes(id))
  return onTable.length ? [Math.min(...onTable)] : []
}

export function applyShot(state: NineBallState, o: ShotOutcome): NineBallState {
  if (state.phase === 'game-over' || state.choicePending) return state
  const cuePocketed = o.pocketedIds.includes(0)
  const pocketedOthers = o.pocketedIds.filter((id) => id !== 0)
  const first = o.firstContactId
  const target = legalTargets(state)[0] ?? null
  // 犯规判定:白球进袋 / 未碰任何球 / 未先碰最小号 / 无进球时无触球后碰库。
  // "无进球须碰库"按标准规则用触球后碰库 railAfterContact(语义同八球):
  // 白球先碰库再轻蹭目标球、之后无球碰库且无进球是真实犯规;开球与普通杆同一判定
  // 开球未进球时另要求至少四颗目标球碰库。
  const pushOut = state.pushOutActive
  let foul = cuePocketed || (!pushOut && (first === null || first !== target))
  if (!foul && !pushOut && pocketedOthers.length === 0 && !o.railAfterContact) foul = true
  if (!foul && state.phase === 'break' && pocketedOthers.length === 0) {
    const objectRails = new Set((o.railContactBallIds ?? []).filter((id) => id !== 0))
    if (objectRails.size < 4) foul = true
  }
  // 三球开球规则：至少三颗“不同的”目标球进袋或越过开球线（可任意组合）。
  // 同一颗球先过线再进袋只算一颗；旧实现仅在零进球时检查，会把“进 1 + 过线 1”误判合法。
  const breakProgressBalls = new Set([
    ...pocketedOthers,
    ...(o.headStringCrossBallIds ?? []).filter((id) => id !== 0)
  ])
  const illegalThreeBallBreak = !foul && state.phase === 'break' && breakProgressBalls.size < 3

  const nineIn = pocketedOthers.includes(9)
  const scores: [number, number] = [...state.scores]
  const foulStreaks: [number, number] = [...state.foulStreaks]
  let spotPending = [...state.spotPending]
  const me = state.currentPlayer
  const opp = (1 - me) as 0 | 1
  const baseFlags = { pushOutAvailable: false, pushOutActive: false, choicePending: false }

  const foulResult = (pocketed: number[], pending: number[], message: string): NineBallState => {
    foulStreaks[me]++
    if (foulStreaks[me] >= 3) {
      return { ...state, ...baseFlags, pocketed, spotPending: pending, foulStreaks,
        phase: 'game-over', winner: opp, currentPlayer: opp, onBreak: false,
        message: `玩家${me + 1}连续三次犯规,玩家${opp + 1}获胜!` }
    }
    return { ...state, ...baseFlags, pocketed, scores, spotPending: pending, foulStreaks,
      phase: 'free-ball', currentPlayer: opp, onBreak: false,
      message: foulStreaks[me] === 2 ? `${message};玩家${me + 1}已连续两次犯规` : message }
  }

  if (pushOut && !foul) {
    foulStreaks[me] = 0
    const nineToSpot = pocketedOthers.includes(9) ? [9] : []
    return { ...state, ...baseFlags,
      pocketed: [...state.pocketed, ...pocketedOthers.filter((id) => id !== 9)],
      spotPending: [...spotPending, ...nineToSpot], foulStreaks,
      phase: 'play', currentPlayer: opp, choicePending: true, choiceShooter: me,
      message: `推杆完成,玩家${opp + 1}选择自己击球或交还` }
  }
  foulStreaks[me] = foul ? foulStreaks[me] : 0

  if (illegalThreeBallBreak) {
    foulStreaks[me] = 0
    const nineToSpot = pocketedOthers.includes(9) ? [9] : []
    const otherDown = pocketedOthers.filter((id) => id !== 9)
    return { ...state, ...baseFlags, foulStreaks,
      pocketed: [...state.pocketed, ...otherDown], spotPending: [...spotPending, ...nineToSpot],
      phase: 'play', currentPlayer: opp, choicePending: true, choiceShooter: me, onBreak: false,
      message: `非法开球(进袋与过线合计不足三球),玩家${opp + 1}选择自己击球或交还` }
  }

  // 合法打进 9 号即胜(含借球、开球直接进)。犯规优先：犯规进袋的 9 号与其他球一样
  // 摆回置球点，对方获得自由球，不能把一次普通犯规升级为直接判负。
  if (nineIn) {
    if (foul) {
      const otherDown = pocketedOthers.filter((id) => id !== 9)
      return foulResult([...state.pocketed, ...otherDown], [...spotPending, 9], '犯规打进 9 号,9 号摆回,对方获得自由球')
    }
    scores[me] += pocketedOthers.reduce((s, id) => s + id, 0)
    return {
      ...state, ...baseFlags, pocketed: [...state.pocketed, ...pocketedOthers], scores, spotPending, foulStreaks, phase: 'game-over', winner: me,
      message: '打进 9 号,获胜!', onBreak: false
    }
  }

  if (foul) {
    // WPA：犯规杆中除 9 号外的球保持落袋；只有 9 号会被摆回。
    return foulResult([...state.pocketed, ...pocketedOthers], spotPending, '犯规!对方获得自由球')
  }

  // 任意合法进球(含借球命中目标后进其他球)继续击球,进 n 号 +n 分(仅展示)
  if (pocketedOthers.length > 0) {
    scores[me] += pocketedOthers.reduce((s, id) => s + id, 0)
    return {
      ...state, ...baseFlags, pocketed: [...state.pocketed, ...pocketedOthers], scores, spotPending, foulStreaks, phase: 'play',
      pushOutAvailable: state.phase === 'break', message: `进球,继续击球`, onBreak: false
    }
  }
  return {
    ...state, ...baseFlags, scores, spotPending, foulStreaks, phase: 'play', currentPlayer: opp,
    pushOutAvailable: state.phase === 'break', message: '换对方击球', onBreak: false
  }
}

export function declarePushOut(state: NineBallState): NineBallState {
  if (!state.pushOutAvailable || state.choicePending || state.phase !== 'play') return state
  return { ...state, pushOutAvailable: false, pushOutActive: true, message: '已声明推杆(push out)' }
}

export function resolveChoice(state: NineBallState, passBack: boolean): NineBallState {
  if (!state.choicePending) return state
  return { ...state, choicePending: false, currentPlayer: passBack ? state.choiceShooter : state.currentPlayer,
    message: passBack ? `交还玩家${state.choiceShooter + 1}击球` : `玩家${state.currentPlayer + 1}选择继续击球` }
}

export function confirmCuePlaced(state: NineBallState): NineBallState {
  if (state.phase !== 'free-ball') return state
  return { ...state, phase: 'play', message: `玩家${state.currentPlayer + 1}击球` }
}

// 摆球:转发 table.ts 的多模式摆球(九球菱形堆,1 号顶点朝开球端)
export function rackBalls(t: TableGeom): Ball[] { return tableRackBalls(t, 'nineball') }

// 九球无花色:1-9 号全为实色带号码徽章,无条纹
export function ballStyle(id: number): BallAppearance {
  return { base: hexRgb(BALL_COLOR[id]), stripe: false, badge: id !== 0 }
}

// 摆放约束:free-ball 优先于 break 判断——开球洗袋犯规后 phase 为 'free-ball',
// 必须返回 'free' 任意位置,不能因 onBreak 残留返回 'behind-head-string'
export function placeCueConstraint(state: NineBallState): 'behind-head-string' | 'free' {
  if (state.phase === 'free-ball') return 'free'
  if (state.phase === 'break') return 'behind-head-string'
  return 'free'
}
