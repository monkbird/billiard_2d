# 六玩法台球:多模式规则架构设计

日期:2026-08-14
状态:已确认(设计分节逐节经用户确认)

## 1. 背景与目标

billiard_2d 目前仅支持八球(完整规则,pvp/ai/online 三种对战方式)。目标:加入**9球、10球、斯诺克、14.1 连续式、一袋球**五种玩法,连同八球共六种。

已确认的需求决策:

| 决策点 | 结论 |
|--------|------|
| 规则完整度 | **完整规则**(斯诺克含彩球复位/罚分/free ball/D区/平局黑球;10球含叫球叫袋;一袋球含选袋与罚球) |
| 计分口径 | **各模式各用正规计分**;八球保留现有街机式计分(+100/颗、连杆奖、反弹奖),与成就/战绩绑定,不改动 |
| 对战矩阵 | **六玩法全部支持 pvp / AI / 联机** |
| 球台 | 统一现有球台 900×450、球径 13(22 颗斯诺克球可容纳),不做真实比例 |
| 9球开球进 9 号 | 合法开球直接进 9 号 → **直接获胜**(WPA 主流规则) |
| 14.1 目标分 | **150 分制**,先到 150 胜 |

## 2. 架构:规则模块化(方案 A,已确认)

每个玩法一个独立规则模块,统一接口,App 层按 `rule` 分发。

```
src/game/rules/
  types.ts        # RuleModule 统一接口 + GameState 判别联合 + RULES 注册表
  eightball.ts    # 现有逻辑平移为模块,行为不变
  nineball.ts     # 9球:顺序制,按球号计分
  tenball.ts      # 10球:顺序 + 叫球叫袋
  snooker.ts      # 斯诺克:彩球复位/罚分/free ball/D区
  straight.ts     # 14.1:自由击打 + 14 球重摆
  onepocket.ts    # 一袋球:选袋 + 袋口计分
```

拒绝的方案:B(单一超级状态机,applyShot 面条化)、C(无统一接口,分发逻辑重复散落 5+ 消费方)。

### 2.1 判别字段与公共状态

**关键决策:现有 `state.mode`(pvp/ai/online)语义完全不动**,新增 `state.rule` 作玩法判别字段。现有消费方(App/HUD/stats 读 `mode`/`scores`/`groups`)对八球类型零改动。

```ts
export type Rule = 'eightball' | 'nineball' | 'tenball' | 'snooker' | 'straight' | 'onepocket'
export type Phase = 'break' | 'play' | 'free-ball' | 'pick-pocket' | 'game-over'
// pick-pocket:一袋球选袋阶段(开球前),选袋完成进入 break

export interface BaseGameState {
  rule: Rule
  mode: MatchMode            // 'pvp' | 'ai' | 'online',沿用现有语义
  phase: Phase
  currentPlayer: 0 | 1
  winner: 0 | 1 | null
  message: string
  needsRerack: boolean
}

export type GameState = BaseGameState & (
  | { rule: 'eightball'; groups: [BallGroup|null, BallGroup|null]; scores: [number, number]; streak: number }
  | { rule: 'nineball';  scores: [number, number]; onBreak: boolean }
  | { rule: 'tenball';   scores: [number, number]; called: { ballId: number; pocket: number } | null }
  | { rule: 'snooker';   scores: [number, number]; redsLeft: number; colorOn: BallColor | null;
      freeBall: number | null; spotPending: number[] /*待复位彩球 id*/ }
  | { rule: 'straight';  scores: [number, number]; target: number /*150*/; breakBallId: number | null }
  | { rule: 'onepocket'; scores: [number, number]; pockets: [number, number] /*袋口下标*/;
      ballsToWin: [number, number] }
)
```

### 2.2 统一模块接口

```ts
export interface RuleModule<S extends GameState> {
  createGame(mode: MatchMode): S
  applyShot(state: S, outcome: ShotOutcome): S
  confirmCuePlaced?(state: S): S        // 自由球摆放确认(部分模式无此概念)
  legalTargets(state: S): number[]      // 合法目标球 id → AI 决策与目标高亮
  rackBalls(table: TableGeom): Ball[]
  ballStyle(id: number): BallAppearance // 颜色/是否画号码
  placeCueConstraint(state: S): 'behind-head-string' | 'free'  // 自由球摆放约束
}
export const RULES: Record<Rule, RuleModule<GameState>>
```

**ShotOutcome 不变**(firstContactId/railContact/pocketedIds/pocketedPockets/railContactBallIds/railContactCounts),六种玩法的犯规判定均可由它推导,物理层零改动。

**App.tsx 分发**:`RULES[state.rule]` 代替从 eightball 直接导入;联机 state 消息中 rule 随 state 传输,guest 侧同分发。

## 3. 摆球与外观

### 3.1 rackBalls(每模式独立)

| 玩法 | 摆法 |
|------|------|
| 八球 | 现有 15 球三角(不变) |
| 9球 | 菱形 1-9,1 号顶点朝开球端,9 号中心 |
| 10球 | 三角 1-10,1 号顶点,10 号中心 |
| 斯诺克 | 15 红三角 + 6 彩球点位 + 白球开球线后。点位(现有台横向布局):黄/绿=开球端两角、棕=开球线(headString)中点、蓝=台中点、粉=红三角顶、黑=红三角后 |
| 14.1 | 15 球三角 + 白球开球线后(三角同八球) |
| 一袋球 | 同上 |

### 3.2 外观映射

- 渲染层纹理缓存键由 `id` 改为 `rule + id`
- 八球/9/10/14.1/一袋球:沿用 1-15 编号球,画号码
- **斯诺克 id 语义独立**:红球 id 1-15(纯红),彩球 id 16-21(黄绿棕蓝粉黑),**不画号码**

## 4. 六玩法规则细则

### 4.1 9球

- 顺序制:必须先碰最小号球;任意合法进球继续击球
- 打进 9 号即胜(含借球);开球直接进 9 号 → 获胜(已确认)
- 犯规:白球进袋 / 未先碰最小号 / 无碰库 → 对方任意位置自由球
- 计分:进 n 号 +n 分

### 4.2 10球

- 严格顺序 + **叫球叫袋**(击球前声明目标球和袋口)
- 进袋球非所叫目标 → 无效且犯规,**球留在袋内不摆回、不计分**;不能顺带打进非目标球
- 开球进 10 号 → 重摆重开(不判胜)
- 犯规:白球进袋 / 未先碰最小号 / 未碰库 / 未声明 → 对方任意位置自由球
- 计分:进 n 号 +n 分

### 4.3 斯诺克(最重)

- 红→彩交替:红 1 分、彩按分值(黄2绿3棕4蓝5粉6黑7);红球未清完时彩球进袋记分后**复位**
- 红球清完后按分值顺序打彩球,不再复位;最后黑球后平局 → 重摆黑球加赛
- 犯规罚分:至少 4 分,按犯规时最高相关球分值罚(碰黑犯规罚 7),**罚分加给对方**;白球进袋/未碰球/未先碰正确球均犯规
- **free ball**:对方犯规后白球被斯诺克(白球两侧最近球非红球)→ 可指定任一彩球当红球打,进袋记 1 分后复位
- 白球进袋或犯规后:对方在 D 区(开球线后,沿用 headString)摆白球
- 胜者=得分高者,无目标分数

### 4.4 14.1 连续式

- 任何球都是合法目标,每进一球 +1 分,先到 **150 分**胜(已确认)
- 打进 14 球后:15 球重摆回三角,最后一颗留原位当"破坏球",白球原位继续(进袋则 D 区摆)
- 犯规:白球进袋 / 未碰任何球 / 未碰库 → 罚 1 分给对方 + 白球 D 区摆
- 开球:白球 D 区,需至少 2 球碰库(完整规则)

### 4.5 一袋球

- 双方各认领一个袋口,只能往自己袋口打;打进自己袋口 +1,**打进对方袋口算对方 +1**
- 先到 8 颗胜;犯规(白球进袋)→ 对方任意位置自由球 + 罚 1 颗给对方
- 开球:白球 D 区,只炸散不计分
- 选袋:开球前 `phase: 'pick-pocket'` 双方轮流点击袋口,不能同袋

## 5. UI 层

### 5.1 菜单

- Menu 增加玩法选择行(六选一,默认八球);Settings 增加 `rule` 字段并持久化

### 5.2 HUD(按 rule 分支)

| 玩法 | 专属显示 |
|------|---------|
| 八球 | 现有分组花色点,不变 |
| 9/10球 | 下一目标球编号 + 实时比分 |
| 斯诺克 | 红球剩余数、当前应打颜色(红/彩)、真实比分 |
| 14.1 | 分数进度(如 34/150) |
| 一袋球 | 双方袋口归属图示(6 袋口高亮) |

### 5.3 10球叫球叫袋

- 顺序制目标唯一,自动声明"当前最小号",只需**声明袋口**:瞄准时点击袋口(高亮),再次点击可改
- **未声明禁止击球**(HUD 提示);声明存 `gameState.called`,随联机 state 传输

### 5.4 斯诺克彩球复位(物理层新增能力)

- 彩球进袋在规则层标记 `spotPending`,App 层经 `placeBall(sim, id, pos)` **单球复位**(不重建 sim,保留白球与其余球位置;现有 needsRerack 全量重建不适用)
- 点位被占:最高分空点位 → 全部被占时最近处
- engine 新增 `placeBall`(校验重叠、复位 inPlay);D 区摆放复用现有 `placeCueBall(..., 'behind-head-string')`

## 6. AI 层

- 签名重构:`chooseAIShot(cuePos, balls, table, state, difficulty)`,内部用 `RULES[state.rule].legalTargets(state)`;`group` 参数删除
- 线路搜索/力度模型(requiredPower、翻袋、安全球)与玩法无关,完全复用
- 各玩法目标策略:9/10球=最小号;14.1=任意可进;一袋球=优先进自己袋口线路,否则安全球;斯诺克=红球阶段打最近红球、彩球阶段打当前彩球(简化:优先黑球),free ball 指定最高分彩球
- 10球 AI 也要叫袋:决策出的袋口随 shot 发送
- AI 自由球摆放按 `placeCueConstraint` 约束(D区 vs 任意)

## 7. 联机层

- `protocol.ts`:创建/加入房间消息加 `rule`,服务器 room 记录玩法,重连恢复同 rule
- `PeerMsg['shot']` 增加 `call?: { ballId; pocket }`,10球声明由 host 权威校验
- `state` 消息 gameState 已含 rule 判别,guest 侧分发一致,无其他改动

## 8. 统计层

- `buildMatchRecord` 增加 rule 字段,战绩面板按玩法筛选;八球统计口径不变
- 成就系统一期不改,玩法成就(如"九球一杆清台")列为二期

## 9. 测试策略

- 每玩法一个 `rules/<name>.test.ts` 纯函数单测,覆盖:9球借球胜、10球叫错袋犯规、斯诺克罚分/彩球复位/free ball/平局黑球、14.1 重摆、一袋球进对方袋算对方分
- **重构验收:现有 eightball.test.ts 全绿 = 八球行为未变**
- engine `placeBall` 单测;verify.mjs 截图扩展六玩法开球画面

## 10. 分阶段实施顺序(每阶段可独立验证)

| 阶段 | 内容 | 验收 |
|------|------|------|
| 0 | 规则层骨架:判别联合 + RULES 注册表 + 八球平移为模块 + App/HUD/AI 走分发 | 现有测试全绿、游戏照常 |
| 1 | 摆球×6 + 外观映射 + Menu 玩法选择 + settings.rule | 菜单可选玩法、开球画面正确 |
| 2 | 9球(最简单,验证架构) | 9球完整可玩 |
| 3 | 10球:叫球叫袋 UI + state + AI 叫袋 | 10球完整可玩 |
| 4 | 14.1:重摆 + 150 分制 | 14.1 完整可玩 |
| 5 | 一袋球:选袋 phase + 袋口计分 + HUD | 一袋球完整可玩 |
| 6 | 斯诺克:彩球复位(placeBall)+ 罚分 + free ball + D区 + 平局黑球 | 斯诺克完整可玩 |
| 7 | AI 模式化:legalTargets 驱动 + 各玩法策略 | 六玩法 AI 可对打 |
| 8 | 联机:protocol rule + shot.call + 服务器 | 六玩法联机可玩 |
| 9 | 统计扩展 + 截图验证 + README | 全部验收通过 |

斯诺克放最后的原因:规则最重,先用简单模式验证架构后再攻坚;若架构有问题,代价最低时发现。
