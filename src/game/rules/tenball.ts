// 十球规则模块:RuleModule 接口实现(判别联合 GameState 的 tenball 成员)。
// 规则要点(spec 4.2):严格顺序制必须先碰最小号;叫球叫袋——按声明(球 id + 袋口)进球继续击球,
// 未按声明进球(进错袋/蒙进非目标)= Loss of turn:球留袋、换对方、不犯规、不给自由球;
// 犯规(白球进袋/未先碰最小号/无进球且无触球后碰库)→ 对方任意位置自由球;
// 打进 10 号(是顺序目标且按声明)获胜;开球进 10 号重摆重开不判胜;
// Open Break 开球无需叫袋(break 阶段跳过 called 校验,进球合法续杆);
// 计分进 n 号 +n(仅 HUD,Rack 胜负制:winner 只由打进 10 号触发)。
// 全局蓝图出处:docs/superpowers/plans/2026-08-14-multi-game-modes.md「全局接口蓝图」
import type { Ball } from '../types'
import { rackBalls as tableRackBalls } from '../table'
import type { TableGeom } from '../table'
import type { BallAppearance, BaseGameState, MatchMode, ShotOutcome } from './types'
import { BALL_COLOR, hexRgb } from '../render/textures'

// 十球变体状态:pocketed 继承自 BaseGameState(公共基类),变体追加 scores 与 called(当前声明,UI 管理)
export interface TenBallState extends BaseGameState {
  rule: 'tenball'
  scores: [number, number]
  called: { ballId: number; pocket: number } | null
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
    called: null
  }
}

// 顺序制:合法目标 = 最小在台球(1-10)
export function legalTargets(state: TenBallState): number[] {
  const onTable = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].filter((id) => !state.pocketed.includes(id))
  return onTable.length ? [Math.min(...onTable)] : []
}

export function applyShot(state: TenBallState, o: ShotOutcome): TenBallState {
  if (state.phase === 'game-over') return state
  const cuePocketed = o.pocketedIds.includes(0)
  const pocketedOthers = o.pocketedIds.filter((id) => id !== 0)
  const first = o.firstContactId
  const target = legalTargets(state)[0] ?? null
  const called = o.called ?? null
  const me = state.currentPlayer
  // 犯规判定同九球:白球进袋 / 未碰任何球 / 未先碰最小号 / 无进球时无触球后碰库。
  // "无进球须碰库"按标准规则用触球后碰库 railAfterContact(语义同八球/九球):
  // 白球先碰库再轻蹭目标球、之后无球碰库且无进球是真实犯规;开球与普通杆同一判定
  let foul = cuePocketed || first === null || first !== target
  if (!foul && pocketedOthers.length === 0 && !o.railAfterContact) foul = true

  const pocketed = [...state.pocketed, ...pocketedOthers]
  const scores: [number, number] = [...state.scores]
  const gained = pocketedOthers.reduce((sum, id) => sum + id, 0)

  // 开球阶段:Open Break 无需叫袋,跳过 called 校验(未声明不误判 Loss of turn)
  if (state.phase === 'break') {
    // 开球进 10 号:重摆重开,不判胜
    if (pocketedOthers.includes(10)) {
      return { ...state, pocketed, scores, phase: 'break', needsRerack: true, message: '开球进 10 号,重摆重开' }
    }
    if (foul) {
      scores[me] = Math.max(0, scores[me] - 50)
      return {
        ...state, pocketed, scores, phase: 'free-ball', currentPlayer: (1 - me) as 0 | 1,
        message: '犯规!对方获得自由球(−50 分)'
      }
    }
    if (pocketedOthers.length > 0) {
      scores[me] += gained
      return { ...state, pocketed, scores, phase: 'play', message: `进球 +${gained} 分,继续击球` }
    }
    return {
      ...state, pocketed, scores, phase: 'play', currentPlayer: (1 - me) as 0 | 1,
      message: '换对方击球'
    }
  }

  const tenIn = pocketedOthers.includes(10)
  // 犯规优先:犯规打进 10 号判对方胜(同九球"犯规打进 9 号判负");其余犯规 → 对方任意位置自由球
  if (foul) {
    if (tenIn) {
      return { ...state, pocketed, scores, phase: 'game-over', winner: (1 - me) as 0 | 1, message: '犯规打进 10 号,判负!' }
    }
    scores[me] = Math.max(0, scores[me] - 50)
    return {
      ...state, pocketed, scores, phase: 'free-ball', currentPlayer: (1 - me) as 0 | 1,
      message: '犯规!对方获得自由球(−50 分)'
    }
  }

  // 合法打进 10 号:10 号是顺序目标且按声明(球 id + 袋口)进袋 → 获胜
  if (tenIn && target === 10 && called !== null && called.ballId === 10 && o.pocketedPockets?.[10] === called.pocket) {
    scores[me] += gained
    return { ...state, pocketed, scores, phase: 'game-over', winner: me, message: '打进 10 号,获胜!' }
  }

  // 叫球叫袋:进球匹配声明(球 id + 袋口)→ 继续击球;不匹配 → Loss of turn(球留袋、换人、不犯规)
  if (pocketedOthers.length > 0) {
    if (called === null) {
      // 规则层防御:play 阶段未声明目标球(UI 禁止此情况)→ Loss of turn
      return {
        ...state, pocketed, scores, phase: 'play', currentPlayer: (1 - me) as 0 | 1,
        message: '未声明目标球,换对方击球'
      }
    }
    const ballOk = pocketedOthers.every((id) => id === called.ballId)
    // 袋口核验:outcome 缺失袋口信息时按不匹配处理(fail-closed;物理层 GameCanvas 始终携带 pocketedPockets)
    const pocketOk = o.pocketedPockets?.[called.ballId] === called.pocket
    if (ballOk && pocketOk) {
      scores[me] += gained
      return { ...state, pocketed, scores, phase: 'play', message: `进球 +${gained} 分,继续击球` }
    }
    return {
      ...state, pocketed, scores, phase: 'play', currentPlayer: (1 - me) as 0 | 1,
      message: '未按声明进球,换对方击球'
    }
  }

  // 无进球:触球后碰库则合法换人(未触发犯规时);未碰库的犯规已在上方处理
  return {
    ...state, pocketed, scores, phase: 'play', currentPlayer: (1 - me) as 0 | 1,
    message: '换对方击球'
  }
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
