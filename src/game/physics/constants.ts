export const BALL_RADIUS = 13
// 斯诺克 D 区半径：headSpot 为圆心、开球线一侧（x <= headString）的半圆
export const SN_D_RADIUS = 3.2 * BALL_RADIUS
export const MAX_SHOT_SPEED = 2400
export const MIN_STOP_SPEED = 12
export const FRICTION_K = 1.4
export const RESTITUTION_BALL = 0.95
export const RESTITUTION_RAIL = 0.82
export const SUBSTEP_DT = 1 / 240
// 球桌横向：长边沿 x，中袋在上下长边中点；球堆在右侧（footSpot），开球端在左侧（headString）
export const TABLE_W = 900
export const TABLE_H = 450
export const CORNER_POCKET_R = 30
export const SIDE_POCKET_R = 26
export const SPIN_MAX_TIP = 0.7        // 击球点最大偏移
export const SLIDE_DECEL = 6000         // 滑动段常数减速度 px/s²（12000→6000：原值使后旋在 0.08s 内即被滑动消耗殆尽，拉杆白球在触球前已无后旋；6000 下 0.9 力满低杆 124px 内触球时仍余后旋 f≈−450（约 30% 的 f0=−1512，含 K_TIP_LOSS 减损），拉杆回头成立）
export const SPIN_DECAY = 0.5          // 侧旋桌面指数衰减（垂直轴侧旋不随平移摩擦耗散，仅受此衰减）
export const RAIL_SPIN_K = 1.0         // 库壁侧旋→切向速度系数（保持原值，swerve 新增后左右塞已有滑行弯曲+碰库 pull 双重效果）
export const RAIL_SLIDE = 0.12         // 库壁切向摩擦 μ_w
export const SWERVE_K = 0.25           // 塞球滑行弯曲强度（结构=真实库仑投影 μmg·(z/|vc|)；0.25 使中距离侧塞弧线 ≈1-2 球径，接近实战可感量级）
export const K_SIDE = 0.6              // tip.x → 侧旋
export const K_ROLL = 1.4              // tip.y → 前后旋（1.0→1.4：强化拉杆/推杆的走位可感度）
export const K_TIP_LOSS = 0.15         // 偏移速度损失系数
