// 九球规则模块:RuleModule 接口实现(判别联合 GameState 的 nineball 成员)。
// 规则要点(spec 4.1 + 评审修订):顺序制必须先碰最小号;任意合法进球继续;打进 9 号即胜(含借球);
// 开球直接进 9 号获胜;犯规(白球进袋/未先碰最小号/无进球且无触球后碰库)→ 对方任意位置自由球,
// 犯规进袋球一律 spotPending 摆回置球点(标准规则;9 号犯规进袋判负不回台);
// 计分进 n 号 +n(仅展示,Rack 胜负制:胜负由打进 9 号判定;犯规杆不加分)。
// 全局蓝图出处:docs/superpowers/plans/2026-08-14-multi-game-modes.md「全局接口蓝图」
import type { Ball } from '../types'
import { rackBalls as tableRackBalls } from '../table'
import type { TableGeom } from '../table'
import type { BallAppearance, BaseGameState, MatchMode, ShotOutcome } from './types'
import { BALL_COLOR, hexRgb } from '../render/textures'

// 九球变体状态:pocketed 继承自 BaseGameState(公共基类),变体追加 scores/onBreak 与
// spotPending(犯规进袋球,待 App 摆回置球点)
export interface NineBallState extends BaseGameState {
  rule: 'nineball'
  scores: [number, number]
  onBreak: boolean
  spotPending: number[]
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
    spotPending: []
  }
}

// 顺序制:合法目标 = 最小在台球
export function legalTargets(state: NineBallState): number[] {
  const onTable = [1, 2, 3, 4, 5, 6, 7, 8, 9].filter((id) => !state.pocketed.includes(id))
  return onTable.length ? [Math.min(...onTable)] : []
}

export function applyShot(state: NineBallState, o: ShotOutcome): NineBallState {
  if (state.phase === 'game-over') return state
  const cuePocketed = o.pocketedIds.includes(0)
  const pocketedOthers = o.pocketedIds.filter((id) => id !== 0)
  const first = o.firstContactId
  const target = legalTargets(state)[0] ?? null
  // 犯规判定:白球进袋 / 未碰任何球 / 未先碰最小号 / 无进球时无触球后碰库。
  // "无进球须碰库"按标准规则用触球后碰库 railAfterContact(语义同八球):
  // 白球先碰库再轻蹭目标球、之后无球碰库且无进球是真实犯规;开球与普通杆同一判定
  // (开球需进球或碰库,简化未强制 4 球碰库,spec 4.1 未要求)。
  let foul = cuePocketed || first === null || first !== target
  if (!foul && pocketedOthers.length === 0 && !o.railAfterContact) foul = true

  const nineIn = pocketedOthers.includes(9)
  const scores: [number, number] = [...state.scores]
  let spotPending = [...state.spotPending]
  const me = state.currentPlayer

  // 打进 9 号即胜(含借球、开球直接进);犯规打进 9 号判对方胜;合法胜杆照记分(进 n 号 +n,仅展示)
  if (nineIn) {
    if (foul) {
      return { ...state, scores, spotPending, phase: 'game-over', winner: (1 - me) as 0 | 1, message: '犯规打进 9 号,判负!' }
    }
    scores[me] += pocketedOthers.reduce((s, id) => s + id, 0)
    return {
      ...state, pocketed: [...state.pocketed, ...pocketedOthers], scores, spotPending, phase: 'game-over', winner: me,
      message: '打进 9 号,获胜!', onBreak: false
    }
  }

  if (foul) {
    // 犯规:进袋球(非 9 号)摆回置球点,不计分(标准规则,评审修订)
    return {
      ...state, scores, spotPending: [...spotPending, ...pocketedOthers], phase: 'free-ball',
      currentPlayer: (1 - me) as 0 | 1,
      message: '犯规!对方获得自由球', onBreak: false
    }
  }

  // 任意合法进球(含借球命中目标后进其他球)继续击球,进 n 号 +n 分(仅展示)
  if (pocketedOthers.length > 0) {
    scores[me] += pocketedOthers.reduce((s, id) => s + id, 0)
    return {
      ...state, pocketed: [...state.pocketed, ...pocketedOthers], scores, spotPending, phase: 'play',
      message: `进球,继续击球`, onBreak: false
    }
  }
  return {
    ...state, scores, spotPending, phase: 'play', currentPlayer: (1 - me) as 0 | 1,
    message: '换对方击球', onBreak: false
  }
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
