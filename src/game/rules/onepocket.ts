// 一袋球规则模块:RuleModule 接口实现(判别联合 GameState 的 onepocket 成员)。
// 规则要点(spec 4.5):pick-pocket 选袋阶段——双方各选 foot 端两角袋之一
// (FOOT_POCKET_INDICES,评审修正 #23:引用 table.ts 共享常量,禁止模块内硬编码袋口下标),
// 选完玩家 0 开球(开球 D 区只炸散不计分,进袋球 spotPending 复位,球不消失);
// 计分按袋归属——打进自己袋 +1 继续击球,打进对方袋算对方 +1 换人;先到 8 颗胜;
// 犯规(白球进袋/未碰球/无进球且触球后未碰库,R1 用 railAfterContact 判定)
// 扣自己 1 分(可负),自己袋内有球则 spotFromPocket 标记拿一颗复位到 footSpot;
// 犯规杆进的所有球一律不计分、全部加入 spotPending 复位(评审修正 #8,防"洗袋白赚一球");
// 白球任意位置自由球;死锁保护(评审修正 #9):15 球全进且双方均未达 8
// (犯规扣分致分数低于归属数)→ needsRerack 全量重摆续局,pocketed/pocketedBy 复位。
// 全局蓝图出处:docs/superpowers/plans/2026-08-14-multi-game-modes.md「全局接口蓝图」
import type { Ball } from '../types'
import { FOOT_POCKET_INDICES, rackBalls as tableRackBalls } from '../table'
import type { TableGeom } from '../table'
import type { BallAppearance, BaseGameState, MatchMode, ShotOutcome } from './types'
import { BALL_COLOR, hexRgb } from '../render/textures'

// 一袋球变体状态:继承 BaseGameState;pockets 双方选袋结果(null 未选)、
// pocketedBy 按袋归属的进球集合(拿球复位 = 从犯规者集合弹一颗 → footSpot)、
// spotFromPocket 犯规拿球标记、spotPending 待摆回球(开球进球/犯规杆进球)
export interface OnePocketState extends BaseGameState {
  rule: 'onepocket'
  scores: [number, number]
  pockets: [number | null, number | null]
  ballsToWin: [number, number]
  pocketedBy: [number[], number[]]
  spotFromPocket: boolean
  spotPending: number[]
}

// foot 端两角袋下标(1 右上、3 右下),再导出自 table.ts 共享常量(评审修正 #23)
export const FOOT_POCKETS = FOOT_POCKET_INDICES

export function createGame(mode: MatchMode): OnePocketState {
  return {
    rule: 'onepocket',
    mode,
    phase: 'pick-pocket',
    currentPlayer: 0,
    pocketed: [],
    winner: null,
    message: '请选择自己的袋口',
    needsRerack: false,
    scores: [0, 0],
    pockets: [null, null],
    ballsToWin: [8, 8],
    pocketedBy: [[], []],
    spotFromPocket: false,
    spotPending: []
  }
}

// 选袋:仅 foot 端两角袋可选(非 foot 袋拒绝,状态原样返回);
// 当前玩家选后写 pockets[currentPlayer] 并换人;两袋都定 → phase 'break',玩家 0 开球。
// 同袋冲突防御(Task 15 自审补充):对方已选该袋口时拒绝——双方共袋会使进袋球恒按
// myPocket 归属,对方袋永远无法得分(pocketedBy 计分归属模型假设两袋互斥),对局失衡
export function pickPocket(state: OnePocketState, pocketIndex: number): OnePocketState {
  if (state.phase !== 'pick-pocket') return state
  if (!(FOOT_POCKETS as readonly number[]).includes(pocketIndex)) return state
  const me = state.currentPlayer
  if (state.pockets[me] !== null) return state
  if (state.pockets[1 - me] === pocketIndex) return state
  const pockets: [number | null, number | null] = [...state.pockets]
  pockets[me] = pocketIndex
  if (pockets[0] !== null && pockets[1] !== null) {
    return { ...state, pockets, phase: 'break', currentPlayer: 0, message: '选袋完成,玩家 1 开球' }
  }
  return {
    ...state, pockets, currentPlayer: (1 - me) as 0 | 1,
    message: `玩家${me + 1}选袋完成,请玩家${2 - me}选袋`
  }
}

// 合法目标:全部在台球(1-15 去已进袋)
export function legalTargets(state: OnePocketState): number[] {
  return [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15].filter((id) => !state.pocketed.includes(id))
}

export function applyShot(state: OnePocketState, o: ShotOutcome): OnePocketState {
  if (state.phase === 'game-over') return state
  const cuePocketed = o.pocketedIds.includes(0)
  const pocketedOthers = o.pocketedIds.filter((id) => id !== 0)
  const first = o.firstContactId
  const me = state.currentPlayer
  const opp = (1 - me) as 0 | 1
  const myPocket = state.pockets[me]!

  // 犯规判定(R1):白球进袋 / 未碰球 / 无进球且触球后未碰库(railAfterContact——
  // 白球先碰库再轻蹭目标球、之后无球碰库且无进球是真实犯规)
  let foul = cuePocketed || first === null
  if (!foul && pocketedOthers.length === 0 && !o.railAfterContact) foul = true

  const scores: [number, number] = [...state.scores]

  // 犯规:扣自己 1 分(可负);自己袋内有球 → spotFromPocket 标记拿一颗复位到 footSpot;
  // 评审修正 #8:犯规杆进的所有球一律不计分、全部加入 spotPending 复位(球不消失);
  // 白球任意位置自由球,换对方
  if (foul) {
    scores[me] -= 1
    const spot = state.pocketedBy[me].length > 0
    return {
      ...state, scores, phase: 'free-ball', currentPlayer: opp, spotFromPocket: spot,
      spotPending: [...state.spotPending, ...pocketedOthers],
      message: '犯规!扣 1 分,进袋球摆回,对方自由球'
    }
  }

  // 开球:只炸散不计分,进袋球标记 spotPending 复位(球不消失),换对方
  if (state.phase === 'break') {
    return {
      ...state, phase: 'play', currentPlayer: opp, spotPending: pocketedOthers,
      message: '开球完成,进袋球摆回置球点,换对方击球'
    }
  }

  // 计分:逐球按 pocketedPockets 归属——打进自己袋 +1 给自己,打进对方袋 +1 给对方
  const pocketed = [...state.pocketed, ...pocketedOthers]
  let myGain = 0
  let oppGain = 0
  const pocketedBy: [number[], number[]] = [[...state.pocketedBy[0]], [...state.pocketedBy[1]]]
  for (const id of pocketedOthers) {
    const p = o.pocketedPockets?.[id]
    if (p === myPocket) { pocketedBy[me].push(id); myGain++ }
    else { pocketedBy[opp].push(id); oppGain++ }
  }
  scores[me] += myGain
  scores[opp] += oppGain

  // 胜负:任一达 8 → game-over
  if (scores[me] >= 8 || scores[opp] >= 8) {
    const winner = scores[me] >= 8 ? me : opp
    return {
      ...state, pocketed, scores, pocketedBy, phase: 'game-over', winner,
      message: `玩家${winner + 1}达到 8 颗,获胜!`
    }
  }

  // 死锁保护(评审修正 #9):15 球全进且双方均未达 8(犯规扣分致分数低于归属数)
  // → 全量重摆续局:needsRerack 标记 App 重摆 15 颗,pocketed/pocketedBy 复位与台面一致,
  // 否则 legalTargets 恒空、对局死锁
  if (pocketed.length === 15 && scores[0] < 8 && scores[1] < 8) {
    return {
      ...state, pocketed: [], pocketedBy: [[], []], scores, needsRerack: true,
      message: '台面球清空未分胜负,重摆续局'
    }
  }

  // 续杆:仅自己袋有进且对方袋未进 → 继续;否则换对方
  if (myGain > 0 && oppGain === 0) {
    return { ...state, pocketed, scores, pocketedBy, phase: 'play', message: '进球,继续击球' }
  }
  return {
    ...state, pocketed, scores, pocketedBy, phase: 'play', currentPlayer: opp,
    message: oppGain > 0 ? '打进对方袋,对方得分,换对方击球' : '换对方击球'
  }
}

export function confirmCuePlaced(state: OnePocketState): OnePocketState {
  if (state.phase !== 'free-ball') return state
  return { ...state, phase: 'play', message: `玩家${state.currentPlayer + 1}击球` }
}

// 摆球:同 14.1 标准 15 球三角(白球开球线后),table.ts 'straight'/'onepocket' 共用分支
export function rackBalls(t: TableGeom): Ball[] { return tableRackBalls(t, 'straight') }

// 球型同八球:1-8 实色、9-15 条纹,均带号码徽章
export function ballStyle(id: number): BallAppearance {
  const stripe = id >= 9 && id <= 15
  return { base: hexRgb(BALL_COLOR[id]), stripe, badge: id !== 0 }
}

// 摆放约束:开球 D 区(开球线后);犯规自由球任意位置(白球 in-hand 全台自由球);
// play/pick-pocket/game-over 阶段默认 'free'
export function placeCueConstraint(state: OnePocketState): 'behind-head-string' | 'free' {
  if (state.phase === 'break') return 'behind-head-string'
  return 'free'
}
