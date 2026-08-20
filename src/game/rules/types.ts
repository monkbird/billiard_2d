// 六玩法规则层共享类型蓝图（判别联合 + RuleModule 接口）。
// 全局蓝图出处：docs/superpowers/plans/2026-08-14-multi-game-modes.md「全局接口蓝图」
import type { Ball, BallGroup } from '../types'
import type { TableGeom } from '../table'

export type Rule = 'eightball' | 'nineball' | 'tenball' | 'snooker' | 'straight' | 'onepocket'
export type MatchMode = 'pvp' | 'ai' | 'online'
export type Phase = 'break' | 'play' | 'free-ball' | 'pick-pocket' | 'game-over'

export interface BaseGameState {
  rule: Rule
  mode: MatchMode
  phase: Phase
  currentPlayer: 0 | 1
  winner: 0 | 1 | null
  message: string
  needsRerack: boolean
  pocketed: number[]          // 已进袋球 id(所有模式公共;各模式用"在台球"过滤时依赖它)
}

export interface BallAppearance { base: [number, number, number]; stripe?: boolean; badge?: boolean }

export interface ShotOutcome {
  firstContactId: number | null
  railContact: boolean
  // 触球后碰库：白球首次触球之后才发生的库壁碰撞。犯规豁免（无进球时有球碰库即合法）
  // 按标准规则用此字段而非 railContact——白球先碰库再轻蹭目标球（无触球后碰库）是真实犯规
  railAfterContact: boolean
  pocketedIds: number[]
  // 十球/14.1 叫球叫袋：本杆声明目标（球 id + 袋口下标）。规则层消费；
  // 可选字段向后兼容——八球/九球等玩法不传时行为不变
  called?: { ballId: number; pocket: number }
  // 斯诺克：本杆停球后白球是否被斯诺克（白球到每个合法目标的直线均被其他球遮挡）。
  // App 层在物理结算后用球位计算并传入——规则层无几何能力；非斯诺克玩法不传
  snookered?: boolean
  // 统计扩展（applyShot 不消费，透传给对局统计层）：
  // 球 id → 袋口索引（table.pockets 下标）；本杆内碰过库的球 id 集合（翻袋判定用）；
  // 球 id → 本杆碰库次数（多库反弹成就判定用）
  pocketedPockets?: Record<number, number>
  railContactBallIds?: number[]
  railContactCounts?: Record<number, number>
  // 九球三球开球规则：本杆运动期间球心曾越过开球线的目标球 id（不是只看停球位置）。
  headStringCrossBallIds?: number[]
}

export type GameState = BaseGameState & (
  | { rule: 'eightball'; groups: [BallGroup | null, BallGroup | null]; scores: [number, number]; streak: number;
      called: { ballId: number; pocket: number } | null; breakChoicePending: boolean;
      breakChoicePlayer: 0 | 1; breakCueBehindHead: boolean; spotPending: number[] }
  | { rule: 'nineball';  scores: [number, number]; onBreak: boolean; spotPending: number[];
      foulStreaks: [number, number]; pushOutAvailable: boolean; pushOutActive: boolean;
      choicePending: boolean; choiceShooter: 0 | 1 }
  | { rule: 'tenball';   scores: [number, number]; called: { ballId: number; pocket: number } | null;
      spotPending: number[]; foulStreaks: [number, number]; pushOutAvailable: boolean;
      pushOutActive: boolean; choicePending: boolean; choiceShooter: 0 | 1 }
  | { rule: 'snooker';   scores: [number, number]; redsLeft: number; colorOn: number | null;
      freeBall: number | null; freeBallPending: boolean; spotPending: number[]; currentColorIdx: number;
      colorSeqActive: boolean; replayBlack: boolean; missPending: boolean; missFoulPlayer: 0 | 1 }
  | { rule: 'straight';  scores: [number, number]; target: number; breakBallId: number | null;
      called: { ballId: number; pocket: number } | null; spotPending: number[]; foulStreaks: [number, number];
      breakChoicePending: boolean; breakFoulPlayer: 0 | 1; fullRerack: boolean }
  | { rule: 'onepocket'; scores: [number, number]; pockets: [number | null, number | null];
      ballsToWin: [number, number]; pocketedBy: [number[], number[]]; spotFromPocket: boolean;
      spotPending: number[] /*开球进球/拿球复位的待摆回球*/ }
)

export interface RuleModule<S extends GameState> {
  createGame(mode: MatchMode): S
  applyShot(state: S, outcome: ShotOutcome): S
  confirmCuePlaced?(state: S): S
  legalTargets(state: S): number[]
  rackBalls(table: TableGeom): Ball[]
  ballStyle(id: number): BallAppearance
  placeCueConstraint(state: S): 'behind-head-string' | 'snooker-d' | 'free'
}
