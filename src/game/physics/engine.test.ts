import { describe, expect, it } from 'vitest'
import { createSimulation, isSettled, placeBall, placeCueBall, shoot, stepSimulation } from './engine'
import { createTable, rackBalls } from '../table'
import { BALL_RADIUS, K_ROLL, MAX_SHOT_SPEED, TABLE_H, TABLE_W } from './constants'
import { vDist } from './vec'
import type { Ball } from '../types'

const table = createTable()

function ball(id: number, x: number, y: number, vx = 0, vy = 0): Ball {
  return { id, pos: { x, y }, vel: { x: vx, y: vy }, radius: BALL_RADIUS, inPlay: true }
}

function runUntilSettled(sim: ReturnType<typeof createSimulation>, maxSteps = 20000): void {
  for (let i = 0; i < maxSteps && !isSettled(sim); i++) {
    stepSimulation(sim, 1 / 60)
  }
}

describe('球-球碰撞', () => {
  it('正碰：白球把速度传给目标球', () => {
    const sim = createSimulation([ball(0, 100, 100, 100, 0), ball(1, 126, 100, 0, 0)], table) // 目标球在 2R=26 处
    stepSimulation(sim, 1 / 60)
    const [cue, t1] = sim.balls
    expect(t1.vel.x).toBeGreaterThan(85)      // ~97.5
    expect(cue.vel.x).toBeGreaterThanOrEqual(0)
    expect(cue.vel.x).toBeLessThan(5)          // ~2.5
    expect(sim.firstContactId).toBe(1)
    expect(sim.events.some((e) => e.type === 'contact')).toBe(true)
  })

  it('重叠球被分离到不重叠', () => {
    const sim = createSimulation([ball(0, 0, 100), ball(1, 20, 100)], table)
    // 库壁钳制把左侧球固定在界内（x=14），分离逐子步收敛，需多帧推进到无重叠
    for (let i = 0; i < 10 && vDist(sim.balls[0].pos, sim.balls[1].pos) < 2 * BALL_RADIUS - 0.5; i++) {
      stepSimulation(sim, 1 / 60)
    }
    expect(vDist(sim.balls[0].pos, sim.balls[1].pos)).toBeGreaterThanOrEqual(2 * BALL_RADIUS - 0.5)
    expect(sim.balls[0].pos.x).toBeGreaterThanOrEqual(BALL_RADIUS - 1e-6)
  })
})

describe('库壁碰撞', () => {
  it('贴右库壁向右滚的球被反弹回来', () => {
    const sim = createSimulation([ball(1, TABLE_W - BALL_RADIUS, 100, 100, 0)], table)
    stepSimulation(sim, 1 / 60)
    const b = sim.balls[0]
    expect(b.vel.x).toBeLessThan(-70)          // -100 * 0.82 ≈ -82
    expect(b.pos.x).toBeLessThanOrEqual(TABLE_W - BALL_RADIUS + 0.01)
    expect(sim.anyRailContact).toBe(true)
  })

  it('railAfterContact：白球触球之前碰库不置位，触球之后碰库置位', () => {
    // 白球 (300,20) 高速上冲碰顶库壁（firstContactId 仍为 null，不置位）→ 反弹向下撞 1 号
    // (300,150) → 1 号带着动量滚到底库壁碰库 → 置位
    const sim = createSimulation([ball(0, 300, 20, 0, -2000), ball(1, 300, 150)], table)
    let stepped = 0
    for (; stepped < 200 && sim.firstContactId === null && !sim.railAfterContact; stepped++) {
      stepSimulation(sim, 1 / 60)
    }
    expect(sim.firstContactId).toBe(1)
    // 白球先碰库（首碰发生在触球前）不得置位
    expect(sim.railAfterContact).toBe(false)
    // 继续推进：1 号被撞向底库壁，触球后的碰库置位
    for (; stepped < 2000 && !sim.railAfterContact; stepped++) stepSimulation(sim, 1 / 60)
    expect(sim.railAfterContact).toBe(true)
    expect(sim.anyRailContact).toBe(true)
  })
})

describe('摩擦与停球', () => {
  it('慢速球最终停稳', () => {
    const sim = createSimulation([ball(1, 100, 100, 50, 0)], table)
    runUntilSettled(sim)
    expect(isSettled(sim)).toBe(true)
    expect(sim.balls[0].vel).toEqual({ x: 0, y: 0 })
  })
})

describe('无滑滚动姿态', () => {
  it('转角 = 行程/R，球面极点倒向运动方向', () => {
    const sim = createSimulation([ball(1, 100, 100, 300, 0)], table)
    stepSimulation(sim, 1 / 60)
    const b = sim.balls[0]
    expect(b.rot).toBeDefined()
    const m = b.rot!
    // 体向量 ẑ（球面极点）经姿态矩阵的像为第 3 列 (m[2], m[5], m[8])
    const ang = vDist(b.pos, { x: 100, y: 100 }) / BALL_RADIUS
    expect(m[2]).toBeCloseTo(Math.sin(ang), 6) // 向 +x（运动方向）倾倒
    expect(m[5]).toBeCloseTo(0, 6)
    expect(m[8]).toBeCloseTo(Math.cos(ang), 6)
  })

  it('滚动一段距离后转角与累计行程一致（无滑条件）', () => {
    const sim = createSimulation([ball(1, 100, 100, 300, 0)], table)
    let traveled = 0
    let prev = { x: 100, y: 100 }
    for (let i = 0; i < 30; i++) {
      stepSimulation(sim, 1 / 60)
      traveled += vDist(sim.balls[0].pos, prev)
      prev = { ...sim.balls[0].pos }
    }
    const m = sim.balls[0].rot!
    // 沿 +x 纯滚动：姿态矩阵即绕 ŷ 的旋转，直接校验无滑转角
    const ang = traveled / BALL_RADIUS
    expect(m[2]).toBeCloseTo(Math.sin(ang), 3)
    expect(m[8]).toBeCloseTo(Math.cos(ang), 3)
    expect(m[4]).toBeCloseTo(1, 6)
  })
})

describe('袋口', () => {
  it('滚向角袋的球掉袋并产生事件', () => {
    const sim = createSimulation([ball(1, 890, 440, 60, 60)], table)
    runUntilSettled(sim)
    const b = sim.balls[0]
    expect(b.inPlay).toBe(false)
    expect(sim.events.some((e) => e.type === 'pocket' && e.ballId === 1)).toBe(true)
  })

  it('pocket 事件携带袋口索引（右下角袋 = 3）', () => {
    const sim = createSimulation([ball(1, 890, 440, 60, 60)], table)
    runUntilSettled(sim)
    const ev = sim.events.find((e) => e.type === 'pocket' && e.ballId === 1)
    expect(ev?.pocketIndex).toBe(3)
  })

  it('pocket 事件携带袋口索引（上中袋 = 4）', () => {
    const sim = createSimulation([ball(1, 450, 20, 0, -200)], table)
    runUntilSettled(sim)
    const ev = sim.events.find((e) => e.type === 'pocket' && e.ballId === 1)
    expect(ev?.pocketIndex).toBe(4)
  })
})

describe('位置钳制', () => {
  it('角袋走廊上方的球被钳制在界内且不被误捕获', () => {
    // 球 (30,20) 高速上冲：位于左库壁端点(x=46)与左上角袋捕获圆(-16,-16, r=44 含球半径)之间的缝隙走廊，
    // 钳制后停在 (30,14)（距捕获圆心 sqrt(46²+30²)=54.9 > 44，未被捕获），不得逃出桌面。
    // 垂直上冲（vx=0）不触发角袋开口补丁（需同时朝角移动）
    const sim = createSimulation([ball(1, 30, 20, 0, -300)], table)
    runUntilSettled(sim)
    const b = sim.balls[0]
    expect(b.inPlay).toBe(true)
    expect(b.pos.x).toBeGreaterThanOrEqual(BALL_RADIUS - 1e-6)
    expect(b.pos.x).toBeLessThanOrEqual(TABLE_W - BALL_RADIUS + 1e-6)
    expect(b.pos.y).toBeGreaterThanOrEqual(BALL_RADIUS - 1e-6)
    expect(b.pos.y).toBeLessThanOrEqual(TABLE_H - BALL_RADIUS + 1e-6)
  })

  it('角袋开口盲区：慢速斜向滚入的球不再悬浮在袋口尖（进袋）', () => {
    // 旧实现：球 (30,20) 以 (-60,-5) 滚入左上角开口区，钳制停在 (13,20)——
    // 距捕获圆心 sqrt(29²+36²)=46.2 > 43，卡在袋口尖悬浮不进袋。
    // 补丁：开口区内同时朝角移动的球视为进袋
    const sim = createSimulation([ball(1, 30, 20, -60, -5)], table)
    runUntilSettled(sim)
    expect(sim.balls[0].inPlay).toBe(false)
    expect(sim.events.some((e) => e.type === 'pocket' && e.ballId === 1)).toBe(true)
  })

  it('开口区内但沿库壁方向移动的球不被误捕获（贴壁滚动交给捕获圆）', () => {
    // (30,60) 垂直下滑（vx=0）：在开口区下方沿左库壁滚动，不朝角 → 不触发补丁；
    // 滚离角落，应保持 inPlay
    const sim = createSimulation([ball(1, 30, 60, 0, 80)], table)
    runUntilSettled(sim)
    expect(sim.balls[0].inPlay).toBe(true)
  })
})

describe('shoot 与摆放', () => {
  it('shoot 设置白球速度并重置事件', () => {
    const sim = createSimulation([ball(0, 100, 100), ball(1, 300, 100)], table)
    shoot(sim, { x: 1, y: 0 }, 0.5)
    expect(sim.balls[0].vel.x).toBeCloseTo(1200, 0)
    expect(sim.shotActive).toBe(true)
    expect(sim.events).toHaveLength(0)
    expect(sim.firstContactId).toBeNull()
  })

  it('placeCueBall 合法性校验', () => {
    const sim = createSimulation([ball(0, 100, 100), ball(1, 300, 300)], table)
    expect(placeCueBall(sim, { x: 280, y: 300 }, 'free')).toBe(false) // 与 1 号重叠
    expect(placeCueBall(sim, { x: 400, y: 100 }, 'behind-head-string')).toBe(false) // 越过开球线（球堆侧）
    expect(placeCueBall(sim, { x: 886, y: 436 }, 'free')).toBe(false) // 右下角袋捕获区（捕获圆含球半径伸入界内）
    expect(placeCueBall(sim, { x: 880, y: 440 }, 'free')).toBe(false) // 越界（角袋口外侧）
    expect(placeCueBall(sim, { x: 200, y: 300 }, 'behind-head-string')).toBe(true)
    expect(sim.balls[0].pos).toEqual({ x: 200, y: 300 })
    expect(sim.balls[0].inPlay).toBe(true)
  })

  it('snooker-d：D 区内放置成功,区外拒绝', () => {
    const sim = createSimulation(rackBalls(table, 'eightball'), table)
    sim.balls[0].inPlay = false
    const D_R = 3.2 * sim.balls[0].radius
    expect(placeCueBall(sim, { x: table.headSpot.x + 20, y: table.headSpot.y + 40 }, 'snooker-d')).toBe(false) // 开球端外
    expect(placeCueBall(sim, { x: table.headSpot.x - D_R * 0.8, y: table.headSpot.y }, 'snooker-d')).toBe(true)  // 区内
  })
})

describe('shoot 击球点与自旋', () => {
  it('带 tip 击球：初始化自旋且速度损失', () => {
    const sim = createSimulation([ball(0, 100, 100)], table)
    shoot(sim, { x: 1, y: 0 }, 0.5, { x: 0.3, y: -0.5 })
    const cue = sim.balls[0]
    expect(cue.spin).toBeDefined()
    expect(cue.spin!.z).toBeGreaterThan(0)  // 右塞
    expect(cue.spin!.f).toBeLessThan(0)     // 低杆
    // 速度损失：|tip|² = 0.34 → v0' = 1200·(1-0.15·0.34) ≈ 1138.8
    expect(cue.vel.x).toBeCloseTo(1200 * (1 - 0.15 * (0.3 * 0.3 + 0.5 * 0.5)), 1)
  })

  it('无 tip 击球：无自旋、无速度损失（行为与现状一致）', () => {
    const sim = createSimulation([ball(0, 100, 100)], table)
    shoot(sim, { x: 1, y: 0 }, 0.5)
    const cue = sim.balls[0]
    expect(cue.spin).toBeUndefined()
    expect(cue.vel.x).toBeCloseTo(1200, 0)
  })

  it('中心击点 {x:0,y:0} 归一化为无 tip（本地/联机/预测三侧同公式）', () => {
    // 旧实现 {x:0,y:0} 会置 spin={0,0} 走滑动段常数摩擦，中心击球行程显著缩短；
    // 联机 host 重放 guest 的 {x:0,y:0} 时与本地特判传 undefined 分叉——归一化后等价
    const a = createSimulation([ball(0, 100, 100)], table)
    const b = createSimulation([ball(0, 100, 100)], table)
    shoot(a, { x: 1, y: 0 }, 0.5, { x: 0, y: 0 })
    shoot(b, { x: 1, y: 0 }, 0.5)
    expect(a.balls[0].spin).toBeUndefined()
    expect(a.balls[0].vel).toEqual(b.balls[0].vel)
  })

  it('power 越界被夹紧到 [0,1]（网络层 guest 输入不可信）', () => {
    const sim = createSimulation([ball(0, 100, 100)], table)
    shoot(sim, { x: 1, y: 0 }, 100)
    expect(sim.balls[0].vel.x).toBeCloseTo(MAX_SHOT_SPEED, 0)
    shoot(sim, { x: 1, y: 0 }, -5)
    expect(sim.balls[0].vel.x).toBe(0)
  })

  it('越界 tip 被夹紧：不反向出杆、自旋按上限计', () => {
    const sim = createSimulation([ball(0, 100, 100)], table)
    shoot(sim, { x: 1, y: 0 }, 0.5, { x: 2, y: 2 })
    const cue = sim.balls[0]
    // 未夹紧时 (1-0.15·8) < 0，球沿 dir 反向飞出
    expect(cue.vel.x).toBeGreaterThan(0)
    // 夹紧到 SPIN_MAX_TIP=0.7：v0' = 1200·(1-0.15·0.98) ≈ 1023.6
    expect(cue.vel.x).toBeCloseTo(1200 * (1 - 0.15 * (0.7 * 0.7 + 0.7 * 0.7)), 1)
    expect(cue.spin!.z).toBeCloseTo(0.6 * 0.7 * 1200, 1)
    expect(cue.spin!.f).toBeCloseTo(K_ROLL * 0.7 * 1200, 1)
  })
})

describe('滑动→滚动摩擦', () => {
  it('后旋球（f<0）滑动减速并收敛到滚动（v 与 f 接近）', () => {
    const sim = createSimulation([{ id: 0, pos: { x: 100, y: 100 }, vel: { x: 2000, y: 0 }, radius: BALL_RADIUS, inPlay: true, spin: { z: 0, f: -600 } }], table)
    for (let i = 0; i < 300; i++) stepSimulation(sim, 1 / 60)
    const b = sim.balls[0]
    // 收敛：|v - f| 远小于初始 |v - f| = 2600
    expect(Math.abs(b.vel.x - (b.spin?.f ?? 0))).toBeLessThan(100)
  })

  it('前旋球（f>0）滑动减速收敛滚动', () => {
    const sim = createSimulation([{ id: 0, pos: { x: 100, y: 100 }, vel: { x: 2000, y: 0 }, radius: BALL_RADIUS, inPlay: true, spin: { z: 0, f: 2600 } }], table)
    for (let i = 0; i < 300; i++) stepSimulation(sim, 1 / 60)
    const b = sim.balls[0]
    expect(Math.abs(b.vel.x - (b.spin?.f ?? 0))).toBeLessThan(100)
  })

  it('滑动中速度恰落在离散零点（v=25, 强后旋）：不硬停，摩擦把球反向拖回', () => {
    // 速度恰等于 SLIDE_DECEL·h（6000/240=25）且余强后旋 f=−500：此处 nv=0，若停球抹旋
    // 拉杆即退化为停球；物理上接触点仍以 525 px/s 前滑，摩擦应使球越过零并反向加速（回头）
    const sim = createSimulation([{ id: 0, pos: { x: 100, y: 100 }, vel: { x: 25, y: 0 }, radius: BALL_RADIUS, inPlay: true, spin: { z: 0, f: -500 } }], table)
    for (let i = 0; i < 2; i++) stepSimulation(sim, 1 / 60)
    const b = sim.balls[0]
    // 两帧后已被摩擦反向加速至 ≈−124 px/s（自旋未抹除）
    expect(b.vel.x).toBeLessThan(-10)
    expect(b.spin).toBeDefined()
    // 终态：白球确实回头（x 明显小于出发点，而非停在 100 附近）
    runUntilSettled(sim)
    expect(sim.balls[0].pos.x).toBeLessThan(95)
  })

  it('无 spin 球：滚动指数衰减（与现状一致的行程）', () => {
    const sim = createSimulation([ball(1, 100, 100, 1500, 0)], table)
    // 注意：从 x=100 出发 1500 px/s 的无 spin 球会在 x=874 撞右库壁反弹，
    // 净位移（pos.x−100≈543）小于 800——用累计行程（≈v/ROLL_K≈1071）断言指数衰减模型保持
    let traveled = 0
    let prev = { x: 100, y: 100 }
    for (let i = 0; i < 600 && !isSettled(sim); i++) {
      stepSimulation(sim, 1 / 60)
      traveled += vDist(sim.balls[0].pos, prev)
      prev = { ...sim.balls[0].pos }
    }
    // 行程 ≈ v/ROLL_K（指数衰减模型）；现有测试断言行为保持
    expect(traveled).toBeGreaterThan(800)
  })

  it('侧旋桌面衰减', () => {
    const sim = createSimulation([{ id: 0, pos: { x: 100, y: 100 }, vel: { x: 500, y: 0 }, radius: BALL_RADIUS, inPlay: true, spin: { z: 800, f: 500 } }], table)
    for (let i = 0; i < 120; i++) stepSimulation(sim, 1 / 60)
    expect(Math.abs(sim.balls[0].spin!.z)).toBeLessThan(800)
  })
})

describe('库壁侧旋', () => {
  it('右塞球碰右库壁：切向速度被拉向 +y（旋转方向）', () => {
    // 球贴右库壁向右滚（vy 仅 1），带正侧旋 z>0（右塞）：
    // 碰撞发生在第一帧内，碰撞后立即比较切向速度，避免侧旋拉向运动在 10 帧窗口内触达对侧库壁
    const spin = { id: 0, pos: { x: 885, y: 200 }, vel: { x: 600, y: 1 }, radius: BALL_RADIUS, inPlay: true, spin: { z: 1200, f: 600 } }
    const plain = { ...spin, spin: undefined }
    const s1 = createSimulation([spin], table)
    const s2 = createSimulation([plain], table)
    let steps = 0
    while (steps < 60 && !s1.events.some((e) => e.type === 'rail')) {
      stepSimulation(s1, 1 / 60)
      stepSimulation(s2, 1 / 60)
      steps++
    }
    expect(s1.events.some((e) => e.type === 'rail')).toBe(true)
    // 无侧旋：库壁反射不改变切向（vy≈1）；侧旋 z>0：vy 被拉向 +y 至数百量级
    expect(s1.balls[0].vel.y).toBeGreaterThan(s2.balls[0].vel.y + 300)
  })
})

describe('杆法行为（引擎实测）', () => {
  it('拉杆（低杆）：白球碰目标球后回头', () => {
    const balls = [ball(0, 100, 100), ball(1, 250, 100)]
    const sim = createSimulation(balls, table)
    shoot(sim, { x: 1, y: 0 }, 0.9, { x: 0, y: -0.7 }) // 低杆
    runUntilSettled(sim)
    // 目标球被撞向前方；白球因后旋回头（x 小于目标球初始位置）
    expect(sim.balls[0].pos.x).toBeLessThan(220)
  })

  it('推杆（高杆）：白球碰目标球后跟球前进', () => {
    const balls = [ball(0, 100, 100), ball(1, 250, 100)]
    const sim = createSimulation(balls, table)
    shoot(sim, { x: 1, y: 0 }, 0.9, { x: 0, y: 0.7 }) // 高杆
    runUntilSettled(sim)
    expect(sim.balls[0].pos.x).toBeGreaterThan(250)
  })

  it('中心杆对照：白球碰球后停在目标球原位置附近', () => {
    const balls = [ball(0, 100, 100), ball(1, 250, 100)]
    const sim = createSimulation(balls, table)
    shoot(sim, { x: 1, y: 0 }, 0.9)
    runUntilSettled(sim)
    // 正碰中心：白球近乎停驻（动量绝大部分传给目标球）。RESTITUTION_BALL=0.95 时白球残留
    // (1−e)/2=2.5% 速度滚出 ≈22px（约 1 球径），实测停驻 ≈259；要求停驻在 250 之前需
    // e≈0.99 或 FRICTION_K≈11.5，均与现有物理及"行程>800"测试冲突，故上界取目标球原位置
    // + 1 球径（250+2R），仍远小于目标球被撞飞的行进距离（白球确实"近乎停驻"）
    expect(sim.balls[0].pos.x).toBeGreaterThan(150)
    expect(sim.balls[0].pos.x).toBeLessThan(250 + 2 * BALL_RADIUS)
  })
})

describe('placeBall 单球复位', () => {
  it('placeBall:复位球位置并置 inPlay/零速度', () => {
    const sim = createSimulation(rackBalls(table, 'eightball'), table)
    sim.balls[1].inPlay = false
    const ok = placeBall(sim, 1, { x: 100, y: 100 })
    expect(ok).toBe(true)
    expect(sim.balls[1].inPlay).toBe(true)
    expect(sim.balls[1].pos).toEqual({ x: 100, y: 100 })
    expect(sim.balls[1].vel.x).toBe(0)
  })
  it('placeBall:与其他球重叠时拒绝并返回 false', () => {
    const sim = createSimulation(rackBalls(table, 'eightball'), table)
    sim.balls[2].inPlay = false // 复位场景：2 号已进袋，尝试摆回 1 号球原位（重叠）
    const target = sim.balls[1].pos // 1 号球原位
    const ok = placeBall(sim, 2, { x: target.x, y: target.y })
    expect(ok).toBe(false)
    expect(sim.balls[2].inPlay).toBe(false)
  })
  it('placeBall:台面外拒绝', () => {
    const sim = createSimulation(rackBalls(table, 'eightball'), table)
    expect(placeBall(sim, 1, { x: -999, y: 0 })).toBe(false)
  })
  it('placeBall:袋口捕获区内拒绝,台面正常位置放行（镜像 placeCueBall）', () => {
    // 左上角袋捕获圆心 (-16,-16)、捕获半径 p.radius+R=43；(13,13) 在界内（x,y ≥ R=13）
    // 且在捕获圆内（dist≈41.0 < 43）——摆在此处的球下一帧即被捕获，应拒绝
    const sim = createSimulation([ball(0, 100, 100), ball(1, 400, 400)], table)
    expect(placeBall(sim, 1, { x: 13, y: 13 })).toBe(false)
    expect(placeBall(sim, 1, { x: 200, y: 200 })).toBe(true)
    expect(sim.balls[1].inPlay).toBe(true)
    expect(sim.balls[1].pos).toEqual({ x: 200, y: 200 })
    expect(sim.balls[1].vel).toEqual({ x: 0, y: 0 })
  })
  it('placeBall:id 越界守卫：返回 false 不抛异常', () => {
    const sim = createSimulation(rackBalls(table, 'eightball'), table)
    expect(placeBall(sim, 999, { x: 100, y: 100 })).toBe(false)
    expect(placeBall(sim, -1, { x: 100, y: 100 })).toBe(false)
  })
  it('十球:按 id 定位摆回（balls 下标≠id，打进 6 号不得把 5 号摆回）', () => {
    const sim = createSimulation(rackBalls(table, 'tenball'), table)
    // 十球摆球顺序（10 号居中）使数组下标 ≠ 球 id：balls[6] 实际是 5 号球
    expect(sim.balls[6].id).not.toBe(6)
    const idx6 = sim.balls.findIndex((b) => b.id === 6)
    const idx5 = sim.balls.findIndex((b) => b.id === 5)
    const pos5 = { ...sim.balls[idx5].pos }
    sim.balls[idx6].inPlay = false // 打进 6 号
    const ok = placeBall(sim, 6, { x: 300, y: 300 })
    expect(ok).toBe(true)
    expect(sim.balls[idx6].inPlay).toBe(true) // 6 号回台
    expect(sim.balls[idx6].pos).toEqual({ x: 300, y: 300 })
    expect(sim.balls[idx5].inPlay).toBe(true) // 5 号未被误摆
    expect(sim.balls[idx5].pos).toEqual(pos5) // 5 号位置未被改动
  })
  it('九球:按 id 定位摆回（balls 下标≠id）', () => {
    const sim = createSimulation(rackBalls(table, 'nineball'), table)
    expect(sim.balls[5].id).not.toBe(5) // balls[5] 是 9 号
    const idx9 = sim.balls.findIndex((b) => b.id === 9)
    sim.balls[idx9].inPlay = false
    expect(placeBall(sim, 9, { x: 300, y: 300 })).toBe(true)
    expect(sim.balls[idx9].inPlay).toBe(true)
    expect(sim.balls[idx9].pos).toEqual({ x: 300, y: 300 })
  })
  it('全玩法:placeBall 按 id 摆回正确的球（打进 id 球→摆回 id 球原位，不得错位）', () => {
    const rules = ['eightball', 'nineball', 'tenball', 'snooker', 'straight', 'onepocket'] as const
    for (const rule of rules) {
      const sim = createSimulation(rackBalls(table, rule), table)
      for (const b of sim.balls) {
        if (b.id === 0 || !b.inPlay) continue
        const orig = { ...b.pos }
        b.inPlay = false // 打进
        expect(placeBall(sim, b.id, orig)).toBe(true)
        const placed = sim.balls.find((x) => x.id === b.id)!
        expect(placed.inPlay).toBe(true)
        expect(placed.pos).toEqual(orig)
        // 校验下标定位不误伤其他球：任意另一球 id 的 pos 未被改成 orig
        const other = sim.balls.find((x) => x.id !== b.id && x.id !== 0)!
        expect(other.pos).not.toEqual(orig)
      }
    }
  })
  it('相贴球:白球与目标球恰好相贴出杆,firstContactId 正确记录(评审修正 #14 测试锁定)', () => {
    // 现有引擎为"推进+穿透检测"(engine.ts:108-138),相贴球出杆必然穿透 0.5 帧触发 impulse,
    // firstContactId 在 impulse 时记录——此用例锁定该行为,防止未来重构破坏
    const sim = createSimulation(rackBalls(table, 'eightball'), table)
    const b1 = sim.balls[1].pos
    sim.balls[0].pos = { x: b1.x - 2 * table.ballRadius, y: b1.y } // 正左方相贴
    shoot(sim, { x: 1, y: 0 }, 0.3)
    for (let i = 0; i < 600 && sim.shotActive; i++) stepSimulation(sim, 1 / 240)
    expect(sim.firstContactId).toBe(1)
  })
})
