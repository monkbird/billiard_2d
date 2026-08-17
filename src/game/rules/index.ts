// 规则注册表：各玩法 RuleModule 的中央入口，上层组件统一经 RULES 分发，
// 不再直接引用具体规则模块（阶段 0 登记 eightball，阶段 2 加入 nineball）。
// 全局蓝图出处：docs/superpowers/plans/2026-08-14-multi-game-modes.md「全局接口蓝图」
import type { GameState, Rule, RuleModule } from './types'
import * as eightball from './eightball'
import * as nineball from './nineball'
import * as tenball from './tenball'
import * as straight from './straight'
import * as onepocket from './onepocket'
import * as snooker from './snooker'

// 已落地实现的规则集合（阶段 0 仅八球；后续规则实现后逐项加入）。
// 用该子集做映射类型而非 Record<Rule, ...>：Record 要求六种规则全部登记，
// 阶段 0 无法满足；子集映射同时保证索引 RULES[state.rule] 返回该规则专属状态
// （无需强转即可拿到 EightBallState 等具体形状）
export type RegisteredRule = 'eightball' | 'nineball' | 'tenball' | 'straight' | 'onepocket' | 'snooker'

export const RULES: { [R in RegisteredRule]: RuleModule<Extract<GameState, { rule: R }>> } = {
  eightball: {
    createGame: eightball.createGame,
    applyShot: eightball.applyShot,
    confirmCuePlaced: eightball.confirmCuePlaced,
    legalTargets: eightball.legalTargets,
    rackBalls: eightball.rackBalls,
    ballStyle: eightball.ballStyle,
    placeCueConstraint: eightball.placeCueConstraint
  },
  nineball: {
    createGame: nineball.createGame,
    applyShot: nineball.applyShot,
    confirmCuePlaced: nineball.confirmCuePlaced,
    legalTargets: nineball.legalTargets,
    rackBalls: nineball.rackBalls,
    ballStyle: nineball.ballStyle,
    placeCueConstraint: nineball.placeCueConstraint
  },
  tenball: {
    createGame: tenball.createGame,
    applyShot: tenball.applyShot,
    confirmCuePlaced: tenball.confirmCuePlaced,
    legalTargets: tenball.legalTargets,
    rackBalls: tenball.rackBalls,
    ballStyle: tenball.ballStyle,
    placeCueConstraint: tenball.placeCueConstraint
  },
  straight: {
    createGame: straight.createGame,
    applyShot: straight.applyShot,
    confirmCuePlaced: straight.confirmCuePlaced,
    legalTargets: straight.legalTargets,
    rackBalls: straight.rackBalls,
    ballStyle: straight.ballStyle,
    placeCueConstraint: straight.placeCueConstraint
  },
  onepocket: {
    createGame: onepocket.createGame,
    applyShot: onepocket.applyShot,
    confirmCuePlaced: onepocket.confirmCuePlaced,
    legalTargets: onepocket.legalTargets,
    rackBalls: onepocket.rackBalls,
    ballStyle: onepocket.ballStyle,
    placeCueConstraint: onepocket.placeCueConstraint
  },
  snooker: {
    createGame: snooker.createGame,
    applyShot: snooker.applyShot,
    confirmCuePlaced: snooker.confirmCuePlaced,
    legalTargets: snooker.legalTargets,
    rackBalls: snooker.rackBalls,
    ballStyle: snooker.ballStyle,
    placeCueConstraint: snooker.placeCueConstraint
  }
}

// 类型桥接：全 6 联合 Rule 索引窄注册表 RegisteredRule 前的守卫。
// 未登记（十球/斯诺克/直球/一袋球等后续任务才实现的玩法）返回 false，
// 调用方回退/禁用，无需 as 强转
export function isRegisteredRule(rule: Rule): rule is RegisteredRule {
  return Object.prototype.hasOwnProperty.call(RULES, rule)
}

export type { GameState, Rule, RuleModule } from './types'
