// 斯诺克规则模块:RuleModule 接口实现(判别联合 GameState 的 snooker 成员)。
// 规则要点(spec 4.3 + 计划 Task 17):
// 红彩交替——红球阶段目标为红球(进红每颗 +1、redsLeft-1、colorOn=BLACK,2D 简化:进红后彩球目标恒为黑球);
// 红后打彩:恰为 colorOn 单颗进袋 → +VALUE、spotPending 复位、回红球阶段(最后一颗红后 → 直接进入彩球顺序黄球);
// 红球清完按 COLOR_SEQ 顺序打彩(currentColorIdx 推进),不再复位;
// 犯规罚分 4 起,按最高相关球(VALUE[first]/VALUE[colorOn]/VALUE[进袋彩球])上浮,加给对方;
// 白球处置区分两类:in-off(白球进袋)→ phase 'free-ball' 对方 D 区手摆;普通犯规 → 白球原位,
// phase 保持 'play' 对方从原位击球;
// free ball(计划 Task 18 接线):犯规结算自动指定最高分彩球(BLACK)当自由球——2D 简化,
// 不判定"是否被斯诺克"(引擎无法评估遮挡),红球未清(redsLeft>0)即授予;玩家可经 HUD 改选;
// 彩球阶段(redsLeft=0)犯规不授予(简化:引擎无法评估遮挡,保持无自由球,手动指定不受限);
// 自由球结算按当时台面阶段:红球阶段——指定彩球当红球打(+1 分后复位,彩球目标回 BLACK);
// 彩球阶段——指定彩球当 colorOn 打(记 colorOn 分值后复位,目标保持 colorOn 不消耗球序);
// free ball:legalTargets = [指定彩球, ...在台红球](指定彩球与真红球并列合法首碰,借球线路保留);
// 指定彩球当红球打,进袋记 1 分后 spotPending 复位;
// 平局黑球:彩球阶段黑球进袋后双方同分 → replayBlack + needsRerack + phase 'free-ball'
// (白球回 D 区开球,保留开球博弈),currentColorIdx 复位 5(黑球局),currentPlayer 保持进黑球者;
// miss 不实现(引擎无法判定意图):空杆按普通犯规罚分 + 换人;
// 换人重置:任何换人路径红球未清(redsLeft>0)时 colorOn=null——否则新选手被旧 colorOn
// 强制先碰彩球罚 7 分;彩球阶段(redsLeft=0)换人时 colorOn 保持推进值;
// 犯规杆进球全部无效不给分:红球离台(redsLeft 减),彩球全部 spotPending 复位(标准规则);
// 彩球复位优先级(spotTargetPos):自身点位 → 最高分空点位 → 沿点位纵向向顶库找空位(超右库边反向)。
// 全局蓝图出处:docs/superpowers/plans/2026-08-14-multi-game-modes.md「全局接口蓝图」
import type { Ball } from '../types'
import { rackBalls as tableRackBalls } from '../table'
import type { TableGeom } from '../table'
import type { BallAppearance, BaseGameState, MatchMode, ShotOutcome } from './types'
import { BALL_COLOR, hexRgb } from '../render/textures'
import { BALL_RADIUS, TABLE_H, TABLE_W } from '../physics/constants'
import type { Vec2 } from '../physics/vec'

// 彩球 id 常量与分值(计划给定值)
export const YELLOW = 16
export const GREEN = 17
export const BROWN = 18
export const BLUE = 19
export const PINK = 20
export const BLACK = 21
export const VALUE: Record<number, number> = { 16: 2, 17: 3, 18: 4, 19: 5, 20: 6, 21: 7 }
// 红球清完后的彩球顺序(黄→黑)
const COLOR_SEQ = [YELLOW, GREEN, BROWN, BLUE, PINK, BLACK]
// 彩球点位(Ruling R7:黑球 x=818 紧贴红堆堆尾,与 table.ts SN_POTS 一致)
export const SPOT_POS: Record<number, Vec2> = {
  16: { x: 225, y: 390 }, 17: { x: 225, y: 60 }, 18: { x: 225, y: 225 },
  19: { x: 450, y: 225 }, 20: { x: 675, y: 225 }, 21: { x: 818, y: 225 }
}
// 斯诺克彩球色表(hex;ballStyle 内经 hexRgb 转 [r,g,b])。
// Task 5 裁决 R8:该分支延后到本任务——纹理层只消费外观对象,SN_COLORS 归属规则模块
const SN_COLORS: Record<number, string> = {
  16: '#f5cd1e', 17: '#1e9e3a', 18: '#8b5a2b', 19: '#1e5fe0', 20: '#f078b8', 21: '#1a1a1a'
}

// 斯诺克变体状态:redsLeft 红球剩余、colorOn 当前目标彩球(红球阶段 null/进红后为简化目标 BLACK)、
// freeBall 指定彩球(红球阶段当红球打 +1 复位;彩球阶段当 colorOn 打记 colorOn 分值复位;
// 犯规结算自动指定 BLACK,玩家可改选)、
// spotPending 待复位彩球、currentColorIdx 红球清完后彩球顺序推进(0-5 黄→黑)、
// replayBlack 平局黑球加赛标记
export interface SnookerState extends BaseGameState {
  rule: 'snooker'
  scores: [number, number]
  redsLeft: number
  colorOn: number | null
  freeBall: number | null
  spotPending: number[]
  currentColorIdx: number
  replayBlack: boolean
}

export function createGame(mode: MatchMode): SnookerState {
  return {
    rule: 'snooker',
    mode,
    phase: 'break',
    currentPlayer: 0,
    pocketed: [],
    winner: null,
    message: '开球!白球请在 D 区摆放',
    needsRerack: false,
    scores: [0, 0],
    redsLeft: 15,
    colorOn: null,
    freeBall: null,
    spotPending: [],
    currentColorIdx: 0,
    replayBlack: false
  }
}

// 合法目标:free ball → [指定彩球, ...在台红球];红球阶段 → 在台红球;
// 彩球阶段 → 当前目标彩球(colorOn,为 null 时按颜色顺序索引推导)
export function legalTargets(state: SnookerState): number[] {
  const reds = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15].filter((id) => !state.pocketed.includes(id))
  if (state.freeBall !== null) return [state.freeBall, ...reds]
  if (state.redsLeft > 0) return reds
  return [currentTarget(state)].filter((id): id is number => id !== null)
}

// 当前目标彩球(彩球阶段):colorOn 为 null(红清后刚进入顺序)时按 COLOR_SEQ[currentColorIdx] 推导
function currentTarget(state: SnookerState): number | null {
  return state.colorOn ?? COLOR_SEQ[state.currentColorIdx] ?? null
}

// 红球阶段进袋合法性(Split Pot):全红(任意颗,含红后连红简化) / 恰为 colorOn 单颗(红后彩球杆) /
// 自由球杆(红球或指定彩球,指定彩球当红球)
function redsPhasePotLegal(potted: number[], colorOn: number | null, freeBall: number | null): boolean {
  if (potted.every((id) => id >= 1 && id <= 15)) return true
  if (colorOn !== null && potted.length === 1 && potted[0] === colorOn) return true
  if (freeBall !== null && potted.every((id) => (id >= 1 && id <= 15) || id === freeBall)) return true
  return false
}

export function applyShot(state: SnookerState, o: ShotOutcome): SnookerState {
  if (state.phase === 'game-over') return state
  const cuePocketed = o.pocketedIds.includes(0)
  const pocketedOthers = o.pocketedIds.filter((id) => id !== 0)
  const first = o.firstContactId
  const me = state.currentPlayer
  const opp = (1 - me) as 0 | 1
  const target = currentTarget(state)
  const redsPotted = pocketedOthers.filter((id) => id >= 1 && id <= 15)
  const colorsPotted = pocketedOthers.filter((id) => id >= 16 && id <= 21)
  // 红球阶段判定:红球未清;或最后一颗红已清(redsLeft=0 且 15 颗红全部在 pocketed,
  // 真实对局恒满足该不变式)——彩球杆待打且顺序未起步(idx=0)时,该彩球杆按红球阶段结算
  // (进彩记分后复位),之后才进入彩球顺序;人工构造的测试态(pocketed 空)按彩球顺序阶段处理;
  // freeBall 非空且 colorOn 未定(红球未清,或红刚被犯规清完的死锁过渡态 colorOn=null)时
  // 按红球阶段结算(自由球当红球打,+1 分后复位);彩球阶段(colorOn 已定)的自由球
  // 不落红球语义,按彩球阶段结算(当 colorOn 打,记 colorOn 分值并复位,不消耗球序)
  const redsOffTable = state.pocketed.filter((id) => id >= 1 && id <= 15).length
  const inRedPhase =
    state.redsLeft > 0 ||
    (state.freeBall !== null && state.colorOn === null) ||
    (state.redsLeft === 0 && state.colorOn === BLACK && state.currentColorIdx === 0 && redsOffTable === 15)

  // 1. 犯规判定:
  //    - 白球进袋(in-off)/ 未碰球
  //    - 首碰不合法:红球阶段——须为红球/自由球/当前彩球(红后打彩);彩球阶段——须为目标彩球
  //    - Split Pot:红球阶段进袋须全红或恰为 colorOn 或自由球+红;彩球阶段恰为目标彩球单颗
  //    - R1 判据:无进球须触球后碰库(railAfterContact 而非 railContact——白球先碰库再
  //      轻蹭目标球、之后无球碰库且无进球是真实犯规)
  let foul = cuePocketed || first === null
  if (!foul && first !== null) {
    const firstLegal = inRedPhase
      ? (state.freeBall !== null && first === state.freeBall) ||
        (first >= 1 && first <= 15) ||
        (state.colorOn !== null && first === state.colorOn)
      : (state.freeBall !== null && first === state.freeBall) || first === target
    if (!firstLegal) {
      foul = true
    } else if (pocketedOthers.length > 0) {
      const potLegal = inRedPhase
        ? redsPhasePotLegal(pocketedOthers, state.colorOn, state.freeBall)
        : pocketedOthers.length === 1 &&
          (pocketedOthers[0] === target || (state.freeBall !== null && pocketedOthers[0] === state.freeBall))
      if (!potLegal) foul = true
    }
  }
  if (!foul && pocketedOthers.length === 0 && !o.railAfterContact) foul = true

  // 2. 罚分:4 起,按最高相关球(VALUE[first]/VALUE[colorOn]/VALUE[进袋彩球])上浮,加给对方
  const involved = [first, target, ...pocketedOthers].map((id) => (id === null ? 0 : (VALUE[id] ?? 0)))
  const penalty = foul ? Math.max(4, ...involved) : 0

  // 3. 犯规处置:进球全部无效不给分——红球离台(redsLeft 减),彩球全部 spotPending 复位;
  //    in-off → phase 'free-ball'(对方 D 区手摆);普通犯规 → phase 'play'(白球原位对方击球)
  if (foul) {
    const scores: [number, number] = [...state.scores]
    scores[opp] += penalty
    const redsLeft = state.redsLeft - redsPotted.length
    return {
      ...state,
      scores,
      redsLeft,
      pocketed: [...state.pocketed, ...redsPotted],
      spotPending: [...state.spotPending, ...colorsPotted],
      // 自由球自动指定最高分彩球(黑)当红球(Task 18 接线,计划规定):
      // 红球未清即授予;彩球阶段不授予(规则层仅实现红球语义,见模块头注释)
      freeBall: redsLeft > 0 ? BLACK : null,
      // 换人重置:红球未清 colorOn 归 null;彩球阶段(redsLeft=0)保持推进值
      colorOn: redsLeft > 0 ? null : state.colorOn,
      currentPlayer: opp,
      phase: cuePocketed ? 'free-ball' : 'play',
      message: cuePocketed
        ? `犯规!罚 ${penalty} 分,白球进袋,对方 D 区摆放`
        : `犯规!罚 ${penalty} 分,对方击球`
    }
  }

  // 4. 合法进球结算
  const scores: [number, number] = [...state.scores]
  let redsLeft = state.redsLeft
  let colorOnNext: number | null = state.colorOn
  let colorIdx = state.currentColorIdx
  let spotPending = [...state.spotPending]
  let replayBlack = state.replayBlack
  let currentPlayer = opp
  let phase: 'play' | 'free-ball' | 'game-over' = 'play'
  let winner: 0 | 1 | null = null
  let message = '换对方击球'
  // 在台跟踪:红球永久离台(合法杆进袋记入 pocketed,legalTargets 据此过滤);
  // 红球阶段彩球进袋后复位(不入 pocketed);彩球阶段彩球永久离台(记入 pocketed)
  let pocketed = [...state.pocketed]

  if (pocketedOthers.length > 0) {
    if (inRedPhase) {
      if (state.colorOn !== null && pocketedOthers.length === 1 && pocketedOthers[0] === state.colorOn) {
        // 红后彩球杆:进彩 +VALUE 记分后复位,回红球阶段;
        // 最后一颗红已清(redsLeft 将达 0)→ 直接进入彩球顺序黄球(COLOR_SEQ[0])
        scores[me] += VALUE[state.colorOn]
        spotPending = [...spotPending, state.colorOn]
        colorOnNext = redsLeft === 0 ? COLOR_SEQ[0] : null
      } else {
        // 红球杆(含自由球当红球):每颗红 1 分,红球永久离台记入 pocketed;
        // 指定彩球进袋另记 1 分并 spotPending 复位
        scores[me] += redsPotted.length
        redsLeft -= redsPotted.length
        pocketed = [...pocketed, ...redsPotted]
        colorOnNext = BLACK // 2D 简化:进红后彩球目标恒为黑球
        if (state.freeBall !== null && pocketedOthers.includes(state.freeBall)) {
          scores[me] += 1
          spotPending = [...spotPending, state.freeBall]
        }
      }
      currentPlayer = me // 续杆(不换人)
      message = '进球,继续击球'
    } else {
      // 彩球阶段:恰为目标彩球单颗进袋(多颗/非目标已在犯规判定拦截)
      const potted = pocketedOthers[0]
      if (state.freeBall !== null && potted === state.freeBall) {
        // 彩球阶段自由球:指定彩球当 colorOn 打——进袋记 colorOn 分值(非红球 1 分)并复位,
        // 目标保持 colorOn 不推进球序(自由球杆不消耗彩球顺序),进黑同样不触发终局
        scores[me] += VALUE[state.colorOn ?? potted]
        spotPending = [...spotPending, potted]
        currentPlayer = me
        message = '进球,继续击球'
      } else {
        scores[me] += VALUE[potted]
        pocketed = [...pocketed, potted] // 彩球阶段彩球永久离台,记入 pocketed
        // 颜色顺序推进:彩球阶段任何进球都 idx+1(R12 延伸,防死锁——最后一颗红被犯规打进、
        // 换人后 colorOn=null 的入口进黄球若仍指向黄球,黄球已在袋 → 每杆自动犯规,序列无法推进)
        colorIdx = colorIdx + 1
        colorOnNext = colorIdx < COLOR_SEQ.length ? COLOR_SEQ[colorIdx] : null
        currentPlayer = me
        if (potted === BLACK) {
          // 终局:黑球进袋后比分判定;同分 → 重摆黑球加赛(平局黑球局从黑球重新开始)
          if (scores[me] === scores[opp]) {
            replayBlack = true
            colorIdx = 5 // 黑球局:顺序复位到黑球
            colorOnNext = BLACK
            phase = 'free-ball' // 白球拿回 D 区摆放开球,保留开球博弈
            message = '平局!重摆黑球加赛,白球回 D 区开球'
          } else {
            phase = 'game-over'
            winner = scores[0] >= scores[1] ? 0 : 1
            message = `玩家${winner + 1}得分领先,获胜!`
          }
        } else {
          message = '进球,继续击球'
        }
      }
    }
  } else {
    // 无进球:合法换人(触球后碰库已校验);换人重置——红球未清 colorOn=null,彩球阶段保持推进值
    colorOnNext = redsLeft > 0 ? null : state.colorOn
    currentPlayer = opp
    message = '换对方击球'
  }

  return {
    ...state,
    scores,
    redsLeft,
    pocketed,
    colorOn: colorOnNext,
    freeBall: null, // free ball 仅当杆有效(一杆机会),结算后清空
    spotPending,
    currentColorIdx: colorIdx,
    replayBlack,
    currentPlayer,
    phase,
    winner,
    needsRerack: replayBlack ? true : state.needsRerack,
    message
  }
}

export function confirmCuePlaced(state: SnookerState): SnookerState {
  if (state.phase !== 'free-ball') return state
  return { ...state, phase: 'play', message: `玩家${state.currentPlayer + 1}击球` }
}

// 摆球:转发 table.ts 的多模式摆球(斯诺克 22 颗:红三角 + 彩球点位 + D 区白球)
export function rackBalls(t: TableGeom): Ball[] { return tableRackBalls(t, 'snooker') }

// 球型(R8,Task 5 延后):红球 1-15 强制统一纯红 [200,32,32](不得查美式 BALL_COLOR[id]),
// 彩球 16-21 按 SN_COLORS,均无号码徽章;白球无徽章
export function ballStyle(id: number): BallAppearance {
  if (id >= 1 && id <= 15) return { base: [200, 32, 32], badge: false }
  if (id >= 16 && id <= 21) return { base: hexRgb(SN_COLORS[id]), badge: false }
  return { base: hexRgb(BALL_COLOR[0]), badge: false }
}

// 摆放约束:break/free-ball → D 区半圆(开球与 in-off/加赛后手摆);play → 'free'(白球原位)
export function placeCueConstraint(state: SnookerState): 'snooker-d' | 'free' {
  if (state.phase === 'break' || state.phase === 'free-ball') return 'snooker-d'
  return 'free'
}

// 彩球复位目标位(优先级,评审修正 #11):自身点位 → 最高分空点位 → 沿自身点位纵向
// 向顶库方向(x 递增)逐颗找空位,超过右库边(TABLE_W - BALL_RADIUS)自动反向向开球端(x 递减),
// 防止穿模溢出;occupied: 球 id → 占位标记——id 0(白球)在 map 中表示白球占用
// 被复位球自身点位(计划测试锁定的契约,Task 18 App 层按几何编码传入)
export function spotTargetPos(id: number, occupied: Record<number, boolean>): Vec2 {
  const own = SPOT_POS[id]
  if (!own) return { x: TABLE_W / 4, y: TABLE_H / 2 } // 异常 id 兜底(不应发生)
  if (!occupied[id] && !occupied[0]) return { ...own }
  // 自身点位被占 → 按分值降序找最高分空点位(跳过自身)
  const colors = [...COLOR_SEQ].sort((a, b) => VALUE[b] - VALUE[a])
  for (const c of colors) {
    if (c !== id && !occupied[c]) return { ...SPOT_POS[c] }
  }
  // 全占 → 纵向找位:沿自身点位向顶库逐颗找空位(与已占位彩球不重叠),超界反向
  const step = 2 * BALL_RADIUS
  const y = own.y
  const maxX = TABLE_W - BALL_RADIUS
  const minX = BALL_RADIUS
  const isFree = (x: number): boolean =>
    colors.every((c) => {
      if (c === id || !occupied[c]) return true
      const p = SPOT_POS[c]
      return Math.hypot(x - p.x, y - p.y) >= 2 * BALL_RADIUS
    })
  for (let k = 1; own.x + k * step <= maxX; k++) {
    if (isFree(own.x + k * step)) return { x: own.x + k * step, y }
  }
  for (let k = 1; own.x - k * step >= minX; k++) {
    if (isFree(own.x - k * step)) return { x: own.x - k * step, y }
  }
  return { ...own } // 台面内无空位兜底(实际不可达:纵向空间充裕)
}
