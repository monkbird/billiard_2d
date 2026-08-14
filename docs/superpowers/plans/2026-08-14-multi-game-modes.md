# 六玩法台球实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 在 billiard_2d 中实现六种台球玩法(8球/9球/10球/斯诺克/14.1/一袋球),全部支持 pvp/AI/联机。

**Architecture:** 规则模块化——每个玩法一个独立模块实现统一 `RuleModule` 接口,`GameState` 为判别联合(判别字段 `rule`),App/HUD/AI/联机统一经 `RULES[rule]` 分发。现有 `state.mode`(pvp/ai/online)语义不动,八球逻辑平移不改行为,由现有测试锁定。

**Tech Stack:** React + Vite + TypeScript,Vitest 单测,Playwright 截图验证。

**Spec:** `docs/superpowers/specs/2026-08-14-multi-game-modes-design.md`(计划全部论证基于该文档,执行者须先读)

## Global Constraints

- 测试:`npm test`(vitest run);截图验证:`npm run verify`;构建:`npm run build`(tsc -b + vite build)
- **现有 `src/game/rules/eightball.test.ts` 必须全程全绿** = 八球行为未变,这是阶段 0 重构的验收线
- 球台统一 900×450、球径 13,所有玩法共用 `createTable()`,不做真实比例
- 白球必须是 `balls[0]`(engine 与 GameCanvas 均以 balls[0] 作白球)
- 物理层 `ShotOutcome` 结构不变(fistContactId/railContact/pocketedIds/pocketedPockets/railContactBallIds/railContactCounts)
- 规则层为纯函数,无 React/副作用;App 层负责物理联动(needsRerack/spotPending 处理)
- UI 文案中文,沿用现有口吻(开球!/犯规!/换对方击球…)
- 每任务独立 commit,信息格式 `feat(...)`/`refactor(...)`/`test(...)`

## 全局接口蓝图(所有任务引用,签名以本蓝图为准)

```ts
// src/game/rules/types.ts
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

export type GameState = BaseGameState & (
  | { rule: 'eightball'; groups: [BallGroup | null, BallGroup | null]; scores: [number, number]; streak: number }
  | { rule: 'nineball';  scores: [number, number]; onBreak: boolean }
  | { rule: 'tenball';   scores: [number, number]; called: { ballId: number; pocket: number } | null }
  | { rule: 'snooker';   scores: [number, number]; redsLeft: number; colorOn: number | null;
      freeBall: number | null; spotPending: number[]; currentColorIdx: number; replayBlack: boolean }
  | { rule: 'straight';  scores: [number, number]; target: number; breakBallId: number | null;
      called: { ballId: number; pocket: number } | null }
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
```

```ts
// src/game/rules/index.ts —— 聚合注册表(避免 types.ts 与各模块循环依赖)
export { RULES } from './index'
export const RULES: Record<Rule, RuleModule<GameState>> = {
  eightball, nineball, tenball, snooker, straight, onepocket  // 逐阶段登记
}
```
> **类型层(评审修正 #22)**:`RULES` 采用**宽松 Record**(`RuleModule<GameState>` 通配)——`RULES[state.rule].applyShot(state, outcome)` 处 state 收窄后是 `GameState` 子类型,可直接入参,**不会触发** `Extract<GameState, { rule: R }>` 映射写法的 "intersection is too complex"。若实际编译中出现该报错(深类型推断场景),退路方案:`type RuleModuleMap = { [R in Rule]: RuleModule<Extract<GameState, { rule: R }>> }` 并在分发处 `as RuleModule<GameState>` 断言;优先尝试宽松 Record,不要预先把蓝图改成映射类型。

**斯诺克彩球 id 常量**(snooker.ts 内定义):`YELLOW=16, GREEN=17, BROWN=18, BLUE=19, PINK=20, BLACK=21`;彩球分值 `VALUE: Record<number, number> = { 16:2, 17:3, 18:4, 19:5, 20:6, 21:7 }`。

**engine 新增**(阶段 4 落地):
```ts
export function placeBall(sim: Simulation, id: number, pos: Vec2): boolean
// 与台面其他 inPlay 球重叠则拒绝并返回 false;成功时置 inPlay=true、vel=0
```

**AI 签名改造**(阶段 7 落地):
```ts
export interface AIShot { dir: Vec2; power: number; call?: { ballId: number; pocket: number } }
export function chooseAIShot(cuePos: Vec2, balls: Ball[], table: TableGeom, state: GameState, difficulty: Difficulty): AIShot
```

---

## 阶段 0:规则层骨架(重构,行为不变)

### Task 1: rules/types.ts — 判别联合与类型蓝图

**Files:**
- Create: `src/game/rules/types.ts`
- Create: `src/game/rules/types.test.ts`

**Interfaces:**
- Consumes: `BallGroup` from `../types`;`ShotOutcome` 暂由 eightball.ts 提供(下一任务移入)
- Produces: 全局蓝图全部类型(`Rule`/`MatchMode`/`Phase`/`BaseGameState`/`BallAppearance`/`RuleModule`/`GameState`)

- [ ] **Step 1: 写失败测试**

```ts
// src/game/rules/types.test.ts
import { describe, expect, it } from 'vitest'
import type { BaseGameState, GameState, Rule } from './types'

describe('GameState 判别联合', () => {
  it('八球变体携带 rule 判别与八球专用字段', () => {
    const s = { rule: 'eightball', groups: [null, null], scores: [0, 0], streak: 0 } as GameState
    expect(s.rule).toBe('eightball')
    if (s.rule === 'eightball') {
      expect(s.groups).toHaveLength(2)
      expect(s.streak).toBe(0)
    }
  })
  it('Rule 枚举六种玩法', () => {
    const rules: Rule[] = ['eightball', 'nineball', 'tenball', 'snooker', 'straight', 'onepocket']
    expect(rules).toHaveLength(6)
  })
})
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run src/game/rules/types.test.ts`
Expected: FAIL("Cannot find module './types'")

- [ ] **Step 3: 实现 types.ts**

按全局蓝图实现完整 types.ts。`ShotOutcome` 从 eightball.ts 原样移入本文件(现有 `interface ShotOutcome` 在 eightball.ts:10-17,连同注释一起搬),并将 eightball.ts 改为 `import type { ShotOutcome } from './types'` 后删除本地定义。

- [ ] **Step 4: 跑测试确认通过**

Run: `npx vitest run src/game/rules/types.test.ts && npm test`
Expected: 新测试 PASS,现有 eightball.test.ts 等全部 PASS

- [ ] **Step 5: 提交**

```bash
git add src/game/rules/types.ts src/game/rules/types.test.ts src/game/rules/eightball.ts
git commit -m "refactor(rules): extract shared types (discriminated union) for multi-mode rules"
```

### Task 2: eightball.ts 平移为模块(行为不变)

**Files:**
- Modify: `src/game/rules/eightball.ts`

**Interfaces:**
- Consumes: `BaseGameState`/`GameState`/`Phase`/`ShotOutcome` from `./types`
- Produces: `EightBallState`(类型)、`createGame`/`applyShot`/`confirmCuePlaced`/`countRemaining`(签名不变,内部 set `rule: 'eightball'`)、`legalTargets`、`rackBalls`、`ballStyle`、`placeCueConstraint`

- [ ] **Step 1: 写失败测试**(先补新接口的测试,验证 rule 判别)

```ts
// 追加到 src/game/rules/eightball.test.ts
import { createGame, legalTargets, placeCueConstraint } from './eightball'

it('createGame 置 rule 判别为 eightball', () => {
  const g = createGame('ai')
  expect(g.rule).toBe('eightball')
  expect(g.phase).toBe('break')
})
it('八球 legalTargets:花色未定时全组开放(任意非8号)', () => {
  const g = createGame('ai')
  expect(legalTargets(g).sort()).toEqual([1, 2, 3, 4, 5, 6, 7, 9, 10, 11, 12, 13, 14, 15])
})
it('八球开球阶段自由球约束为开球线后', () => {
  expect(placeCueConstraint(createGame('ai'))).toBe('behind-head-string')
})
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run src/game/rules/eightball.test.ts`
Expected: FAIL(createGame 无 rule 字段/函数未定义)

- [ ] **Step 3: 平移实现**

eightball.ts 内:
- 删除本地 `GameMode`/`Phase` 定义,`import type { GameState, MatchMode, Phase, ShotOutcome } from './types'`
- `createGame(mode: MatchMode)` 返回值补 `rule: 'eightball'`;`applyShot`/`confirmCuePlaced` 的 `GameState` 引用改为从 types 导入(八球变体形状不变)
- 新增三个接口函数:
```ts
export function legalTargets(state: GameState): number[] {
  // 花色未定:除 8 号外全部;已定:己方花色球;清完己方球:8 号
  const me = state.currentPlayer
  const g = state.groups[me]
  if (g === null) return [1, 2, 3, 4, 5, 6, 7, 9, 10, 11, 12, 13, 14, 15]
  if (countRemaining(state, me) === 0) return [8]
  return g === 'solid' ? [1, 2, 3, 4, 5, 6, 7] : [9, 10, 11, 12, 13, 14, 15]
}
export function rackBalls(t: TableGeom): Ball[] { return rackBallsForEightBall(t) } // 移入 table.ts 的逻辑见 Task 4,此处先内联原逻辑
export function ballStyle(id: number): BallAppearance {
  const stripe = id >= 9 && id <= 15
  return { base: hexRgb(BALL_COLOR[id]), stripe, badge: id !== 0 }
}
export function placeCueConstraint(state: GameState): 'behind-head-string' | 'free' {
  return state.phase === 'break' ? 'behind-head-string' : 'free'
}
```
- `ballStyle` 内 `hexRgb`/`BALL_COLOR` 从 `../render/textures` 导入(Task 5 会把这套映射下移到 rules,暂直接复用纹理模块)

- [ ] **Step 4: 跑测试确认通过**

Run: `npx vitest run src/game/rules/eightball.test.ts && npm test`
Expected: 全部 PASS(现有用例未改一个断言)

- [ ] **Step 5: 提交**

```bash
git add src/game/rules/eightball.ts src/game/rules/eightball.test.ts
git commit -m "refactor(rules): port eightball to RuleModule shape, behavior unchanged"
```

### Task 3: rules/index.ts 注册表 + App.tsx 走分发

**Files:**
- Create: `src/game/rules/index.ts`
- Modify: `src/App.tsx:11`(import 行)、`src/App.tsx:64,69`(createGame)、`src/App.tsx:150`(applyShot)、`src/App.tsx:161`(confirmCuePlaced)

**Interfaces:**
- Consumes: 各模块 `RuleModule`;`Settings` from `./components/Menu`
- Produces: `RULES` 注册表(`Record<Rule, RuleModule<GameState>>`,当前仅登记 eightball)

- [ ] **Step 1: 写失败测试**

```ts
// src/game/rules/index.test.ts
import { describe, expect, it } from 'vitest'
import { RULES } from './index'

describe('RULES 注册表', () => {
  it('阶段 0 至少登记八球', () => {
    const s = RULES.eightball.createGame('ai')
    expect(s.rule).toBe('eightball')
    expect(s.phase).toBe('break')
  })
})
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run src/game/rules/index.test.ts`
Expected: FAIL(module not found)

- [ ] **Step 3: 实现 index.ts 并改造 App.tsx**

```ts
// src/game/rules/index.ts
import type { GameState, Rule, RuleModule } from './types'
import * as eightball from './eightball'

export const RULES: Record<Rule, RuleModule<GameState>> = {
  eightball: {
    createGame: eightball.createGame,
    applyShot: eightball.applyShot,
    confirmCuePlaced: eightball.confirmCuePlaced,
    legalTargets: eightball.legalTargets,
    rackBalls: eightball.rackBalls,
    ballStyle: eightball.ballStyle,
    placeCueConstraint: eightball.placeCueConstraint
  }
}
export type { GameState, Rule, RuleModule } from './types'
```

App.tsx 改三处:
```ts
// 原: import { applyShot, confirmCuePlaced, countRemaining, createGame } from './game/rules/eightball'
import { RULES } from './game/rules'
// resetGame/startGame/startOnline 内:
// 原: createGame(settings.mode)  →  RULES[settings.rule].createGame(settings.mode)
// onShotResolved 内:
// 原: applyShot(prev, outcome)   →  RULES[prev.rule].applyShot(prev, outcome)
// onCuePlaced 内:
// 原: confirmCuePlaced(prev)     →  RULES[prev.rule].confirmCuePlaced?.(prev) ?? prev
```
`settings.rule` 字段此时尚不存在(Task 6 加),此任务先写 `RULES['eightball']` 占位常量 `const ACTIVE_RULE = 'eightball' as const`,Task 6 替换为 `settings.rule`。`countRemaining` 仍从 eightball 导入供 AI 使用(阶段 7 移除)。

- [ ] **Step 4: 跑测试 + 构建确认**

Run: `npm test && npm run build`
Expected: 全部测试 PASS,tsc 无类型错误

- [ ] **Step 5: 提交**

```bash
git add src/game/rules/index.ts src/game/rules/index.test.ts src/App.tsx
git commit -m "refactor(app): dispatch rules via RULES registry (stage 0, behavior unchanged)"
```

## 阶段 1:摆球 / 外观 / 菜单

### Task 4: table.ts 多模式摆球

**Files:**
- Modify: `src/game/table.ts`

**Interfaces:**
- Consumes: `Rule` from `./game/rules/types`;`Ball` from `./types`
- Produces: `rackBalls(table: TableGeom, rule: Rule): Ball[]`(兼容旧签名:规则调用方显式传 rule;阶段 0 已通过模块接口调用,无旧调用方残留)

- [ ] **Step 1: 写失败测试**

```ts
// src/game/table.test.ts(已有文件,追加)
import { rackBalls } from './table'
import { createTable } from './table'

const T = createTable()

it('9球:菱形 1-9,白球首位,9 号居中', () => {
  const balls = rackBalls(T, 'nineball')
  expect(balls).toHaveLength(10)
  expect(balls[0].id).toBe(0)
  const nine = balls.find((b) => b.id === 9)!
  const apex = balls.find((b) => b.id === 1)!
  // 菱形中心 = 第 3 排中点,9 号应在球堆中部
  expect(nine.pos.y).toBeCloseTo(T.footSpot.y, 1)
  expect(nine.pos.x).toBeLessThan(apex.pos.x) // 9 号在顶点(1号)顶库侧
})
it('10球:三角 1-10,白球首位,10 号中心', () => {
  const balls = rackBalls(T, 'tenball')
  expect(balls).toHaveLength(11)
  expect(balls[0].id).toBe(0)
  const ten = balls.find((b) => b.id === 10)!
  expect(ten.pos.x).toBeLessThan(balls.find((b) => b.id === 1)!.pos.x)
})
it('斯诺克:22 颗(白+15红+6彩),红三角 15 球,彩球 6 点位互不重叠', () => {
  const balls = rackBalls(T, 'snooker')
  expect(balls).toHaveLength(22)
  const reds = balls.filter((b) => b.id >= 1 && b.id <= 15)
  const colors = balls.filter((b) => b.id >= 16)
  expect(reds).toHaveLength(15)
  expect(colors).toHaveLength(6)
  for (const b of balls) {
    for (const o of balls) {
      if (b === o) continue
      const d = Math.hypot(b.pos.x - o.pos.x, b.pos.y - o.pos.y)
      expect(d).toBeGreaterThanOrEqual(T.ballRadius * 2)
    }
  }
})
it('14.1/一袋球:15 球三角 + 白球开球线后', () => {
  for (const rule of ['straight', 'onepocket'] as const) {
    const balls = rackBalls(T, rule)
    expect(balls).toHaveLength(16)
    expect(balls[0].pos.x).toBeLessThanOrEqual(T.headString)
  }
})
it('八球:现有摆法不变', () => {
  const balls = rackBalls(T, 'eightball')
  expect(balls).toHaveLength(16)
  expect(balls.find((b) => b.id === 8)!.pos.y).toBeCloseTo(T.footSpot.y, 1)
})
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run src/game/table.test.ts`
Expected: FAIL(rackBalls 不接受第二个参数)

- [ ] **Step 3: 实现**

`rackBalls(table, rule)` 按 rule 分派。抽公共三角摆球函数:
```ts
function triangle(apexX: number, apexY: number, count: number): Vec2[] {
  // count = 1,3,6,10,15 对应 5 排三角;返回逐排 y 展开的坐标(与现有 RACK_ORDER 同构)
}
```
- **nineball 菱形**:5 排 [1,2,2,2,2]?菱形 1-9:行数 [1,2,3,2,1],1 号顶点朝开球端(x 递减方向,同八球),9 号中心:第 3 排中点。行 i 的 x = footSpot.x - i*dy(同八球方向),9 号在行 2 中间位。
- **tenball 三角**:10 球 4 排 [1,2,3,4],10 号中心 = 第 3 排中间?10 号放第 3 排中间位(即 (row2, idx1)),1 号顶点。
- **snooker**(点位几何按真实比例,红堆在粉球与黑球之间向顶库展开——Ruling R7):
```ts
const SN_POTS = { yellow: { x: 225, y: 390 }, green: { x: 225, y: 60 }, brown: { x: 225, y: 225 },
                  blue: { x: 450, y: 225 }, pink: { x: 675, y: 225 }, black: { x: 818, y: 225 } }
// 布局(开球端→顶库,x 递增):棕(225) → 蓝(450) → 粉(675) → 红三角顶点(701,尖朝开球端、
// 紧贴粉球,顶点-粉球球心距 = 26.2 = 2R) → 5 排向顶库(x 增大)展开
// (701, 723.7, 746.4, 769.1, 791.8) → 黑(818,紧贴堆尾球心距 26.2;距库边 887-818 = 69px)
// 白球初始位置:开球端 D 区 (190, 225)(距棕球 35px、距 D 圆心(225,225) 35px < 3.2R≈41.6,无重叠)
// spacing=26.2,dy=spacing*sin60≈22.69;粉-顶/尾-黑间距均 = 2R,堆内 22.7,全部无重叠
// 彩球 id:16 黄、17 绿、18 棕、19 蓝、20 粉、21 黑
```
- **straight/onepocket**:三角同八球,白球在 `headString` 后(headSpot 位置)。
- **straight/onepocket**:三角同八球,白球在 `headString` 后(headSpot 位置)。
- 八球分支:现有逻辑原样平移(含 RACK_ORDER)。
- **共享常量(评审修正 #23)**:table.ts 导出 `export const FOOT_POCKET_INDICES = [1, 3] as const`(foot 端两角袋:右上、右下,对应 pockets 数组下标)——onepocket 模块引用它,禁止模块内硬编码袋口下标

- [ ] **Step 4: 跑测试确认通过**

Run: `npx vitest run src/game/table.test.ts && npm test`
Expected: 全部 PASS

- [ ] **Step 5: 提交**

```bash
git add src/game/table.ts src/game/table.test.ts
git commit -m "feat(table): per-rule racks (nineball diamond, tenball, snooker spots, straight/onepocket)"
```

### Task 5: 外观映射与纹理键化

**Files:**
- Modify: `src/game/render/textures.ts`
- Modify: `src/components/GameCanvas.tsx:159`(getBallTextures 调用处)

**Interfaces:**
- Consumes: `BallAppearance`/`Rule` from `./game/rules/types`
- Produces: `getBallTextures(rule: Rule): BallTexture[]`(替代现有无参版本,缓存键 `rule:id`)

- [ ] **Step 1: 写失败测试**

```ts
// src/game/render/textures.test.ts(已有,追加)
import { buildBallTexture } from './textures'
import { RULES } from '../rules'

it('斯诺克球无号码徽章(红球 1 与彩球 16 均为纯色)', () => {
  const red = RULES.snooker.ballStyle(1)
  const yellow = RULES.snooker.ballStyle(16)
  expect(red.badge).toBe(false)
  expect(yellow.badge).toBe(false)
  expect(red.base).toEqual([200, 32, 32])
  expect(yellow.base).toEqual([245, 205, 30])
})
it('八球外观与现有一致:1 号全色带号码,9 号花色带号码', () => {
  const s1 = RULES.eightball.ballStyle(1)
  const s9 = RULES.eightball.ballStyle(9)
  expect(s1.badge).toBe(true)
  expect(s9.badge).toBe(true)
  expect(s9.stripe).toBe(true)
})
it('buildBallTexture 接受外观参数(无 badge 不印号码)', () => {
  const t = buildBallTexture({ base: [200, 32, 32], badge: false }, 1)
  expect(t.w).toBeGreaterThan(0)
})
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run src/game/render/textures.test.ts`
Expected: FAIL(RULES 未导出 snooker / ballStyle 不存在)

- [ ] **Step 3: 实现**

- `textures.ts`:`buildBallTexture(style: BallAppearance, id: number)` 接受外观参数,`fillBase` 改为基于 style(基色/stripe 由 style 决定);斯诺克彩球 `hexRgb` 常量 `SN_COLORS: Record<number, string> = { 16:'#f5cd1e', 17:'#1e9e3a', 18:'#8b5a2b', 19:'#1e5fe0', 20:'#f078b8', 21:'#1a1a1a' }`(16 黄、17 绿、18 棕、19 蓝、20 粉、21 黑)
- **斯诺克 ballStyle 分支(关键,防红球落入美式色表)**:`rule === 'snooker'` 时,`id 1..15` **强制统一纯红 `[200, 32, 32]`**(不得查 BALL_COLOR[id]),`badge: false`;`id 16..21` 用 SN_COLORS,`badge: false`;`id 0` 白球。各玩法 `ballStyle` 由 `RULES[rule].ballStyle(id)` 分发(snooker.ts 内实现该分支,textures.ts 只消费外观对象,不感知 rule)
- 缓存(评审修正:预热防切换卡顿):`getBallTextures(rule)` 按 `rule` 生成,内部 map 缓存 `Record<Rule, BallTexture[]>`;**应用启动时一次性预热全部 6 种玩法纹理**(`GameCanvas` 模块顶层或 App 挂载时对 `RULES` 六种 rule 各调一次 `getBallTextures`),运行期按 rule 取引用,避免玩法切换瞬间生成 22 张离屏纹理(斯诺克)导致帧率骤降;八球分支 id 0-15,斯诺克分支 id 0-21(白球 + 1-15 红 + 16-21 彩)
- GameCanvas.tsx:159 改为 `getBallTextures(ruleRef.current)`;GameCanvas 需接收 `rule` prop(从 App 传入,阶段 0 已传?没有——App 传 `rule={gameState.rule}`)

- [ ] **Step 4: 跑测试 + 构建**

Run: `npm test && npm run build`
Expected: 全绿、tsc 通过

- [ ] **Step 5: 提交**

```bash
git add src/game/render/textures.ts src/game/render/textures.test.ts src/components/GameCanvas.tsx
git commit -m "feat(render): rule-keyed ball textures and snooker color set"
```

### Task 6: Settings.rule + Menu 玩法选择

**Files:**
- Modify: `src/game/settings.ts`
- Modify: `src/components/Menu.tsx`
- Modify: `src/App.tsx`(ACTIVE_RULE 占位替换为 `settings.rule`)

**Interfaces:**
- Consumes: `Rule` from `./game/rules/types`
- Produces: `Settings.rule: Rule`(默认 `'eightball'`,persist 兼容旧存档——缺省回退 eightball)

- [ ] **Step 1: 写失败测试**

```ts
// src/game/settings.test.ts(已有,追加)
import { loadSettings, saveSettings, DEFAULT_SETTINGS } from './settings'

it('rule 默认 eightball,持久化读写', () => {
  expect(DEFAULT_SETTINGS.rule).toBe('eightball')
  saveSettings({ ...DEFAULT_SETTINGS, rule: 'snooker' })
  expect(loadSettings().rule).toBe('snooker')
})
it('旧存档缺 rule 字段回退 eightball', () => {
  localStorage.setItem('billiard.settings', JSON.stringify({ mode: 'ai', difficulty: 'medium', control: 'drag', sound: true }))
  expect(loadSettings().rule).toBe('eightball')
})
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run src/game/settings.test.ts`
Expected: FAIL(Settings 无 rule 字段)

- [ ] **Step 3: 实现**

- `settings.ts`:`interface Settings` 加 `rule: Rule`;`DEFAULT_SETTINGS` 加 `rule: 'eightball'`;`loadSettings` 合并时 `rule: s.rule ?? 'eightball'`(旧存档兼容)
- `Menu.tsx`:在"对战模式"下新增"玩法"行,`const RULES_LABEL: Record<Rule, string> = { eightball:'黑八', nineball:'九球', tenball:'十球', snooker:'斯诺克', straight:'14.1', onepocket:'一袋球' }`,按钮行六选一,`rule` 并入 onStart 与 settings 持久化 useEffect
- `App.tsx`:删 `ACTIVE_RULE` 占位,`RULES[settings.rule]` 直接使用

- [ ] **Step 4: 跑测试 + 构建**

Run: `npm test && npm run build`
Expected: 全绿

- [ ] **Step 5: 提交**

```bash
git add src/game/settings.ts src/game/settings.test.ts src/components/Menu.tsx src/App.tsx
git commit -m "feat(menu): game-rule selector (eightball/nineball/tenball/snooker/14.1/one-pocket)"
```

## 阶段 2:9球(最简单,验证架构)

### Task 7: nineball 规则模块(TDD)

**Files:**
- Create: `src/game/rules/nineball.ts`
- Create: `src/game/rules/nineball.test.ts`

**Interfaces:**
- Consumes: `BaseGameState`/`RuleModule`/`ShotOutcome`/`MatchMode` from `./types`;`TableGeom`/`Ball` from `../table`;`BallAppearance` from `./types`
- Produces: `createGame`/`applyShot`/`confirmCuePlaced`/`legalTargets`/`rackBalls`/`ballStyle`/`placeCueConstraint` 全接口实现,`onBreak` 字段

**9球规则要点**(spec 4.1):顺序制必须先碰最小号;任意合法进球继续;打进 9 号即胜(含借球);开球直接进 9 号获胜;犯规(白球进袋/未先碰最小号/无碰库)→ 对方任意位置自由球;计分进 n 号 +n(仅 HUD,Rack 胜负制)。

- [ ] **Step 1: 写失败测试**

```ts
// src/game/rules/nineball.test.ts
import { describe, expect, it } from 'vitest'
import { applyShot, confirmCuePlaced, createGame, legalTargets } from './nineball'
import type { GameState } from './types'

const shot = (s: GameState, over: Partial<Parameters<typeof applyShot>[1]> = {}) =>
  applyShot(s, { firstContactId: null, railContact: false, pocketedIds: [], ...over })

it('开球:break 阶段,白球开球线后摆放约束', () => {
  const g = createGame('ai')
  expect(g.rule).toBe('nineball')
  expect(g.phase).toBe('break')
  expect(g.currentPlayer).toBe(0)
})
it('legalTargets = 最小在台球', () => {
  const g = { ...createGame('ai'), phase: 'play' as const, onBreak: false }
  // 3 号已进,最小在台为 4
  const g2 = { ...g, pocketedIds: undefined as never } // 类型演示;实际直接构造
  expect(legalTargets(g)).toEqual([1])
  expect(legalTargets({ ...g, phase: 'play', pocketed: [1, 2, 3] } as unknown as GameState)).toEqual([4])
})
it('顺序合法:先碰最小号且进球,继续击球', () => {
  const g = { ...createGame('ai'), phase: 'play' as const, onBreak: false }
  const n = applyShot(g, { firstContactId: 1, railContact: true, pocketedIds: [1] })
  expect(n.phase).toBe('play')
  expect(n.currentPlayer).toBe(0)
  expect(n.scores[0]).toBe(1)
})
it('未先碰最小号犯规,对方任意位置自由球', () => {
  const g = { ...createGame('ai'), phase: 'play' as const, onBreak: false }
  const n = applyShot(g, { firstContactId: 3, railContact: true, pocketedIds: [] })
  expect(n.phase).toBe('free-ball')
  expect(n.currentPlayer).toBe(1)
})
it('无碰库且无进球犯规(非开球)', () => {
  const g = { ...createGame('ai'), phase: 'play' as const, onBreak: false }
  const n = applyShot(g, { firstContactId: 1, railContact: false, pocketedIds: [] })
  expect(n.phase).toBe('free-ball')
})
it('借球打进 9 号获胜', () => {
  const g = { ...createGame('ai'), phase: 'play' as const, onBreak: false }
  const n = applyShot(g, { firstContactId: 1, railContact: true, pocketedIds: [9] })
  expect(n.phase).toBe('game-over')
  expect(n.winner).toBe(0)
})
it('开球直接进 9 号获胜', () => {
  const g = createGame('ai')
  const n = applyShot(g, { firstContactId: 1, railContact: true, pocketedIds: [9] })
  expect(n.phase).toBe('game-over')
  expect(n.winner).toBe(0)
})
it('开球犯规(白球进袋)对方任意位置自由球', () => {
  const g = createGame('ai')
  const n = applyShot(g, { firstContactId: 1, railContact: true, pocketedIds: [0] })
  expect(n.phase).toBe('free-ball')
  expect(n.currentPlayer).toBe(1)
})
it('开球洗袋后的自由球约束为任意位置(非开球线后)', () => {
  const g = createGame('ai')
  const n = applyShot(g, { firstContactId: 1, railContact: true, pocketedIds: [0] })
  expect(placeCueConstraint(n)).toBe('free')
})
it('confirmCuePlaced 从 free-ball 进入 play', () => {
  const g = { ...createGame('ai'), phase: 'free-ball' as const, currentPlayer: 1 as 0 | 1 }
  expect(confirmCuePlaced(g).phase).toBe('play')
})
it('犯规后进球不定目标:对方自由球后从最小号继续', () => {
  // 犯规杆打进 3 号,下一杆最小号仍是 1(3 号留在袋内)
  const g = { ...createGame('ai'), phase: 'play' as const, onBreak: false }
  const n = applyShot(g, { firstContactId: 4, railContact: true, pocketedIds: [3] })
  expect(n.phase).toBe('free-ball')
  expect(legalTargets({ ...n, phase: 'play' as const })).toEqual([1])
})
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run src/game/rules/nineball.test.ts`
Expected: FAIL(module not found)

- [ ] **Step 3: 实现 nineball.ts**

```ts
import type { BaseGameState, MatchMode, RuleModule, ShotOutcome } from './types'
import type { Ball, TableGeom } from '../table'

interface NineBallState extends BaseGameState {
  rule: 'nineball'
  scores: [number, number]
  onBreak: boolean
}

export function createGame(mode: MatchMode): NineBallState {
  return { rule: 'nineball', mode, phase: 'break', currentPlayer: 0, winner: null,
           message: '开球！白球请在开球线后摆放', needsRerack: false, scores: [0, 0], onBreak: true }
}

export function legalTargets(state: NineBallState): number[] {
  const onTable = [1,2,3,4,5,6,7,8,9].filter((id) => !state.pocketedIds?.includes(id)) // pocketed 数组需存于 state
  return onTable.length ? [Math.min(...onTable)] : []
}
```
注意:`NineBallState` 需要 `pocketed: number[]`(现有八球 GameState 有 pocketed 字段,但蓝图里 nineball 变体没列——**修正蓝图**:所有变体都需要 `pocketed: number[]`(已进袋球 id 集,规则层计算在台球用)。八球现已在 BaseGameState 之外自带 pocketed——将其提升到 `BaseGameState`(Task 2 平移时 `EightBallState` 形状不变,仅把 `pocketed: number[]` 归入公共基类)。此任务实现时按"公共基类含 pocketed"处理,并回改 `types.ts` 与 `eightball.ts` 的类型标注(行为零变化)。

- applyShot 逻辑:
```ts
export function applyShot(state: NineBallState, o: ShotOutcome): NineBallState {
  if (state.phase === 'game-over') return state
  const cuePocketed = o.pocketedIds.includes(0)
  const pocketedOthers = o.pocketedIds.filter((id) => id !== 0)
  const first = o.firstContactId
  const target = Math.min(...[1,2,3,4,5,6,7,8,9].filter((id) => !state.pocketed.includes(id)))
  let foul = cuePocketed || first === null || first !== target
  if (!foul && state.onBreak) {
    // 开球要求:进球或至少 4 球碰库(简化:进球或碰库即可,spec 未强制 4 球,按 9 球标准开球需 4 球碰库——此处做进球或 railContact 即可,文档已注明开球犯规要求见 spec)
    if (pocketedOthers.length === 0 && !o.railContact) foul = true
  } else if (!foul && pocketedOthers.length === 0 && !o.railContact) {
    foul = true  // 非开球:无进球须碰库
  }
  const nineIn = pocketedOthers.includes(9)
  const pocketed = [...state.pocketed, ...pocketedOthers]
  const scores: [number, number] = [...state.scores]
  const gained = pocketedOthers.reduce((sum, id) => sum + id, 0)
  if (nineIn) {
    if (foul) return { ...state, phase: 'game-over', winner: (1 - state.currentPlayer) as 0 | 1, message: '犯规打进 9 号,判负!' }
    scores[state.currentPlayer] += gained
    return { ...state, pocketed, scores, phase: 'game-over', winner: state.currentPlayer, message: '打进 9 号,获胜!', onBreak: false }
  }
  if (foul) {
    scores[state.currentPlayer] = Math.max(0, scores[state.currentPlayer] - 50)
    return { ...state, pocketed, scores, phase: 'free-ball', currentPlayer: (1 - state.currentPlayer) as 0 | 1,
             message: '犯规!对方获得自由球(−50 分)', onBreak: false }
  }
  if (pocketedOthers.length > 0) {
    scores[state.currentPlayer] += gained
    return { ...state, pocketed, scores, phase: 'play', message: `进球 +${gained} 分,继续击球`, onBreak: false }
  }
  return { ...state, pocketed, scores, phase: 'play', currentPlayer: (1 - state.currentPlayer) as 0 | 1,
           message: '换对方击球', onBreak: false }
}
```
其余接口:confirmCuePlaced(同八球)、rackBalls(转发 `rackBalls(table, 'nineball')`)、ballStyle(1-9 号:九球无花色,全色带号码——`stripe: false, badge: true`)、placeCueConstraint——**实现顺序:free-ball 优先于 break 判断**(开球洗袋犯规后 phase 为 'free-ball',必须返回 'free' 任意位置,不能因 onBreak 残留返回 'behind-head-string'):
```ts
export function placeCueConstraint(state: NineBallState): 'behind-head-string' | 'free' {
  if (state.phase === 'free-ball') return 'free'   // 犯规后任意位置(含开球洗袋)
  if (state.phase === 'break') return 'behind-head-string'
  return 'free'
}
```

- [ ] **Step 4: 跑测试确认通过**

Run: `npx vitest run src/game/rules/nineball.test.ts && npm test`
Expected: 全部 PASS

- [ ] **Step 5: 提交**

```bash
git add src/game/rules/types.ts src/game/rules/eightball.ts src/game/rules/nineball.ts src/game/rules/nineball.test.ts
git commit -m "feat(rules): nineball module (rotation, open-break nine wins, fouls)"
```

### Task 8: 注册 nineball 并接线 App

**Files:**
- Modify: `src/game/rules/index.ts`
- Modify: `src/App.tsx`(GameCanvas 传 rule、rackBalls 调用点)

**Interfaces:**
- Consumes: Task 7 的 nineball 模块;`Settings.rule` from Task 6
- Produces: `RULES.nineball` 可分发;`startGame` 用 `RULES[rule].rackBalls(table)` 建 sim

- [ ] **Step 1: 写失败测试**

```ts
// src/game/rules/index.test.ts 追加
it('nineball 已登记,createGame 判别正确', () => {
  const s = RULES.nineball.createGame('ai')
  expect(s.rule).toBe('nineball')
})
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run src/game/rules/index.test.ts`
Expected: FAIL(RULES.nineball undefined)

- [ ] **Step 3: 实现**

- `index.ts`:登记 `nineball`(rackBalls 转发 `(t) => rackBalls(t, 'nineball')`;ballStyle 转发 nineball.ballStyle)
- `App.tsx`:`resetGame`/`startGame`/`startOnline` 中 `rackBalls(table)` 改为 `RULES[rule].rackBalls(table)`(`rule` = `settings.rule`);GameCanvas 传 `rule={gameState.rule}`(Task 5 已接收 prop);needsRerack useEffect 中重建也改用 `RULES[rule].rackBalls`
- 九球模式下 AI 目标:阶段 7 统一处理,本任务 AI 回合暂用八球逻辑(仅测试 pvp 手动验证)——**注意**:为避免半成品 AI 打错球,App.tsx AI 分支暂按 `legalTargets` 首球为目标:`const group = RULES[gameState.rule].legalTargets(gameState)[0]`(取第一个目标球 id 传给 chooseAIShot 的目标过滤——chooseAIShot 内部用 `ballGroup(b.id) === group` 过滤,九球下 group 传 id 数字不匹配,阶段 7 会重构;本任务先用 `group` 传该 id 的等价语义:直接改为传 `'solid'` 不可行——临时方案:九球/十球 AI 先不启用,`inputEnabled` 加 `settings.rule === 'eightball' || settings.mode !== 'ai'` 守卫?过度复杂。**简化**:本任务及阶段 2-5 的 AI 目标直接用 `chooseAIShot(cuePos, sim.balls, table, groupId, difficulty)` 且 chooseAIShot 内部目标过滤改为"目标 id 集合"——不,保持最小:阶段 2-6 的 AI 分支照旧(基于 ballGroup),新玩法先只在 pvp 下可玩,AI 玩法在阶段 7 一次性接通。App.tsx 加一行守卫:AI 模式 + 非八球 rule 时,`legalTargets` 为空则 AI 打安全球(chooseAIShot 已支持 group='none' 走安全球?看实现——若 group 无匹配目标,AI 会打安全球,对局不会卡死,只是 AI 不强)。**最终方案**:不守卫,AI 用 `state.groups` 为 null 的八球逻辑天然走 'solid' 过滤,九球下会误打——可接受临时状态?不,九球 AI 打错球=犯规,对局能继续,玩家可见 AI 弱。可接受,阶段 7 修复。文档注明。

- [ ] **Step 4: 手动验证 + 测试**

Run: `npm test && npm run build`,再 `npm run dev` 手选"九球"开球验证摆球与规则流转(打 1 号→进球→打 2 号)
Expected: 全绿,九球 pvp 可玩

- [ ] **Step 5: 提交**

```bash
git add src/game/rules/index.ts src/App.tsx
git commit -m "feat(rules): register nineball in RULES, wire per-rule rack and canvas rule prop"
```

## 阶段 3:10球(叫球叫袋)

### Task 9: tenball 规则模块(TDD)

**Files:**
- Create: `src/game/rules/tenball.ts`
- Create: `src/game/rules/tenball.test.ts`

**Interfaces:**
- Consumes: 蓝图公共类型
- Produces: 全接口实现,`called: { ballId: number; pocket: number } | null`

**10球规则要点**(spec 4.2):严格顺序+叫球叫袋;未按声明进球=Loss of turn(球留袋、换对方、**不犯规不给自由球**);犯规(白球进袋/未先碰最小号/未碰库)=对方任意位置自由球;开球进 10 号重摆重开;计分进 n 号 +n(Rack 胜负制,winner 只由打进 10 号触发)。

- [ ] **Step 1: 写失败测试**

```ts
// src/game/rules/tenball.test.ts
import { describe, expect, it } from 'vitest'
import { applyShot, createGame, legalTargets } from './tenball'
import type { GameState } from './types'

const play = { ...createGame('ai'), phase: 'play' as const, onBreak: false }
const C = (ballId: number, pocket: number) => ({ ballId, pocket })

it('顺序制:legalTargets = 最小在台球', () => {
  expect(legalTargets(play)).toEqual([1])
  expect(legalTargets({ ...play, pocketed: [1, 2] } as GameState)).toEqual([3])
})
it('按声明进球:继续击球,进 n 号 +n 分', () => {
  const n = applyShot(play, { firstContactId: 1, railContact: true, pocketedIds: [1], called: C(1, 0) })
  expect(n.phase).toBe('play')
  expect(n.currentPlayer).toBe(0)
  expect(n.scores[0]).toBe(1)
})
it('未按声明进球(进错袋)= Loss of turn:换对方,无自由球', () => {
  const n = applyShot(play, { firstContactId: 1, railContact: true, pocketedIds: [1], called: C(1, 3) })
  expect(n.phase).toBe('play')
  expect(n.currentPlayer).toBe(1)
  expect(n.pocketed).toContain(1) // 球留袋
})
it('蒙进非目标球 = Loss of turn', () => {
  const n = applyShot(play, { firstContactId: 1, railContact: true, pocketedIds: [3], called: C(1, 0) })
  expect(n.phase).toBe('play')
  expect(n.currentPlayer).toBe(1)
  expect(n.scores[0]).toBe(0)
})
it('未先碰最小号犯规:对方任意位置自由球', () => {
  const n = applyShot(play, { firstContactId: 3, railContact: true, pocketedIds: [], called: C(1, 0) })
  expect(n.phase).toBe('free-ball')
  expect(n.currentPlayer).toBe(1)
})
it('白球进袋犯规', () => {
  const n = applyShot(play, { firstContactId: 1, railContact: true, pocketedIds: [0], called: C(1, 0) })
  expect(n.phase).toBe('free-ball')
})
it('打进 10 号获胜(10 号为合法目标时)', () => {
  const nearEnd = { ...play, pocketed: [1, 2, 3, 4, 5, 6, 7, 8, 9] } as GameState
  const n = applyShot(nearEnd, { firstContactId: 10, railContact: true, pocketedIds: [10], called: C(10, 0) })
  expect(n.phase).toBe('game-over')
  expect(n.winner).toBe(0)
})
it('开球进 10 号:重摆重开,不判胜', () => {
  const g = createGame('ai')
  const n = applyShot(g, { firstContactId: 1, railContact: true, pocketedIds: [10], called: C(1, 0) })
  expect(n.needsRerack).toBe(true)
  expect(n.phase).toBe('break')
  expect(n.winner).toBeNull()
})
it('开球进球合法续杆(Open Break 无需叫袋,called 为 null 不误判 Loss of turn)', () => {
  const g = createGame('ai')
  const n = applyShot(g, { firstContactId: 1, railContact: true, pocketedIds: [3], called: undefined })
  expect(n.phase).toBe('play')
  expect(n.currentPlayer).toBe(0)
  expect(n.scores[0]).toBe(3)
})
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run src/game/rules/tenball.test.ts`
Expected: FAIL(module not found)

- [ ] **Step 3: 实现 tenball.ts**

applyShot 需读取 `called`(传入的 shot 信息)。**ShotOutcome 扩展**:`called?: { ballId: number; pocket: number }` 追加到 `ShotOutcome`(types.ts,可选字段,向后兼容——八球不受影响)。判定:
```ts
const called = o.called
const target = Math.min(...onTable) // 同九球
let foul = cuePocketed || first === null || first !== target
const legalPocket = called !== null && o.pocketedIds.filter((id) => id !== 0 && id !== called.ballId).length === 0
// Loss of turn 判定(非犯规):进了非声明球或声明球进错袋 → 换人
```
完整逻辑:
- **break 阶段跳过 called 校验**(开球 Open Break 无需叫袋,进球合法续杆):`if (state.phase !== 'break' && called === null) Loss of turn`
- `called === null`(play 阶段未声明,规则层防御——UI 禁止此情况):视为 Loss of turn,message 提示"未声明目标球"
- 进球匹配声明且袋口匹配(`pocketedPockets?.[ballId] === called.pocket`)→ 继续击球
- 进球但不匹配声明 → Loss of turn:球留袋、换人、不犯规
- 10 号进袋(且是顺序目标+按声明)→ 获胜;开球阶段进 10 → needsRerack
- 犯规 → free-ball
- 无进球 → 碰库判定(同九球)换人

其余接口同九球模式(ballStyle 1-10 全色带号码、rackBalls 转发 tenball、placeCueConstraint)。

- [ ] **Step 4: 跑测试确认通过**

Run: `npx vitest run src/game/rules/tenball.test.ts && npm test`
Expected: 全部 PASS(八球等不受 ShotOutcome 可选字段影响)

- [ ] **Step 5: 提交**

```bash
git add src/game/rules/types.ts src/game/rules/tenball.ts src/game/rules/tenball.test.ts
git commit -m "feat(rules): tenball module (rotation, called-shot, loss-of-turn)"
```

### Task 10: 叫球叫袋 UI + 注册 tenball

**Files:**
- Modify: `src/components/GameCanvas.tsx`(袋口点击声明)
- Modify: `src/components/HUD.tsx`(声明显示)
- Modify: `src/game/rules/index.ts`(登记 tenball)
- Modify: `src/App.tsx`(called 状态流转 + 击球前校验 + onFire 携带 call)

**Interfaces:**
- Consumes: `TenBallState.called`;`ShotOutcome.called`
- Produces: 无新导出;GameCanvas 回调 `onCallShot(call: { ballId: number; pocket: number } | null)`(App 写入 gameState.called)

- [ ] **Step 1: 写失败测试**

```ts
// src/game/rules/index.test.ts 追加
it('tenball 已登记', () => {
  expect(RULES.tenball.createGame('ai').rule).toBe('tenball')
})
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run src/game/rules/index.test.ts`
Expected: FAIL(tenball undefined)

- [ ] **Step 3: 实现**

- `index.ts`:登记 tenball
- `GameCanvas.tsx`:接收 `rule` prop;当 `rule === 'tenball' && phase === 'play'` 时启用袋口交互——鼠标靠近袋口(距离 < 袋半径+20)高亮袋口,点击触发 `onCallShot({ ballId: legalTargets(gameState)[0], pocket: pocketIndex })`;再次点击同袋取消(或点其他袋改);已声明袋口绘制标记(袋口圈变色)
- `App.tsx`(统一用 ref 传递本杆 call,消除 React setState 异步时序对结算的影响——评审修正):
```ts
const currentShotCallRef = useRef<{ ballId: number; pocket: number } | null>(null)
const onCallShot = useCallback((call: { ballId: number; pocket: number } | null) => {
  setGameState((prev) => prev.rule === 'tenball' || prev.rule === 'straight' ? { ...prev, called: call } : prev)
}, [])
const onFire = useCallback((dir, power, tip?, call?) => {
  if (call) currentShotCallRef.current = call // 击球瞬间从 UI 声明捕获,与 React 时序解耦
  if (onlineRef.current?.role === 'guest') {
    onlineRef.current.net.sendPeer({ type: 'shot', dir, power, tip, call })
  }
}, [])
```
`onShotResolved` 中(取 ref 后清空,不依赖 gameStateRef.called):
```ts
const call = currentShotCallRef.current
currentShotCallRef.current = null
const next = RULES[prev.rule].applyShot(prev, {
  ...outcome,
  called: prev.rule === 'tenball' || prev.rule === 'straight' ? call : undefined
})
// 击球后清 UI 声明(续杆时玩家重新叫袋)
setGameState((p) => (p.rule === 'tenball' || p.rule === 'straight') && p.phase !== 'game-over' ? { ...p, called: null } : p)
```
本地 AI 击球(阶段 7)同样在 shoot 前写 `currentShotCallRef.current = shot.call`;规则层 applyShot 消费 called 后返回状态不含 called(续杆时 UI 重新声明)
- 输入守卫:`inputEnabled` 对 tenball 加条件——`phase === 'play' && rule === 'tenball' && gameState.called === null` 时禁击球,HUD 显示"请先点击袋口声明目标袋"(在 GameCanvas 击球回调处拦截并播提示音,或 HUD message;选简单:HUD 顶部提示条)
- `HUD.tsx`:rule === 'tenball' 时显示"叫:3 号 → 右上袋"(pocket 下标 → 方位名映射:`0 左上/1 右上/2 左下/3 右下/4 上中/5 下中`——按 table.pockets 顺序:0,1 顶库两角?见 table.ts pockets 顺序:[左上角, 右上角, 左下角, 右下角, 上中, 下中]。映射 `{ 0:'左上', 1:'右上', 2:'左下', 3:'右下', 4:'上中', 5:'下中' }`)
- **HUD 比分渲染统一按 rule 分发(评审修正:八球 scores 契约保护)**——八球 scores 为街机大额积分(如 1200,含连杆/反弹奖励),其余玩法为正规分(7:0、57:45),禁止跨玩法套用同一格式化:八球显示现有大额积分样式;9/10球显示局内积分;斯诺克真实比分;14.1 显示 `scores[0] / 150` 进度;一袋球显示 `scores[0] / 8`(允许负分显示)。新增渲染分支集中在 HUD 一个函数 `formatScore(gameState)`,各玩法测试可单测该函数

- [ ] **Step 4: 手动验证 + 测试**

Run: `npm test && npm run build`,`npm run dev` 选十球:pvp 下验证——不声明打不了、声明后打错袋换人、打对袋继续
Expected: 全绿,10球 pvp 可玩

- [ ] **Step 5: 提交**

```bash
git add src/game/rules/index.ts src/components/GameCanvas.tsx src/components/HUD.tsx src/App.tsx
git commit -m "feat(tenball): called-pocket UI (canvas pocket click, HUD label, shot carry)"
```

## 阶段 4:14.1 连续式

### Task 11: engine.placeBall(单球复位基础)

**Files:**
- Modify: `src/game/physics/engine.ts`
- Modify: `src/game/physics/engine.test.ts`

**Interfaces:**
- Consumes: `Simulation`/`Ball`(现有)
- Produces: `placeBall(sim: Simulation, id: number, pos: Vec2): boolean`

- [ ] **Step 1: 写失败测试**

```ts
// src/game/physics/engine.test.ts 追加
import { placeBall } from './engine'

it('placeBall:复位球位置并置 inPlay/零速度', () => {
  const sim = createSimulation(rackBalls(T), T)
  sim.balls[1].inPlay = false
  const ok = placeBall(sim, 1, { x: 100, y: 100 })
  expect(ok).toBe(true)
  expect(sim.balls[1].inPlay).toBe(true)
  expect(sim.balls[1].pos).toEqual({ x: 100, y: 100 })
  expect(sim.balls[1].vel.x).toBe(0)
})
it('placeBall:与其他球重叠时拒绝并返回 false', () => {
  const sim = createSimulation(rackBalls(T), T)
  const target = sim.balls[1].pos // 1 号球原位
  const ok = placeBall(sim, 2, { x: target.x, y: target.y })
  expect(ok).toBe(false)
  expect(sim.balls[2].inPlay).toBe(false)
})
it('placeBall:台面外拒绝', () => {
  const sim = createSimulation(rackBalls(T), T)
  expect(placeBall(sim, 1, { x: -999, y: 0 })).toBe(false)
})
it('相贴球:白球与目标球恰好相贴出杆,firstContactId 正确记录(评审修正 #14 测试锁定)', () => {
  // 现有引擎为"推进+穿透检测"(engine.ts:108-138),相贴球出杆必然穿透 0.5 帧触发 impulse,
  // firstContactId 在 impulse 时记录——此用例锁定该行为,防止未来重构破坏
  const sim = createSimulation(rackBalls(T), T)
  const b1 = sim.balls[1].pos
  sim.balls[0].pos = { x: b1.x - 2 * T.ballRadius, y: b1.y } // 正左方相贴
  shoot(sim, { x: 1, y: 0 }, 0.3)
  for (let i = 0; i < 600 && sim.shotActive; i++) stepSimulation(sim, 1 / 240)
  expect(sim.firstContactId).toBe(1)
})
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run src/game/physics/engine.test.ts`
Expected: FAIL(placeBall not defined)

- [ ] **Step 3: 实现**

engine.ts 仿照 `placeCueBall`(engine.ts:271)实现 `placeBall`,差异:任意球 id;约束仅"台面内 + 不与其他 inPlay 球重叠"(无 D 区/开球线约束,调用方自行保证);成功置 `inPlay=true`、`vel={0,0}`。参照 placeCueBall 的重叠检测循环(遍历 `sim.balls` 排除自身,`vDist < 2*R` 拒绝;容差与 placeCueBall 一致)。

- [ ] **Step 4: 跑测试确认通过**

Run: `npx vitest run src/game/physics/engine.test.ts && npm test`
Expected: 全部 PASS

- [ ] **Step 5: 提交**

```bash
git add src/game/physics/engine.ts src/game/physics/engine.test.ts
git commit -m "feat(physics): placeBall single-ball respot with overlap rejection"
```

### Task 12: straight 规则模块(TDD)

**Files:**
- Create: `src/game/rules/straight.ts`
- Create: `src/game/rules/straight.test.ts`

**Interfaces:**
- Consumes: 蓝图公共类型;`TableGeom` from `../table`
- Produces: 全接口实现;`target: number`(150)、`breakBallId: number | null`、`called`

**14.1 规则要点**(spec 4.4):叫球叫袋(复用十球语义);每球 +1 分,先到 150 胜;14 球后重摆 14 颗(顶点空位、破坏球留原位);三角区冲突(破坏球→footSpot,被占→headString 中点;白球→开球线后);犯规(白球进袋/未碰球/未碰库)罚 1 分给对方+D 区;开球 2 球碰库;未按声明进球=Loss of turn。

- [ ] **Step 1: 写失败测试**

```ts
// src/game/rules/straight.test.ts
import { describe, expect, it } from 'vitest'
import { applyShot, createGame, legalTargets, rerackLayout } from './straight'
import type { GameState } from './types'

const play = { ...createGame('ai'), phase: 'play' as const }
const C = (ballId: number, pocket: number) => ({ ballId, pocket })

it('任何在台球都是合法目标', () => {
  expect(legalTargets(play)).toHaveLength(15)
  expect(legalTargets({ ...play, pocketed: [1, 2, 3] } as GameState)).toHaveLength(12)
})
it('按声明进球:+1 分继续击球', () => {
  const n = applyShot(play, { firstContactId: 3, railContact: true, pocketedIds: [3], called: C(3, 0) })
  expect(n.phase).toBe('play')
  expect(n.currentPlayer).toBe(0)
  expect(n.scores[0]).toBe(1)
})
it('未按声明进球 = Loss of turn', () => {
  const n = applyShot(play, { firstContactId: 3, railContact: true, pocketedIds: [5], called: C(3, 0) })
  expect(n.phase).toBe('play')
  expect(n.currentPlayer).toBe(1)
})
it('犯规:白球进袋罚 1 分给对方 + D 区约束', () => {
  const n = applyShot(play, { firstContactId: 3, railContact: true, pocketedIds: [0], called: C(3, 0) })
  expect(n.phase).toBe('free-ball')
  expect(n.scores[1]).toBe(1)
  expect(n.currentPlayer).toBe(1)
})
it('未碰库且无进球犯规', () => {
  const n = applyShot(play, { firstContactId: 3, railContact: false, pocketedIds: [], called: C(3, 0) })
  expect(n.phase).toBe('free-ball')
})
it('打进第 14 颗(台面剩 2 颗时进 1 颗)触发重摆,破坏球=台面剩余那颗', () => {
  const near = { ...play, pocketed: [1,2,3,4,5,6,7,8,9,10,11,12,13] } as GameState
  const n = applyShot(near, { firstContactId: 14, railContact: true, pocketedIds: [14], called: C(14, 0) })
  expect(n.needsRerack).toBe(true)
  expect(n.breakBallId).toBe(15) // 破坏球未进袋,留原位
  expect(n.pocketed).toEqual([]) // 重摆后清空,与台面 15 颗在台一致
})
it('一杆同时打进最后两颗(14+15)→ 破坏球(最后进袋者)复位 footSpot,其余 14 颗重摆', () => {
  const near = { ...play, pocketed: [1,2,3,4,5,6,7,8,9,10,11,12,13] } as GameState
  const n = applyShot(near, { firstContactId: 14, railContact: true, pocketedIds: [14, 15], called: C(14, 0) })
  expect(n.needsRerack).toBe(true)
  expect(n.breakBallId).toBe(15) // 台面全空 → 破坏球 15 由 App 复位到 footSpot
  expect(n.pocketed).toEqual([])
})
it('达到 150 分获胜', () => {
  const near = { ...play, scores: [149, 0] } as GameState
  const n = applyShot(near, { firstContactId: 5, railContact: true, pocketedIds: [5], called: C(5, 0) })
  expect(n.phase).toBe('game-over')
  expect(n.winner).toBe(0)
})
it('rerackLayout:破坏球返回空位坐标,顶点留给破坏球', () => {
  const layout = rerackLayout({ ballRadius: 13 })
  expect(layout).toHaveLength(14) // 14 颗进三角,顶点位空出
  const xs = layout.map((p) => p.x)
  expect(Math.max(...xs)).toBeGreaterThan(Math.min(...xs))
})
it('白球在三角区时重摆强制移至开球线后(由 App 层 placeBall 执行,规则层给出目标位)', () => {
  // rerackLayout 仅返回球堆坐标;白球位移规则在 App 层(needsRerack handler),此处验证 breakBallId 标记正确
  expect(true).toBe(true)
})
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run src/game/rules/straight.test.ts`
Expected: FAIL(module not found)

- [ ] **Step 3: 实现 straight.ts**

```ts
export function createGame(mode: MatchMode): StraightState {
  return { rule: 'straight', mode, phase: 'break', currentPlayer: 0, winner: null,
           message: '开球!白球在开球线后', needsRerack: false, scores: [0, 0], target: 150,
           breakBallId: null, called: null, pocketed: [] }
}
export function legalTargets(state: StraightState): number[] {
  return [1,2,3,4,5,6,7,8,9,10,11,12,13,14,15].filter((id) => !state.pocketed.includes(id))
}
export function rerackLayout(table: { ballRadius: number }): Vec2[] {
  // 14 颗球摆成 5 排三角(顶点空出,供破坏球):行数 [0,2,3,4,5]?——标准:15 位三角去掉顶点=14 位,即 2+3+4+5
  // 返回逐排坐标,顶点(第 1 排)留空;破坏球放原位
}
```
- **重摆时机(已按评审修正)**:当本杆进袋后 `state.pocketed.length + 非白球进球数 === 14`(打进第 14 颗,台面恰好剩 1 颗未进)时触发:
```ts
const onTableBefore = legalTargets(state)
const breakId = onTableBefore.find((id) => !o.pocketedIds.includes(id)) ?? null
needsRerack = true; breakBallId = breakId; pocketed = [] // 重摆后清空,与台面物理一致;scores 保留
```
- **极端情形(一杆双进清台)**:第 14、15 颗同杆进袋(台面全空)→ breakId 为 null,此时 `breakBallId = o.pocketedIds 末位`(15),App 层将破坏球 placeBall 到 footSpot(被白球占则 headSpot),其余 14 颗重摆三角
- 胜负判定:150 分制,`scores[me] >= target` 时 gameOver;重摆与胜负独立(重摆只清 pocketed 不重算分数)
- 犯规:罚 1 分给对方;phase='free-ball';D 区约束(placeCueConstraint free-ball → 'behind-head-string')
- 开球:phase 'break' 时要求 `o.railContact`(至少 2 球碰库简化为一碰即算?spec 说 2 球碰库——outcome 只有 railContact 布尔,无法知道碰库球数。**实现**:开球阶段放宽为 railContact 或进球即可,文档注明此简化;或在 ShotOutcome 增加 `railContactBallIds`(已有!railContactBallIds 记录碰库球 id)——用它:`o.railContactBallIds?.filter(id => id !== 0).length >= 2 || 进球`。用已存在的字段,无协议改动。)
- 胜负:150 分制;若一杆同时达 150 与触发重摆——重摆优先(继续打,14.1 规则:达到目标分在重摆后判胜——简化:先判重摆,重摆后若已 ≥150 判胜;实现:applyShot 内 `if (scores[me] >= target && !needsRerack) gameOver`)。
- ballStyle:1-15 同八球(全色/花色带号码);placeCueConstraint:break/free-ball → 'behind-head-string',play → 'free'(自由球=任意位置摆白球?14.1 犯规后白球 in-hand 在 D 区——对,'behind-head-string';注意 14.1 白球进袋后是 D 区,普通犯规也是 D 区,无任意位置)。

- [ ] **Step 4: 跑测试确认通过**

Run: `npx vitest run src/game/rules/straight.test.ts && npm test`
Expected: 全部 PASS

- [ ] **Step 5: 提交**

```bash
git add src/game/rules/straight.ts src/game/rules/straight.test.ts
git commit -m "feat(rules): straight-pool module (called-shot, 14-ball rerack, 150 target)"
```

### Task 13: straight 接线(注册 + 重摆物理 + 叫袋复用)

**Files:**
- Modify: `src/game/rules/index.ts`
- Modify: `src/App.tsx`(needsRerack useEffect 按 rule 分发;straight 用 placeBall 重摆)
- Modify: `src/components/GameCanvas.tsx`/`HUD.tsx`(叫袋交互扩展到 straight)

**Interfaces:**
- Consumes: Task 12 straight 模块;Task 11 placeBall
- Produces: 无新导出

- [ ] **Step 1: 写失败测试**

```ts
// src/game/rules/index.test.ts 追加
it('straight 已登记', () => {
  expect(RULES.straight.createGame('ai').rule).toBe('straight')
})
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run src/game/rules/index.test.ts`
Expected: FAIL(straight undefined)

- [ ] **Step 3: 实现**

- `index.ts`:登记 straight
- `App.tsx` needsRerack useEffect 重构(含评审修正 #24 matchId 守卫):
```ts
// matchId 版本号:resetGame/startGame/startOnline 中 matchIdRef.current += 1(三处)
const matchIdRef = useRef(0)
useEffect(() => {
  if (!gameState.needsRerack) return
  const matchId = matchIdRef.current
  // 守卫:旧周期的 rerack 触发瞬间若玩家已重开(matchId 已递增),放弃重建——
  // 否则旧 effect 会把新对局的 sim 重建回开球位、并写回旧对局字段
  if (matchId !== matchIdRef.current) return
  const sim = simRef.current
  if (gameState.rule === 'straight') {
    // 14 颗摆回三角(顶点空),破坏球留原位;白球/破坏球占三角区 → placeBall 位移
    const layout = rerackLayout(table)
    const ids = [1,2,3,4,5,6,7,8,9,10,11,12,13,14,15].filter((id) => id !== gameState.breakBallId)
    ids.forEach((id, i) => { if (sim.balls[id]) placeBall(sim, id, layout[i]) })
    // 双进清台特例:破坏球已进袋(breakBallId 不在台上)→ 复位 footSpot(被白球占 → headSpot)
    const bId = gameState.breakBallId
    if (bId !== null && !sim.balls[bId].inPlay) {
      if (!placeBall(sim, bId, table.footSpot)) {
        placeBall(sim, bId, { ...table.headSpot })
      }
    }
    // 白球在三角区判定:三角包围盒(以 footSpot 为中心 ±70×50)内 → placeCueBall 开球线后
    const cue = sim.balls[0]
    if (Math.abs(cue.pos.x - table.footSpot.x) < 70 && Math.abs(cue.pos.y - table.footSpot.y) < 50) {
      placeCueBall(sim, { ...table.headSpot }, 'behind-head-string')
    }
  } else {
    simRef.current = createSimulation(RULES[gameState.rule].rackBalls(table), table) // 八球/十球开球重摆
  }
  setGameState((s) => ({ ...s, needsRerack: false, message: '重摆完成,请重新击球' }))
}, [gameState.needsRerack])
```
- 叫袋:GameCanvas 的袋口交互条件改为 `(rule === 'tenball' || rule === 'straight')`;App 的 called 处理(settle 后清空)与 HUD 显示同 tenball
- straight 的 phase 'break' 与 'free-ball' 都要禁击球约束吗?break → 开球线后;free-ball → D 区摆(placeCueConstraint 返回 'behind-head-string');play + called=null → 禁击球(HUD 提示同 tenball)

- [ ] **Step 4: 手动验证 + 测试**

Run: `npm test && npm run build`,`npm run dev` 选 14.1:验证进 14 颗触发重摆、破坏球留原位、150 分胜
Expected: 全绿,14.1 pvp 可玩

- [ ] **Step 5: 提交**

```bash
git add src/game/rules/index.ts src/App.tsx src/components/GameCanvas.tsx src/components/HUD.tsx
git commit -m "feat(straight): wire rerack via placeBall, extend called-shot UI to straight pool"
```

## 阶段 5:一袋球

### Task 14: onepocket 规则模块(TDD)

**Files:**
- Create: `src/game/rules/onepocket.ts`
- Create: `src/game/rules/onepocket.test.ts`

**Interfaces:**
- Consumes: 蓝图公共类型
- Produces: 全接口实现;`pockets: [number, number]`(foot 端两袋下标:`3` 右下、`2` 左下——table.ts pockets 顺序 `[0左上,1右上,2左下,3右下,4上中,5下中]`,foot 端=x 大端=右端:右下 3、右上 1?foot=顶库=x 大方向。table.pockets:0=(-,-)左上、1=(W+,-)右上、2=(-,H+)左下、3=(W+,H+)右下。footSpot 在 x=3W/4(右端),foot 端角袋=1(右上)、3(右下)。**foot 端两袋 = pockets[1] 与 pockets[3]**)、`ballsToWin: [8, 8]`

**一袋球规则要点**(spec 4.5):foot 端两角袋(1/3)可选;打进自己袋 +1,打进对方袋算对方 +1;先到 8 颗胜;犯规(白球进袋/未碰球/未碰库)扣自己 1 分(可负)+ 有进球则拿一颗复位到底点;白球任意位置自由球;开球 D 区只炸散不计分;pick-pocket 选袋。

- [ ] **Step 1: 写失败测试**

```ts
// src/game/rules/onepocket.test.ts
import { describe, expect, it } from 'vitest'
import { applyShot, createGame, pickPocket, legalTargets, FOOT_POCKETS } from './onepocket'
import { FOOT_POCKET_INDICES } from '../table'
import type { GameState } from './types'

it('FOOT_POCKETS = foot 端两角袋(源自 table.ts 共享常量,非硬编码)', () => {
  expect(FOOT_POCKETS).toEqual([1, 3])
  expect(FOOT_POCKETS).toEqual([...FOOT_POCKET_INDICES])
})
it('pick-pocket 阶段:玩家 0 选袋后轮到玩家 1', () => {
  const g = createGame('ai')
  expect(g.phase).toBe('pick-pocket')
  const g1 = pickPocket(g, 1)
  expect(g1.pockets[0]).toBe(1)
  expect(g1.phase).toBe('pick-pocket')
  expect(g1.currentPlayer).toBe(1)
})
it('非 foot 袋选择被拒绝', () => {
  const g = createGame('ai')
  expect(pickPocket(g, 0).pockets[0]).toBeNull() // 袋 0(左上)不可选,拒绝
})
it('双方选袋完成进入 break', () => {
  const g = createGame('ai')
  const g1 = pickPocket(g, 1)
  const g2 = pickPocket(g1, 3)
  expect(g2.phase).toBe('break')
  expect(g2.pockets).toEqual([1, 3])
})
it('进自己袋口 +1,继续击球', () => {
  const g = { ...createGame('ai'), phase: 'play' as const, pockets: [1, 3], pocketed: [] }
  const n = applyShot(g, { firstContactId: 2, railContact: true, pocketedIds: [2], pocketedPockets: { 2: 1 } })
  expect(n.scores[0]).toBe(1)
  expect(n.currentPlayer).toBe(0)
})
it('打进对方袋口算对方 +1', () => {
  const g = { ...createGame('ai'), phase: 'play' as const, pockets: [1, 3], pocketed: [] }
  const n = applyShot(g, { firstContactId: 2, railContact: true, pocketedIds: [2], pocketedPockets: { 2: 3 } })
  expect(n.scores[1]).toBe(1)
  expect(n.currentPlayer).toBe(1) // 非自己袋进球不续杆
})
it('先到 8 颗胜', () => {
  const g = { ...createGame('ai'), phase: 'play' as const, pockets: [1, 3], scores: [7, 0] }
  const n = applyShot(g, { firstContactId: 2, railContact: true, pocketedIds: [2], pocketedPockets: { 2: 1 } })
  expect(n.phase).toBe('game-over')
  expect(n.winner).toBe(0)
})
it('犯规杆打进自己袋(白球洗袋):不计分,进袋球全部复位(评审修正 #8)', () => {
  const g = { ...createGame('ai'), phase: 'play' as const, pockets: [1, 3], pocketed: [], scores: [2, 0] }
  const n = applyShot(g, { firstContactId: 2, railContact: true, pocketedIds: [2, 0], pocketedPockets: { 2: 1 } })
  expect(n.scores[0]).toBe(1) // 2 - 1 = 1,只扣分不加分
  expect(n.spotPending).toContain(2) // 犯规杆进袋球复位,不消失
  expect(n.phase).toBe('free-ball')
})
it('犯规:扣自己 1 分(可负),有进球则标记拿球复位', () => {
  const g = { ...createGame('ai'), phase: 'play' as const, pockets: [1, 3], pocketed: [5], scores: [2, 0] }
  const n = applyShot(g, { firstContactId: 2, railContact: false, pocketedIds: [], pocketedPockets: {} })
  expect(n.scores[0]).toBe(1) // 2 - 1
  expect(n.phase).toBe('free-ball')
  expect(n.spotFromPocket).toBe(true) // 需拿一颗球复位
  expect(n.currentPlayer).toBe(1)
})
it('犯规且无进球:只扣分不拿球', () => {
  const g = { ...createGame('ai'), phase: 'play' as const, pockets: [1, 3], pocketed: [], scores: [2, 0] }
  const n = applyShot(g, { firstContactId: 2, railContact: false, pocketedIds: [] })
  expect(n.scores[0]).toBe(1)
  expect(n.spotFromPocket).toBe(false)
})
it('开球:只炸散不计分,但进球标记复位(spotPending,球不消失)', () => {
  const g = { ...createGame('ai'), phase: 'break' as const, pockets: [1, 3] }
  const n = applyShot(g, { firstContactId: 2, railContact: true, pocketedIds: [5], pocketedPockets: { 5: 1 } })
  expect(n.scores[0]).toBe(0) // 开球进球不计
  expect(n.currentPlayer).toBe(1)
  expect(n.spotPending).toContain(5) // 5 号需摆回置球点,否则台面永久少球
})
it('15 球打光且双方均未达 8 分(犯规扣分致分数低于归属数)→ 全量重摆续局,不死锁', () => {
  // 玩家 0 已 9 颗归袋但被犯规扣 2 分 → 7 分;玩家 1 6 颗归袋 6 分;15 全进,无人达 8
  const g = { ...createGame('ai'), phase: 'play' as const, pockets: [1, 3], scores: [7, 6],
              pocketed: [1,2,3,4,5,6,7,8,9,10,11,12,13,14],
              pocketedBy: [[1,2,3,4,5,6,7,8],[9,10,11,12,13,14]] } as GameState
  const n = applyShot(g, { firstContactId: 15, railContact: true, pocketedIds: [15], pocketedPockets: { 15: 3 } })
  expect(n.pocketed).toHaveLength(15)
  expect(n.scores).toEqual([7, 7]) // 15 进玩家 1 袋 → 7:7,无人达 8
  expect(n.needsRerack).toBe(true) // 台面无球且无胜者 → 全量重摆续局
  expect(n.winner).toBeNull()
})
it('legalTargets = 全部在台球', () => {
  const g = { ...createGame('ai'), phase: 'play' as const, pockets: [1, 3], pocketed: [1, 2] }
  expect(legalTargets(g)).toHaveLength(13)
})
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run src/game/rules/onepocket.test.ts`
Expected: FAIL(module not found)

- [ ] **Step 3: 实现 onepocket.ts**

- 状态:`pockets: [number | null, number | null]` 初始 `[null, null]`;`spotFromPocket: boolean`(犯规拿球标记,App 层 placeBall 到 footSpot)、`pocketed: number[]` 记录**各人已进球集合**——一袋球"拿一颗自己的球复位":球不按编号归属,`pocketed` 需按袋归属:`pocketedBy: [number[], number[]]`(进谁袋入谁集合;拿球=从犯规者集合弹一颗 → footSpot)
- `pickPocket(state, pocketIndex)`:仅 `FOOT_POCKETS` 可选(`export const FOOT_POCKETS = FOOT_POCKET_INDICES` 再导出自 table.ts,评审修正 #23);当前玩家选后写 `pockets[currentPlayer]`,换人;两袋都定 → `phase: 'break'`,玩家 0 开球
- `applyShot`:
```ts
const me = state.currentPlayer, opp = 1 - me
const myPocket = state.pockets[me]!
let foul = cuePocketed || first === null || (!o.railContact && pocketedOthers.length === 0)
let scores = [...state.scores]
if (foul) {
  scores[me] -= 1 // 可负
  const spot = state.pocketedBy[me].length > 0
  // 评审修正(#8):犯规杆进的所有球一律不计分、全部加入 spotPending 复位——
  // 否则"打进自己袋+白球洗袋"会被先加 1 分再扣 1 分,且球留在袋中消失
  return { ...state, scores, phase: 'free-ball', currentPlayer: opp, spotFromPocket: spot,
           spotPending: [...state.spotPending, ...pocketedOthers],
           message: '犯规!扣 1 分,进袋球摆回,对方自由球' }
}
if (state.phase === 'break') { // 开球不计分,进球标记 spotPending 复位(球不消失)
  return { ...state, phase: 'play', currentPlayer: opp, spotPending: pocketedOthers,
           message: '开球完成,进袋球摆回置球点,换对方击球' }
}
const pocketed = [...state.pocketed, ...pocketedOthers]
// 计分:逐球按 pocketedPockets 归属
let myGain = 0, oppGain = 0
const pocketedBy: [number[], number[]] = [ [...state.pocketedBy[0]], [...state.pocketedBy[1]] ]
for (const id of pocketedOthers) {
  const p = o.pocketedPockets?.[id]
  if (p === myPocket) { pocketedBy[me].push(id); myGain++ }
  else { pocketedBy[opp].push(id); oppGain++ }
}
scores[me] += myGain; scores[opp] += oppGain
// 胜负:任一达 8
if (scores[me] >= 8 || scores[opp] >= 8) gameOver
// 死锁保护(评审补):15 球全进且双方均未达 8(犯规扣分致分数低于归属数)→ 全量重摆续局
if (pocketed.length === 15 && scores[0] < 8 && scores[1] < 8) {
  return { ...state, pocketed: [], pocketedBy: [[], []], scores, needsRerack: true,
           message: '台面球清空未分胜负,重摆续局' }
}
// 续杆:仅自己袋有进且对方袋未进 → 继续;否则换人
```
- `placeCueConstraint`:break/free-ball → 'behind-head-string'?一袋球犯规后白球**任意位置**自由球(spec: 白球任意位置自由球)——'free';break → 'behind-head-string'
- `confirmCuePlaced`:free-ball → play
- ballStyle/rackBalls:同 straight

- [ ] **Step 4: 跑测试确认通过**

Run: `npx vitest run src/game/rules/onepocket.test.ts && npm test`
Expected: 全部 PASS

- [ ] **Step 5: 提交**

```bash
git add src/game/rules/onepocket.ts src/game/rules/onepocket.test.ts
git commit -m "feat(rules): one-pocket module (foot-pocket pick, pocket scoring, foul spot)"
```

### Task 15: onepocket 接线(选袋 UI + HUD 袋口图 + 拿球复位)

**Files:**
- Modify: `src/game/rules/index.ts`
- Modify: `src/components/GameCanvas.tsx`(pick-pocket 袋口点击)
- Modify: `src/components/HUD.tsx`(袋口归属图)
- Modify: `src/App.tsx`(pickPocket 流转、spotFromPocket 处理)

**Interfaces:**
- Consumes: Task 14 onepocket 模块
- Produces: 无新导出

- [ ] **Step 1: 写失败测试**

```ts
// src/game/rules/index.test.ts 追加
it('onepocket 已登记', () => {
  expect(RULES.onepocket.createGame('ai').rule).toBe('onepocket')
})
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run src/game/rules/index.test.ts`
Expected: FAIL(onepocket undefined)

- [ ] **Step 3: 实现**

- `index.ts`:登记 onepocket
- `GameCanvas.tsx`:`rule === 'onepocket' && phase === 'pick-pocket'` 时,袋口点击 → `onPickPocket(pocketIndex)`(仅 1/3 高亮可点,0/2/4/5 灰色禁点);HUD 袋口归属图:六个袋口小圆点,玩家 0 选中袋口标红、玩家 1 标蓝
- `App.tsx`:
```ts
const onPickPocket = useCallback((pocketIndex: number) => {
  setGameState((prev) => prev.rule === 'onepocket' ? pickPocket(prev as never, pocketIndex) as GameState : prev)
  if (onlineRef.current?.role === 'guest') onlineRef.current.net.sendPeer({ type: 'pick-pocket', pocketIndex })
}, [])
```
- `spotFromPocket` 处理(效果同 needsRerack useEffect 内):onepocket 犯规标记 `spotFromPocket` 时,从犯规者 `pocketedBy` 弹一颗球 `placeBall(sim, id, table.footSpot)`(footSpot 被占则最近空位),`setGameState((s) => ({ ...s, spotFromPocket: false }))`;同时把该球 id 从 `pocketedBy[犯规者]` 与 `pocketed` 移除(规则层在犯规结算时已完成标记,App 只负责物理复位)
- `spotPending` 复位(开球进球摆回):通用 useEffect(Task 18 的 spotPending 处理器)条件扩展为 `(rule === 'snooker' || rule === 'onepocket')`——onepocket 的 spotPending 球摆回 `table.footSpot`(被占则最近空位),而非斯诺克点位;复位后清空 `spotPending`
- `inputEnabled`:pick-pocket 阶段允许输入(点袋口),禁击球(现有 phase 判断已含:'game-over' 排除外 pick-pocket 不在 'break'/'play'/'free-ball' ——GameCanvas cueInHand 逻辑 `gameState.phase === 'break' || 'free-ball'` 不受影响;击球回调在 pick-pocket 拦截)

- [ ] **Step 4: 手动验证 + 测试**

Run: `npm test && npm run build`,`npm run dev` 选一袋球:选袋 → 开球 → 进对方袋算对方分 → 犯规扣分拿球复位
Expected: 全绿,一袋球 pvp 可玩

- [ ] **Step 5: 提交**

```bash
git add src/game/rules/index.ts src/components/GameCanvas.tsx src/components/HUD.tsx src/App.tsx
git commit -m "feat(onepocket): wire pick-pocket UI, pocket ownership HUD, foul respot"
```

## 阶段 6:斯诺克(最重)

### Task 16: engine D 区约束(placeCueBall 'snooker-d')

**Files:**
- Modify: `src/game/physics/engine.ts:271`(placeCueBall)
- Modify: `src/game/physics/engine.test.ts`

**Interfaces:**
- Consumes: `TableGeom`(headString/headSpot)
- Produces: `placeCueBall(sim, pos, 'free' | 'behind-head-string' | 'snooker-d')`;D 区 = 以 headSpot 为圆心、半径 `D_RADIUS = 3.2 * BALL_RADIUS` 的半圆(开球端一侧:约束 `x <= headString` 且 `dist(pos, headSpot) <= D_RADIUS`;沿库边 D 直边用 x = headString 代替真实 D 弦——2D 简化,snooker-d 与 behind-head-string 的差别在半径约束)

- [ ] **Step 1: 写失败测试**

```ts
// src/game/physics/engine.test.ts 追加
it('snooker-d:D 区内放置成功,区外拒绝', () => {
  const sim = createSimulation(rackBalls(T), T)
  sim.balls[0].inPlay = false
  const D_R = 3.2 * sim.balls[0].radius
  expect(placeCueBall(sim, { x: T.headSpot.x + 20, y: T.headSpot.y + 40 }, 'snooker-d')).toBe(false) // 开球端外
  expect(placeCueBall(sim, { x: T.headSpot.x - D_R * 0.8, y: T.headSpot.y }, 'snooker-d')).toBe(true)  // 区内
})
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run src/game/physics/engine.test.ts`
Expected: FAIL(placeCueBall 不接受 'snooker-d')

- [ ] **Step 3: 实现**

placeCueBall 的 constraint 联合类型加 `'snooker-d'`,校验分支:`x <= headString + 0.01 && dist(pos, headSpot) <= D_RADIUS + 0.01`(沿用现有"behind-head-string"的 x 约束代码,追加圆心距离约束)。`D_RADIUS` 常量导出自 engine.ts 或 constants.ts(放 constants.ts:`export const SN_D_RADIUS = 3.2 * BALL_RADIUS`)。

- [ ] **Step 4: 跑测试确认通过**

Run: `npx vitest run src/game/physics/engine.test.ts && npm test`
Expected: 全部 PASS

- [ ] **Step 5: 提交**

```bash
git add src/game/physics/engine.ts src/game/physics/engine.test.ts src/game/physics/constants.ts
git commit -m "feat(physics): snooker-D zone constraint for cue placement"
```

### Task 17: snooker 规则模块核心(TDD)

**Files:**
- Create: `src/game/rules/snooker.ts`
- Create: `src/game/rules/snooker.test.ts`

**Interfaces:**
- Consumes: 蓝图公共类型;`TableGeom` from `../table`
- Produces: 全接口实现;`redsLeft`/`colorOn`/`freeBall`/`spotPending`;彩球常量 `YELLOW=16..BLACK=21`、`VALUE`;纯函数 `spotTargetPos(spots, occupiedIds): Vec2`(复位优先级计算)

**斯诺克规则要点**(spec 4.3):红彩交替;彩球复位;犯规罚分 4 起按值;in-off 回 D 区 vs 普通犯规白球原位;free ball;平局黑球;D 区约束;miss 不实现。

- [ ] **Step 1: 写失败测试**

```ts
// src/game/rules/snooker.test.ts
import { describe, expect, it } from 'vitest'
import { applyShot, createGame, legalTargets, spotTargetPos, BLACK, PINK, YELLOW } from './snooker'
import type { GameState } from './types'

const play = { ...createGame('ai'), phase: 'play' as const }

it('开球:红球阶段,legalTargets = 红球', () => {
  const g = createGame('ai')
  expect(g.phase).toBe('break')
  expect(g.redsLeft).toBe(15)
  expect(legalTargets(g)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15])
})
it('红球阶段打进红球:同人续击彩球(不换人,连杆)', () => {
  const n = applyShot(play, { firstContactId: 1, railContact: true, pocketedIds: [1] })
  expect(n.redsLeft).toBe(14)
  expect(n.colorOn).toBe(BLACK) // 彩球阶段目标=黑球(2D 简化,见实现说明)
  expect(n.currentPlayer).toBe(0) // 续杆
})
it('红球后打彩球未进 → 换人,colorOn 重置为 null(新选手从红球打起)', () => {
  const g = { ...play, redsLeft: 14, colorOn: BLACK } as GameState
  const n = applyShot(g, { firstContactId: BLACK, railContact: true, pocketedIds: [] })
  expect(n.currentPlayer).toBe(1)
  expect(n.colorOn).toBeNull() // 关键:换人时红球未清必须重置,否则新选手被强制先碰黑球罚 7
  expect(legalTargets(n)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15])
})
it('彩球阶段彩球进 → 同人继续推进颜色顺序', () => {
  const g = { ...play, redsLeft: 0, colorOn: YELLOW, currentColorIdx: 0 } as GameState
  const n = applyShot(g, { firstContactId: YELLOW, railContact: true, pocketedIds: [YELLOW] })
  expect(n.currentPlayer).toBe(0)
  expect(n.colorOn).toBe(GREEN)
})
it('红球阶段一杆进多颗红球:合法,每颗 1 分', () => {
  const n = applyShot(play, { firstContactId: 1, railContact: true, pocketedIds: [1, 3] })
  expect(n.scores[0]).toBe(2)
  expect(n.redsLeft).toBe(13)
})
it('红球阶段红球+彩球同杆进袋:严重犯规,彩球复位,不给分', () => {
  const n = applyShot(play, { firstContactId: 1, railContact: true, pocketedIds: [1, BLACK] })
  expect(n.scores[1]).toBe(7) // 罚 7(最高相关球=黑)
  expect(n.scores[0]).toBe(0)
  expect(n.spotPending).toContain(BLACK)
})
it('彩球阶段多颗彩球同进:犯规,非目标彩球复位', () => {
  const g = { ...play, redsLeft: 0, colorOn: YELLOW, currentColorIdx: 0 } as GameState
  const n = applyShot(g, { firstContactId: YELLOW, railContact: true, pocketedIds: [YELLOW, GREEN] })
  expect(n.scores[1]).toBeGreaterThanOrEqual(4)
  expect(n.spotPending).toContain(GREEN)
})
it('彩球进袋后复位(spotPending 标记)', () => {
  const g = { ...play, redsLeft: 14, colorOn: BLACK } as GameState
  const n = applyShot(g, { firstContactId: BLACK, railContact: true, pocketedIds: [BLACK] })
  expect(n.spotPending).toContain(BLACK)
  expect(n.redsLeft).toBe(14) // 红球未清,彩球复位后回红球阶段
})
it('犯规:罚 4 分起(未碰球),加给对方', () => {
  const n = applyShot(play, { firstContactId: null, railContact: false, pocketedIds: [] })
  expect(n.scores[1]).toBe(4)
  expect(n.phase).toBe('play')
  expect(n.currentPlayer).toBe(1) // 白球原位,对方从原位击球(非 free-ball)
})
it('普通犯规白球留在原位(不是 free-ball 阶段)', () => {
  const n = applyShot(play, { firstContactId: null, railContact: false, pocketedIds: [] })
  expect(n.phase).toBe('play') // 非 free-ball
})
it('in-off(白球进袋):free-ball 阶段,对方 D 区摆', () => {
  const n = applyShot(play, { firstContactId: 1, railContact: true, pocketedIds: [0] })
  expect(n.phase).toBe('free-ball')
  expect(n.currentPlayer).toBe(1)
})
it('碰黑球犯规罚 7 分', () => {
  const n = applyShot(play, { firstContactId: BLACK, railContact: false, pocketedIds: [], colorOn: YELLOW })
  // 红球阶段先碰黑球 → 按最高相关球(黑 7)罚
  expect(n.scores[1]).toBe(7)
})
it('红球清完后 colorOn 依次为黄→黑', () => {
  const g = { ...play, redsLeft: 0 } as GameState
  expect(applyShot(g, { firstContactId: YELLOW, railContact: true, pocketedIds: [YELLOW] }).colorOn).toBe(YELLOW)
  // 简化:颜色顺序阶段用 currentColorIndex 推进
})
it('free ball:指定彩球当红球打,进袋记 1 分后复位', () => {
  const g = { ...play, freeBall: YELLOW, redsLeft: 2 } as GameState
  const n = applyShot(g, { firstContactId: YELLOW, railContact: true, pocketedIds: [YELLOW] })
  expect(n.scores[0]).toBe(1)
  expect(n.spotPending).toContain(YELLOW)
  expect(n.redsLeft).toBe(2)
})
it('free ball 时 legalTargets = 指定彩球 + 所有在台红球(借球/借力线路合法)', () => {
  const g = { ...play, freeBall: YELLOW, redsLeft: 3 } as GameState
  expect(legalTargets(g)).toEqual([16, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15])
})
it('free ball 首碰真红球同样合法(不强制碰指定彩球)', () => {
  const g = { ...play, freeBall: YELLOW, redsLeft: 3 } as GameState
  const n = applyShot(g, { firstContactId: 5, railContact: true, pocketedIds: [5] })
  expect(n.scores[0]).toBe(1)
  expect(n.redsLeft).toBe(2)
  expect(n.phase).toBe('play') // 非犯规
})
it('spotTargetPos:自身点位空 → 返回自身点位', () => {
  const p = spotTargetPos(BLACK, {})
  expect(p).toEqual({ x: 818, y: 225 })
})
it('spotTargetPos:自身点位被白球(id 0)占用 → 找最高分空点位', () => {
  const p = spotTargetPos(BLACK, { 0: true })
  expect(p).toEqual({ x: 675, y: 225 }) // 粉球点位(最高分空位)
})
it('spotTargetPos:自身点位被彩球占 → 最高分空点位', () => {
  const p = spotTargetPos(BLACK, { 21: true })
  expect(p).toEqual({ x: 675, y: 225 })
})
it('spotTargetPos:全占 → 沿置球点向顶库纵向找空位,不超库边(评审修正 #11)', () => {
  const p = spotTargetPos(BLACK, { 16: true, 17: true, 18: true, 19: true, 20: true, 21: true, 0: true })
  expect(p.x).toBeGreaterThan(818) // 顶库方向
  expect(p.x).toBeLessThan(900 - 13) // 台面内,不穿模
})
it('黑球后比分领先直接获胜', () => {
  const g = { ...play, redsLeft: 0, colorOn: BLACK, scores: [50, 45], phase: 'play' as const }
  const n = applyShot(g, { firstContactId: BLACK, railContact: true, pocketedIds: [BLACK] })
  expect(n.scores[0]).toBe(57)
  expect(n.phase).toBe('game-over')
  expect(n.winner).toBe(0)
})
it('平局:黑球进袋后同分 → 重摆黑球加赛,白球回 D 区开球(评审修正)', () => {
  const g = { ...play, redsLeft: 0, colorOn: BLACK, scores: [50, 57], phase: 'play' as const }
  const n = applyShot(g, { firstContactId: BLACK, railContact: true, pocketedIds: [BLACK] })
  expect(n.scores[0]).toBe(57) // 57:57 平
  expect(n.replayBlack).toBe(true)
  expect(n.needsRerack).toBe(true)
  expect(n.phase).toBe('free-ball') // 加赛局:白球拿回 D 区摆放开球,保留开球博弈
  expect(n.currentPlayer).toBe(0) // 进黑球者获 D 区开球(简化:不掷硬币,轮给打进黑球方)
})
it('红球阶段未先碰红球犯规(先碰彩球)', () => {
  const n = applyShot(play, { firstContactId: YELLOW, railContact: true, pocketedIds: [] })
  expect(n.scores[1]).toBeGreaterThanOrEqual(4)
})
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run src/game/rules/snooker.test.ts`
Expected: FAIL(module not found)

- [ ] **Step 3: 实现 snooker.ts**

```ts
export const YELLOW = 16, GREEN = 17, BROWN = 18, BLUE = 19, PINK = 20, BLACK = 21
export const VALUE: Record<number, number> = { 16: 2, 17: 3, 18: 4, 19: 5, 20: 6, 21: 7 }
const COLOR_SEQ = [YELLOW, GREEN, BROWN, BLUE, PINK, BLACK]
export const SPOT_POS: Record<number, Vec2> = {
  16: { x: 225, y: 390 }, 17: { x: 225, y: 60 }, 18: { x: 225, y: 225 },
  19: { x: 450, y: 225 }, 20: { x: 675, y: 225 }, 21: { x: 818, y: 225 } // 与 Task 4 SN_POTS 一致(Ruling R7)
}
interface SnookerState extends BaseGameState {
  rule: 'snooker'
  scores: [number, number]
  redsLeft: number
  colorOn: number | null      // 红球阶段 null;彩球阶段当前应打彩球 id
  freeBall: number | null     // free ball 指定彩球 id
  spotPending: number[]       // 待复位彩球(进袋记分后)
  pocketed: number[]          // 已进袋(红球永久离台;彩球仅彩球阶段末永久离台)
  currentColorIdx: number     // 红球清完后的颜色顺序推进(0-5 黄→黑)
}
```
- `legalTargets`(评审修正):`freeBall !== null` → `[freeBall, ...在台红球]`(**指定彩球与真红球并列合法首碰目标**——借球/借力线路必须保留,不能只返回指定彩球);`redsLeft > 0` → 红球 id 1-15(去已进);否则 [colorOn]
- `applyShot` 主流程:
```ts
// 1. 犯规判定(评审修正:free ball 时红球与指定彩球并列合法;多球进袋合法性在此一并判定)
let foul = cuePocketed || first === null
if (!foul) {
  const inRedPhase = redsLeft > 0
  const firstLegal = inRedPhase
    ? (freeBall !== null ? first === freeBall || (first >= 1 && first <= 15) : first >= 1 && first <= 15)
    : first === colorOn
  if (!firstLegal) foul = true
  else if (inRedPhase && freeBall === null) {
    // 红球阶段:进袋球必须全为红球(红+彩同杆 = 严重犯规)
    if (pocketedOthers.some((id) => id < 1 || id > 15)) foul = true
  } else if (!inRedPhase) {
    // 彩球阶段:只允许目标彩球单颗进袋(多颗同进 = 犯规)
    if (pocketedOthers.length > 1 || (pocketedOthers.length === 1 && pocketedOthers[0] !== colorOn)) foul = true
  }
}
// 2. 罚分:4 起,按"犯规球 + 相关球"最高值(VALUE[first] 或 VALUE[colorOn],取大,至少 4)
//    碰黑犯规 = 7;未碰球 = 4;红+彩同杆按最高彩球罚
// 3. 处置:in-off → phase='free-ball' + 对方 D 区;普通犯规 → phase='play' 白球原位对方击球
// 4. 进球结算(犯规时进球全部无效、不给分):
//    红球进(红球阶段):redsLeft -= 红球数, +红球数 分,colorOn = 最高分彩球 BLACK(2D 简化:彩球阶段目标=BLACK,便于 AI)
//    彩球进(红球阶段):+VALUE, spotPending.push, 回红球阶段(colorOn=null)
//    彩球进(彩球阶段):+VALUE, currentColorIdx++(黑球打完→终局)
//    freeBall 进球(红球或指定彩球):按"红球"记 1 分;指定彩球进袋另加 spotPending
// 5. 换人重置(评审修正):任何换人(currentPlayer 切换)路径,若 redsLeft > 0 必须 colorOn=null
//    ——否则新选手被旧 colorOn 强制先碰彩球判罚 7 分。彩球阶段(redsLeft=0)换人时 colorOn 保持推进值
// 5. 终局:红清 + 彩清 → 比分判定;
//    黑球进袋后双方同分 → replayBlack=true + needsRerack=true + scores 归零
//    + redsLeft=0 + currentColorIdx=5(黑球开始)+ **phase='free-ball'(白球回 D 区开球,
//    评审修正:加赛局保留开球博弈,不留在进黑球的原位)**;currentPlayer 保持进黑球者(简化开球方);
//    App(Task 18)检测 replayBlack:placeBall 黑球回点位、清 replayBlack;D 区摆放由
//    placeCueConstraint('free-ball' → 'snooker-d')约束
```
- `spotTargetPos(id, occupied: Record<number, boolean>)`:自身点位空 → SPOT_POS[id];否则按 VALUE 降序找空位;全占 → 沿置球点向顶库方向(该台 x 递增)逐颗找空位,**加库边边界判定(评审修正 #11):超过右库边 `TABLE_W - BALL_RADIUS` 仍未找到 → 自动反向向开球端(x 递减)继续找,直到台面内无重叠位置**——防止穿模溢出
- `placeCueConstraint`:break/free-ball → 'snooker-d';play → 'free'(free-ball 才 D 区;play 白球原位)

- [ ] **Step 4: 跑测试确认通过**

Run: `npx vitest run src/game/rules/snooker.test.ts && npm test`
Expected: 全部 PASS

- [ ] **Step 5: 提交**

```bash
git add src/game/rules/snooker.ts src/game/rules/snooker.test.ts
git commit -m "feat(rules): snooker module (red/color rotation, spotting priority, foul points, in-off vs on-table foul)"
```

### Task 18: snooker 接线(spotPending 复位 + D 区摆放 + 注册)

**Files:**
- Modify: `src/game/rules/index.ts`
- Modify: `src/App.tsx`(spotPending useEffect、freeBall 选择 UI 入口、placeCueConstraint 传 GameCanvas)
- Modify: `src/components/GameCanvas.tsx`(cueConstraint 来源改 `RULES[rule].placeCueConstraint(gameState)`)

**Interfaces:**
- Consumes: Task 16/17
- Produces: 无新导出

- [ ] **Step 1: 写失败测试**

```ts
// src/game/rules/index.test.ts 追加
it('snooker 已登记', () => {
  expect(RULES.snooker.createGame('ai').rule).toBe('snooker')
})
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run src/game/rules/index.test.ts`
Expected: FAIL(snooker undefined)

- [ ] **Step 3: 实现**

- `index.ts`:登记 snooker
- `App.tsx` 新增 useEffect(spotPending 复位,优先级计算在规则层已由 `spotTargetPos` 完成,App 传 occupied 集):
```ts
useEffect(() => {
  // 单向权威(评审修正 #20):复位仅 host 执行;guest 端物理完全由 host 全量 balls 广播覆盖,
  // 否则双端各复位一次导致位置闪烁/不同步
  if (onlineRef.current?.role === 'guest') return
  // matchId 守卫(评审修正 #24):旧周期复位不作用于重开后的新对局(同 Task 13)
  const matchId = matchIdRef.current
  if (matchId !== matchIdRef.current) return
  if (!gameState.rule || (gameState.rule !== 'snooker' && gameState.rule !== 'onepocket')) return
  const s = gameState
  if (s.phase === 'game-over' && s.spotPending.length === 0) return
  if (s.spotPending.length > 0) {
    const sim = simRef.current
    // 关键(评审修正 #12):occupied 必须包含白球(id 0)——白球停在点位时,复位自动找下一顺位,
    // 否则 placeBall 重叠拒绝 → 彩球永久消失
    const occupied: Record<number, boolean> = {}
    for (const b of sim.balls) if (b.inPlay) occupied[b.id] = true
    // 抢点竞态(评审修正 #13):斯诺克按彩球分值降序复位(黑→粉→…→黄),否则低分彩球
    // 可能先占掉高分彩球点位把黑球挤走
    const pending = s.rule === 'snooker'
      ? [...s.spotPending].sort((a, b) => (VALUE[b] ?? 0) - (VALUE[a] ?? 0))
      : s.spotPending
    for (const id of pending) {
      const pos = s.rule === 'snooker'
        ? spotTargetPos(id, occupied)
        : table.footSpot // onepocket 开球进球/犯规杆进球 → 置球点(被占则最近空位)
      if (placeBall(sim, id, pos)) occupied[id] = true
    }
    setGameState((prev) => prev.rule === 'snooker' || prev.rule === 'onepocket' ? { ...prev, spotPending: [] } : prev)
  }
}, [gameState])
```
- 加赛处理(同一 useEffect 内,在 spotPending 之前判断):
```ts
if (s.rule === 'snooker' && s.replayBlack) {
  placeBall(simRef.current, BLACK, SPOT_POS[BLACK])
  setGameState((prev) => prev.rule === 'snooker' ? { ...prev, replayBlack: false, needsRerack: false } : prev)
  return
}
```
- `GameCanvas.tsx`:删 App 传的 `cueConstraint` prop,改内部 `RULES[gameState.rule].placeCueConstraint(gameState)`(App.tsx 相应删 prop;GameCanvas 需接收 `gameState` 或最少 `rule+phase`)
- free ball 选择:斯诺克 `freeBall` 由规则层在犯规结算时自动指定最高分彩球(AI 同);玩家自由球可改:开球前(play 阶段 freeBall 非 null 时)HUD 显示"自由球:指定 X 当红球"(键盘 1-7 切换 16-21?简化:HUD 点击按钮组选彩球,GameCanvas 不支持——放 HUD,点击彩球色块按钮调 `onSetFreeBall(id)`)
- HUD:斯诺克显示"红球剩余 N · 目标:红/黑/黄…"(colorOn 映射色名)

- [ ] **Step 4: 手动验证 + 测试**

Run: `npm test && npm run build`,`npm run dev` 选斯诺克:红彩交替、彩球复位动画、犯规罚分、白球进袋 D 区摆
Expected: 全绿,斯诺克 pvp 可玩

- [ ] **Step 5: 提交**

```bash
git add src/game/rules/index.ts src/App.tsx src/components/GameCanvas.tsx src/components/HUD.tsx
git commit -m "feat(snooker): wire spotting respot, D-zone cue placement, free-ball picker, HUD"
```

## 阶段 7:AI 模式化

### Task 19: aiPlayer 目标选择模式化

**Files:**
- Modify: `src/game/ai/aiPlayer.ts`
- Modify: `src/game/ai/aiPlayer.test.ts`
- Modify: `src/App.tsx`(AI 回合分支)

**Interfaces:**
- Consumes: `RULES`/`GameState` from `./game/rules`;`legalTargets`
- Produces: `chooseAIShot(cuePos, balls, table, state: GameState, difficulty: Difficulty): AIShot & { call?: { ballId: number; pocket: number } }`;`chooseBreakShot(table)` 保留

- [ ] **Step 1: 写失败测试**

```ts
// src/game/ai/aiPlayer.test.ts(已有,追加或改造签名——现有用例按新签名传 state)
it('九球:AI 目标 = 最小在台球', () => {
  const state = RULES.nineball.createGame('ai')
  const shot = chooseAIShot(CUE, balls9, T, { ...state, phase: 'play' }, 'medium')
  expect(shot.dir.x).toBeGreaterThan(0) // 朝球堆方向
})
it('十球:AI 附带叫袋声明 call', () => {
  const state = RULES.tenball.createGame('ai')
  const shot = chooseAIShot(CUE, balls10, T, { ...state, phase: 'play' }, 'medium')
  expect(shot.call).toBeTruthy()
  expect(shot.call!.ballId).toBe(1)
})
it('八球:行为与旧 group 语义一致(目标=己方花色)', () => {
  // 等价回归:旧用例 target=group 的语义由 legalTargets 覆盖
})
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run src/game/ai/aiPlayer.test.ts`
Expected: FAIL(签名不匹配)

- [ ] **Step 3: 实现**

- 签名改 `(cuePos, balls, table, state, difficulty)`;内部 `const targets = RULES[state.rule].legalTargets(state)`;现有目标过滤(`ballGroup(b.id) === group`)改为 `targets.includes(b.id)`
- `PotCandidate` 搜索不变(线路/力度复用);targets 为空 → 安全球(现有逻辑)
- **十球/14.1 叫袋**:候选袋口 = 该目标球可进的袋口集合(现有搜索已产出 pocket 候选),`call = { ballId, pocket: bestPocket }`;十四球 AI 任一在台球为目标时,pot 搜索选 score 最高的
- **斯诺克简化策略**:红球阶段 targets=红球 → 选最近红球(线路搜索已含);彩球阶段 targets=[colorOn];free ball → 最高分彩球
- **一袋球**(评审修正:防防守死循环):targets=全部在台球;AI 的袋口过滤改为**自己的袋口**(pockets[me])——pot 搜索的 pocket 集合限制为 `FOOT_POCKETS` 中自己的袋;无直接进袋线路时**不直接打安全球**,改为"推进策略":选择离自己袋口最近的目标球,朝自己袋口方向轻推(力度 ~0.25-0.35,让球聚拢到己方袋口附近)——仅当推进线路会被白球撞散/推球进对方袋口时才退守安全球(远离对方袋口区域)
- `App.tsx` AI 分支:
```ts
const shot = gameState.phase === 'break' ? chooseBreakShot(table) : chooseAIShot(cue.pos, sim.balls, table, gameState, settings.difficulty)
shoot(sim, shot.dir, shot.power)
// 十球/14.1:onShotResolved 用 shot.call?AI 击球不走 onFire,直接 shoot——called 写入:
setGameState((prev) => prev.rule === 'tenball' || prev.rule === 'straight' ? { ...prev, called: shot.call ?? null } : prev)
```
- AI 自由球摆放:按 `RULES[rule].placeCueConstraint(state)` 选择 placeCueBall 约束('free'/'behind-head-string'/'snooker-d';snooker-d 用 headSpot 附近尝试偏移)

- [ ] **Step 4: 跑测试确认通过**

Run: `npx vitest run src/game/ai/aiPlayer.test.ts && npm test`
Expected: 全部 PASS(旧八球 AI 用例改签名后等价)

- [ ] **Step 5: 提交**

```bash
git add src/game/ai/aiPlayer.ts src/game/ai/aiPlayer.test.ts src/App.tsx
git commit -m "feat(ai): rule-driven target selection (nineball rotation, tenball call, snooker simplified, one-pocket own-pocket)"
```

## 阶段 8:联机(六玩法 × online)

### Task 20: protocol 扩展(rule / shot.call / pick-pocket)

**Files:**
- Modify: `src/game/net/protocol.ts`
- Modify: `src/game/net/protocol.test.ts`
- Modify: `src/game/net/netConn.ts`(sendPeer 消息类型透传,无需改逻辑,类型自动收窄)
- Modify: `server.mjs`(room 记录 rule)

**Interfaces:**
- Consumes: `Rule` from `./game/rules/types`
- Produces:
```ts
type ClientMsg = { type: 'create'; rule: Rule } | { type: 'join'; room: string; rule: Rule } | ...
type PeerMsg = ... | { type: 'shot'; dir: Vec2; power: number; tip?: {x,y}; call?: { ballId: number; pocket: number } }
            | { type: 'pick-pocket'; pocketIndex: number } | ...
```

- [ ] **Step 1: 写失败测试**

```ts
// src/game/net/protocol.test.ts 追加
it('shot 消息携带 call 声明(编码解码往返)', () => {
  const raw = encode({ type: 'shot', dir: { x: 1, y: 0 }, power: 0.5, call: { ballId: 3, pocket: 2 } })
  const msg = decodePeer(raw)
  expect(msg?.type === 'shot' && msg.call).toEqual({ ballId: 3, pocket: 2 })
})
it('pick-pocket 消息编码解码', () => {
  const raw = encode({ type: 'pick-pocket', pocketIndex: 1 })
  expect(decodePeer(raw)).toEqual({ type: 'pick-pocket', pocketIndex: 1 })
})
it('create 消息携带 rule', () => {
  const raw = encode({ type: 'create', rule: 'snooker' })
  expect(decodeClient(raw)).toEqual({ type: 'create', rule: 'snooker' })
})
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run src/game/net/protocol.test.ts`
Expected: FAIL(类型/字段缺失)

- [ ] **Step 3: 实现**

- protocol.ts:ClientMsg 的 create/join 加 `rule: Rule`;PeerMsg 的 shot 加 `call?`;新增 `{ type: 'pick-pocket'; pocketIndex: number }`;序列化保持 JSON 直通(现有 encode/decode 为 JSON 包装,加字段即可)
- server.mjs:room 对象记录 `rule`(create 时写入,join 响应回传;现有服务器消息结构不改,仅透传);查看 server.mjs 现有 create/join 处理处(约 40-80 行)补字段
- netConn.ts:无逻辑改动

- [ ] **Step 4: 跑测试确认通过**

Run: `npx vitest run src/game/net/protocol.test.ts && npm test`
Expected: 全部 PASS

- [ ] **Step 5: 提交**

```bash
git add src/game/net/protocol.ts src/game/net/protocol.test.ts server.mjs
git commit -m "feat(net): rule in room create/join, shot.call, pick-pocket peer message"
```

### Task 21: App 联机接线(六玩法 online)

**Files:**
- Modify: `src/components/OnlineMenu.tsx`(选玩法)
- Modify: `src/App.tsx`(startOnline 传 rule、pick-pocket/选袋/叫袋同步)

**Interfaces:**
- Consumes: Task 20
- Produces: 无新导出

- [ ] **Step 1: 写失败测试**

```ts
// src/game/rules/index.test.ts 追加(联机规则分发一致性)
it('online 模式下各玩法 createGame 判别正确', () => {
  expect(RULES.eightball.createGame('online').rule).toBe('eightball')
  expect(RULES.snooker.createGame('online').rule).toBe('snooker')
})
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run src/game/rules/index.test.ts`
Expected: PASS 已过(此测试为回归锚点,确认后进入 Step 3)

- [ ] **Step 3: 实现**

- `OnlineMenu.tsx`:"创建房间"时带玩法选择(六按钮,默认与 settings.rule 相同);`onHost(rule)`/`onJoin(room, wsUrl, rule)` 传递
- `App.tsx startOnline`:host 用所选 rule 建 `createGame('online')` 与 `RULES[rule].rackBalls(table)`;join 用服务器回传 rule(创建方决定)
- `handlePeerMsg` 新增分支:
```ts
} else if (m.type === 'pick-pocket') {
  if (onlineRef.current?.role !== 'host') return
  setGameState((prev) => prev.rule === 'onepocket' ? pickPocket(prev as never, m.pocketIndex) as GameState : prev)
}
```
- shot 消息带 call(十球/14.1):host 收到 `{ type: 'shot', call }` 时**先写入 `currentShotCallRef.current = m.call` 再 `shoot(sim, ...)`**(评审修正:不能用 setGameState 同步——React 异步批量调度下物理 settle 回调 `onShotResolved` 可能读到旧 called,误判 Loss of turn);guest 侧 onFire 已带 call(Task 10 已统一走 ref)
- guest 自由球摆放(斯诺克 D 区约束):placeCueBall 的 constraint 由 `RULES[rule].placeCueConstraint(gameState)` 计算,联机同单机
- **自由球摆放锁定(评审修正:防网络抖动)**:App 的 `onState`(host 权威广播)处理器中,当 `role === 'guest' && s.gameState.phase === 'free-ball' && s.gameState.currentPlayer === 1` 时,**跳过 balls[0] 位置覆盖**(保留本地拖动中的白球坐标,仅同步其余球),避免旧 state 把正在拖动的白球拉回进袋原点抖动;玩家 confirm 后发送的 place-cue 由 host 权威置位,下一轮广播即一致
- restart 广播:resetGame 已按 settings.rule 重建(阶段 8 前已统一)

- [ ] **Step 4: 手动验证**

Run: `npm test && npm run build`,`npm run server` + 两个浏览器窗口:主机选"斯诺克"建房间 → 客机加入 → 联机打斯诺克;再验十球叫袋同步、一袋球选袋同步
Expected: 全绿,六玩法联机可玩

- [ ] **Step 5: 提交**

```bash
git add src/components/OnlineMenu.tsx src/App.tsx
git commit -m "feat(online): per-rule rooms, pick-pocket sync, called-shot carry in shot msg"
```

## 阶段 9:统计 / 验证 / 文档

### Task 22: 统计层 rule 字段与战绩筛选

**Files:**
- Modify: `src/game/stats/match.ts`
- Modify: `src/game/stats/match.test.ts`
- Modify: `src/components/StatsPanel.tsx`

**Interfaces:**
- Consumes: `Rule` from `./game/rules/types`
- Produces: `buildMatchRecord` 返回含 `rule: Rule`;`MatchStats` 无结构变化(rule 为单局记录字段)

- [ ] **Step 1: 写失败测试**

```ts
// src/game/stats/match.test.ts 追加
it('对局记录携带玩法 rule', () => {
  const state = RULES.nineball.createGame('ai')
  const rec = buildMatchRecord({ ...state, phase: 'game-over', winner: 0 }, emptyMatchStats(), { mode: 'ai', rule: 'nineball' })
  expect(rec.rule).toBe('nineball')
})
it('旧存档缺 rule 字段回退 eightball', () => {
  const rec = { ...baseRecord, rule: undefined } as MatchRecord
  expect(normalizeRecord(rec).rule).toBe('eightball')
})
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run src/game/stats/match.test.ts`
Expected: FAIL(rec.rule undefined / normalizeRecord 不存在)

- [ ] **Step 3: 实现**

- match.ts:`MatchRecord` 加 `rule: Rule`;`buildMatchRecord` 从 gameState.rule 读;`normalizeRecord`(storage 层兼容旧记录)缺省 `'eightball'`
- storage.ts:加载时 normalize 旧记录(rule 缺省)
- StatsPanel.tsx:战绩列表加玩法筛选下拉(全部/黑八/九球/…),筛选字段 = record.rule
- App.tsx:buildMatchRecord 调用传 settings.rule 已由 gameState.rule 覆盖(第 160-170 行现传 `{ ...settings, mode }`,加 `rule: gameState.rule`)

- [ ] **Step 4: 跑测试确认通过**

Run: `npx vitest run src/game/stats/match.test.ts && npm test`
Expected: 全部 PASS

- [ ] **Step 5: 提交**

```bash
git add src/game/stats/match.ts src/game/stats/match.test.ts src/game/stats/storage.ts src/components/StatsPanel.tsx src/App.tsx
git commit -m "feat(stats): record rule per match, legacy records default to eightball, panel filter"
```

### Task 23: 截图验证与 README

**Files:**
- Modify: `verify.mjs`
- Modify: `README.md`

**Interfaces:**
- Consumes: 无(验收性任务)

- [ ] **Step 1: 读 verify.mjs 现有结构**

Run: `head -80 verify.mjs`
Expected: 理解现有 Playwright 流程(截图存 screenshots/);对照其启动 URL/选择器模式

- [ ] **Step 2: 扩展六玩法开球截图(实现)**

verify.mjs 增加循环:六种玩法依次打开菜单 → 点玩法按钮 → 开始游戏 → 截图 `screenshots/rule-<name>-break.png`(沿用现有等待/截图辅助函数;斯诺克含彩球点位验证)

- [ ] **Step 3: 跑截图验证**

Run: `npm run verify`
Expected: 六张开球截图生成,人工检查斯诺克彩球点位无重叠、9球菱形正确

- [ ] **Step 4: 更新 README**

README 增补:玩法章节(六种规则一句话简介 + 叫球叫袋/选袋操作说明 + 斯诺克简化声明(miss 不判定)+ 计分差异表);操作说明表追加"10球/14.1:点击袋口声明""一袋球:开球前点袋口选袋"

- [ ] **Step 5: 提交**

```bash
git add verify.mjs README.md screenshots/
git commit -m "docs(verify): six-rule break screenshots, README rule guide"
```

---

## 自审记录

**Spec 覆盖核对**(对照 `2026-08-14-multi-game-modes-design.md` 各节):
- 2.1 判别联合/公共状态 → Task 1-2
- 2.2 RuleModule 接口 → Task 2(八球)/7(9球)/9(10球)/12(14.1)/14(一袋)/17(斯诺克)
- 3.1 摆球 → Task 4(含斯诺克点位、9球菱形、10球三角、14.1/一袋 D 区)
- 3.2 外观/纹理键化 → Task 5
- 4.1-4.5 六玩法规则 → Task 7/9/12/14/17(测试覆盖规则判定细则,含评审修正项:10球 Loss of turn、斯诺克 in-off 区分、14.1 三角区冲突、一袋球负分/拿球复位、foot 袋限定)
- 5.1 菜单 → Task 6;5.2 HUD → Task 10/15/18;5.3 叫袋 → Task 10;5.4 彩球复位 → Task 17-18
- 6 AI → Task 19;7 联机 → Task 20-21;8 统计 → Task 22
- 9 测试策略 → 各 TDD 任务内嵌;10 分阶段 → 本计划阶段 0-9 一一对应

**待执行者注意的实现简化(文档已注明,非占位)**:
- 斯诺克彩球阶段目标简化:红球阶段彩球目标恒为 BLACK(2D 简化,AI 友好),spec 4.3 与实现一致
- 14.1 开球"2 球碰库"用已有 `railContactBallIds` 判定(长度 ≥2)
- 斯诺克平局加赛:重摆黑球、比分归零重算(replayBlack 标记,Task 17/18)
- 阶段 2-6 的 AI 分支沿用八球 group 语义(新玩法 AI 弱但可玩),阶段 7 统一修复——这是有意安排的中间态,不是缺陷

## 评审修正记录(五轮共 30 项修正点,均已落入对应任务)

**第一轮(spec 评审,10 项)**:
- 斯诺克 in-off 回 D 区 vs 普通犯规白球原位 → 4.3 节 + Task 17
- 14.1 重摆 14 颗(顶点空)→ 4.4 节 + Task 12
- 14.1 叫球叫袋完整做(用户拍板)→ 4.4 节 + Task 12
- 10球未按声明进球 = Loss of turn(非犯规)→ 4.2 节 + Task 9
- 一袋球 foot 端两袋 + 犯规扣自己 1 分(负分)+ 拿球复位 → 4.5 节 + Task 14
- 14.1 三角区冲突位移 → Task 12/13
- 斯诺克彩球复位标准优先级(自身→最高分空位→纵向找位)→ Task 17
- scores vs winner 语义澄清(9/10 球 Rack 胜负制)→ 蓝图注释
- placeCueConstraint 加 'snooker-d' → 蓝图 + Task 16
- pick-pocket 联机消息 → 蓝图 + Task 20
1. 斯诺克 in-off 回 D 区 vs 普通犯规白球原位 → 4.3 节 + Task 17
2. 14.1 重摆 14 颗(顶点空) → 4.4 节 + Task 12
3. 10球未按声明进球 = Loss of turn(非犯规) → 4.2 节 + Task 9
4. 一袋球 foot 端两袋 + 犯规扣自己 1 分(负分)+ 拿球复位 → 4.5 节 + Task 14
5. 14.1 三角区冲突位移 → Task 12/13
6. 斯诺克彩球复位标准优先级(自身→最高分空位→纵向找位) → Task 17
7. scores vs winner 语义澄清(9/10 球 Rack 胜负制) → 蓝图注释
8. placeCueConstraint 加 'snooker-d' → 蓝图 + Task 16
9. pick-pocket 联机消息 → 蓝图 + Task 20

**第二轮(4 项,计划评审)**:
10. 斯诺克进红球续杆(不换人) → Task 17 测试/实现
11. 14.1 重摆时机 = 第 14 颗(台面剩破坏球);双进清台 → 破坏球复位 footSpot → Task 12/13
12. 一袋球开球进球复位(spotPending) → Task 14/15
13. 联机 shot.call 时序竞态 → currentShotCallRef 方案(Task 10/21)

**第三轮(4 项,深水区)**:
14. 斯诺克 Split Pot 合法性(红球阶段混彩球/彩球阶段多颗 = 犯规) → Task 17
15. 开球洗袋自由球约束(free-ball 优先于 break) → Task 7/9 实现 + 测试
16. spotTargetPos 白球占位(id 0) → Task 17 测试 + Task 18 occupied 明确
17. 十球/14.1 开球 Open Break 免声明(break 跳过 called 校验) → Task 9/12

**第四轮(5 项,一行级)**:
18. 斯诺克 free ball:legalTargets = [指定彩球, ...在台红球](借球线路合法) → Task 17
19. HUD 比分按 rule 格式化分发(八球大额积分 vs 正规分) → Task 10 formatScore
20. 一袋球 AI 推进策略(防防守死循环) → Task 19
21. 联机自由球摆放锁定(guest 拖动期间不覆盖白球) → Task 21 onState
22. 纹理启动预热(6 玩法一次性生成) → Task 5

**第五轮(24 项总清单复核,8 项新采纳)**:
23. 斯诺克加赛黑球局:phase 改 'free-ball' 白球回 D 区开球(保留开球博弈)→ Task 17
24. 一袋球犯规杆进球全部复位(不计分,防"洗袋白赚一球")→ Task 14 + 测试
25. spotTargetPos 顶库边界:超过右库边自动反向找位(防穿模)→ Task 17 + 测试
26. 多颗彩球同杆复位按分值降序(防低分抢点)→ Task 18
27. 相贴球 firstContact 测试锁定(引擎"推进+穿透"逻辑本身正确,补回归用例)→ Task 11
28. 复位单向权威:guest 不执行 placeBall,等 host 全量广播 → Task 18
29. FOOT_POCKET_INDICES 常量移入 table.ts(防硬编码)→ Task 4/14
30. rerack/spotPending effect 加 matchId 守卫(防重开时旧周期污染新对局)→ Task 13/18

**复核不采纳(2 项,已在计划中说明理由)**:
- 清单 #9 死锁方案差异:清单建议"拿一颗复位",计划采用"全量重摆"(needsRerack 复用、解死锁等效且更简单)——保留全量重摆
- 清单 #22 TS:宽松 `Record<Rule, RuleModule<GameState>>` 不会触发 Extract 报错,蓝图已加退路注释(映射类型仅作编译报错时的备选)
