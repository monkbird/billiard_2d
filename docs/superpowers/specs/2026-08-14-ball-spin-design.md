# 台球自旋（Spin）系统设计

日期：2026-08-14
状态：已确认（第 1 节物理层 + 第 2 节预测/输入/联机/测试均获用户批准）

## 目标

为 2D 台球实现真实自旋：击球点偏移（高低杆 W/S、左右塞 A/D）→ 初始自旋 → 滑动/滚动摩擦 → 库壁侧旋效果 → 白球走位预测同步。AI 保持中心杆。

## 物理模型（标准简化）

### Ball 状态
```ts
spin?: { z: number; f: number }
// z = 侧旋（绕垂直轴，左右塞），f = 前后旋相对无滑滚动的偏差（>0 前旋/推杆，<0 后旋/拉杆）
// undefined 视为 { z: 0, f: 0 }（无 spin 球，兼容现有渲染/碰撞）
```

### 击球
```ts
shoot(sim, dir, power, tip?: { x: number; y: number })
// tip 击球点偏移（y 沿击球方向=高低杆、x 垂直=塞），范围 [-0.7, 0.7]
// 初始 spin：z = K_SIDE · tip.x · v0；f = K_ROLL · tip.y · v0
// 速度损失：v0' = v0 · (1 − K_TIP_LOSS · |tip|²)
```

### 滑动→滚动摩擦（每子步）
- 接触点滑动速度 `v_c = |v| − R·f`：|v_c| > ε 时球滑动——滑动摩擦 μ_s 同时改变 v 与 f（趋近滚动）
- 滚动（|v_c| ≤ ε）：滚动摩擦 μ_r 同步衰减 v 与 f（保持无滑关系）
- 侧旋 z 桌面指数衰减（不做桌上曲线，真实侧旋桌上曲线小、主要效果在库壁）

### 库壁碰撞
- 法向：现有 ×(−e) 不变
- 切向：`v_t' = v_t·(1 − μ_w) + RAIL_SPIN_K·z`（侧旋把球拉向旋转方向）
- 碰撞后 z、f 按触库摩擦衰减

### 球-球碰撞
- 线动量交换公式不变；白球 spin 保留、目标球无 spin（标准简化）

### 参数（constants.ts，实施中调参，测试断言相对行为）
- `SLIDE_FRICTION`（μ_s）、`ROLL_FRICTION`（μ_r）、`RAIL_SPIN_K`（库壁侧旋效果强度）、`K_SIDE`、`K_ROLL`、`K_TIP_LOSS`
- 手感目标：拉杆回头、推杆跟球、塞球碰库弯曲、低杆大幅偏移明显减速

## 预测层

- `tracePath(start, dir, speed, table, maxSegments, spin?)`：重构为数值积分（内部小步迭代、与引擎同模型），spin 缺省 0——现有调用全部兼容
- 性能：每段 ≤500 步、3 段 ≈1500 步 × 简单算术，微秒级
- `predictShot`：白球走位（cuePath）带 spin（碰撞后 spin 保留继续积分）；目标球无 spin
- 预测与引擎一致是 spin 可信的关键（对比测试）

## 输入层

- 瞄准时键盘：W 高杆 +0.1 / S 低杆 −0.1 / A 左塞 −0.1 / D 右塞 +0.1（clamp ±0.7）；X 重置中心
- 白球绘制击球点小圆点（y 沿击球方向、x 垂直）；球杆尖端对齐击球点（低杆球杆偏下）
- 画布角落杆法标签（「高杆·右塞」等）
- `AimState` 扩展 tip；`fire()` 传 tip 给 shoot；`onFire(dir, power, tip)` 回调
- 杆法调整逻辑抽纯函数 `adjustTip(key, current)`（可单测）

## 联机协议

- `shot` 消息加可选 `tip?: { x: number; y: number }`（缺省中心，向后兼容）
- `App.tsx` onFire 透传 tip；host 收到 shot 时 `shoot(sim, dir, power, tip)`

## AI

- 中心杆：`chooseAIShot` 零改动（shoot 不传 tip）；走位预测无 spin 与 AI 击球一致

## 渲染

- 白球击球点红点；球杆尖端对准击球点（drawCueStick 按 tip 偏移尖端）

## 测试策略（TDD）

| 层 | 断言 |
|----|------|
| 物理（engine.test） | 拉杆白球碰球后回头；推杆跟球；侧旋碰库切向按旋转方向偏移；滑动→滚动收敛；无 tip 行为与现状一致 |
| 预测（trajectory.test） | 带 spin 的 tracePath 与引擎实际轨迹一致（容差）；无 spin 路径回归 |
| 输入（纯函数） | adjustTip：clamp、组合、重置 |
| 协议（protocol.test） | shot.tip round-trip；无 tip 兼容 |
| 回归 | 全部现有测试保持绿 |

## 改动文件

- `src/game/physics/engine.ts`（Ball spin、shoot、摩擦、库壁）
- `src/game/physics/constants.ts`（spin 参数）
- `src/game/types.ts`（Ball.spin）
- `src/game/prediction/trajectory.ts`（tracePath 数值积分 + spin）
- `src/components/GameCanvas.tsx`（键盘输入、击球点渲染、onFire tip）
- `src/game/net/protocol.ts`（shot.tip）
- `src/App.tsx`（onFire tip 透传）
- 测试：engine.test / trajectory.test / protocol.test / 新 spin 输入纯函数测试

## 明确的非目标

- 目标球自旋、球-球自旋传递
- 侧旋桌上曲线（只做库壁效果）
- AI 杆法决策
- 三维自旋渲染（球面纹理已有 rot，spin 不额外渲染）
