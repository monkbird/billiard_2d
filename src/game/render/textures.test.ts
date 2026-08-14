import { describe, expect, it } from 'vitest'
import { BADGE_RAD, BAND_RAD, BALL_COLOR, TEX_H, TEX_W, buildBallTexture, fillBase, hexRgb, stampBadge } from './textures'
import { RULES } from '../rules'

// 采样工具：u/v ∈ [0,1]
function sample(t: { w: number; h: number; data: Uint8ClampedArray }, u: number, v: number): [number, number, number] {
  const i = (Math.round(v * (t.h - 1)) * t.w + Math.round(u * (t.w - 1))) * 4
  return [t.data[i], t.data[i + 1], t.data[i + 2]]
}

// 容差 20：覆盖 fillBase 的两极微暗（±6% ≈ ±15）与最近邻采样误差
const near = (a: [number, number, number], b: [number, number, number], tol = 20) => {
  expect(Math.abs(a[0] - b[0])).toBeLessThanOrEqual(tol)
  expect(Math.abs(a[1] - b[1])).toBeLessThanOrEqual(tol)
  expect(Math.abs(a[2] - b[2])).toBeLessThanOrEqual(tol)
}

// 外观 → 纹理：以八球规则的外观分发构造（fillBase/buildBallTexture 只消费外观对象，不感知规则）
const eight = (id: number) => RULES.eightball.ballStyle(id)

// 96×96 徽标平面图：中心白色圆片（半径 44），外圈黑
function badgeImage(): Uint8ClampedArray {
  const data = new Uint8ClampedArray(96 * 96 * 4).fill(255)
  for (let y = 0; y < 96; y++) {
    for (let x = 0; x < 96; x++) {
      const d = Math.hypot(x - 48, y - 48)
      if (d > 44) {
        const i = (y * 96 + x) * 4
        data[i] = 0; data[i + 1] = 0; data[i + 2] = 0; data[i + 3] = 255
      }
    }
  }
  return data
}

describe('fillBase 底色', () => {
  it('全色球整面为基色', () => {
    const t = fillBase(eight(1))
    near(sample(t, 0.5, 0.5), hexRgb(BALL_COLOR[1]))
    near(sample(t, 0.5, 0.2), hexRgb(BALL_COLOR[1])) // 极点附近也是基色
  })

  it('花色球白底 + 赤道色带', () => {
    const t = fillBase(eight(9))
    near(sample(t, 0.5, 0.5), hexRgb(BALL_COLOR[9])) // 赤道 = 色带
    const c = sample(t, 0.5, 0.1)
    expect(c[0]).toBeGreaterThan(230) // 极点附近 = 白底
    expect(c[1]).toBeGreaterThan(230)
  })

  it('8 号球为黑底', () => {
    const t = fillBase(eight(8))
    const c = sample(t, 0.3, 0.6)
    expect(c[0]).toBeLessThan(60)
    expect(c[1]).toBeLessThan(60)
    expect(c[2]).toBeLessThan(60)
  })

  it('色带半宽与定义一致', () => {
    const t = fillBase(eight(9))
    const inBand = sample(t, 0.5, (Math.PI / 2 - BAND_RAD / 2) / Math.PI)
    near(inBand, hexRgb(BALL_COLOR[9]))
    const outBand = sample(t, 0.5, (Math.PI / 2 - BAND_RAD * 1.5) / Math.PI)
    expect(outBand[0]).toBeGreaterThan(230)
  })
})

describe('stampBadge 徽标球冠', () => {
  it('球冠内为白底徽标（全白徽标图）', () => {
    const t = fillBase(eight(1))
    const badge = new Uint8ClampedArray(96 * 96 * 4).fill(255)
    stampBadge(t, badge, 96)
    const c = sample(t, 0.5, 0.02) // 极点中心
    expect(c[0]).toBeGreaterThan(240)
    expect(c[1]).toBeGreaterThan(240)
    expect(c[2]).toBeGreaterThan(240)
    // 球冠边缘外（lat = BADGE_RAD + 5 行）仍是基色
    const out = sample(t, 0.5, (BADGE_RAD + 0.09) / Math.PI)
    near(out, hexRgb(BALL_COLOR[1]))
  })

  it('球冠中心白、边缘黑（圆片半径映射正确）', () => {
    const t = fillBase(eight(1))
    stampBadge(t, badgeImage(), 96)
    const center = sample(t, 0.5, 0.01)
    expect(center[0]).toBeGreaterThan(240)
    const edge = sample(t, 0.5, (BADGE_RAD - 0.01) / Math.PI)
    expect(edge[0]).toBeLessThan(200)
  })

  it('背面球冠（-z 极点）同样映射徽标——双面数字', () => {
    const t = fillBase(eight(1))
    const badge = new Uint8ClampedArray(96 * 96 * 4).fill(255)
    stampBadge(t, badge, 96, true) // back 面
    const c = sample(t, 0.5, 1 - 0.02) // 背面极点（v→1）
    expect(c[0]).toBeGreaterThan(240)
    expect(c[1]).toBeGreaterThan(240)
    expect(c[2]).toBeGreaterThan(240)
    // 赤道带不受影响（仍是基色）
    const eq = sample(t, 0.5, 0.5)
    near(eq, hexRgb(BALL_COLOR[1]))
  })

  it('正面与背面球冠互不干扰', () => {
    const t = fillBase(eight(1))
    stampBadge(t, badgeImage(), 96, false)
    stampBadge(t, badgeImage(), 96, true)
    // 正面球冠（v≈0）白
    expect(sample(t, 0.5, 0.01)[0]).toBeGreaterThan(240)
    // 背面球冠（v≈1）白
    expect(sample(t, 0.5, 0.99)[0]).toBeGreaterThan(240)
    // 中纬度（0.35π 处）仍是基色
    const mid = sample(t, 0.5, 0.35)
    near(mid, hexRgb(BALL_COLOR[1]))
  })

  it('圆片外透明（alpha=0）时无黑晕：边缘过渡到底色', () => {
    const t = fillBase(eight(1))
    // 徽标图：中心白圆（alpha 255），圆片外透明（alpha 0、RGB 黑）——模拟 paintBadgeImage 的透明背景
    const badge = new Uint8ClampedArray(96 * 96 * 4)
    for (let y = 0; y < 96; y++) {
      for (let x = 0; x < 96; x++) {
        const d = Math.hypot(x - 48, y - 48)
        const i = (y * 96 + x) * 4
        if (d <= 44) {
          badge[i] = 255; badge[i + 1] = 255; badge[i + 2] = 255; badge[i + 3] = 255
        } else {
          badge[i + 3] = 0 // 透明黑
        }
      }
    }
    stampBadge(t, badge, 96)
    // 圆片边缘内侧：应为白（非黑晕）
    const edge = sample(t, 0.5, (BADGE_RAD - 0.08) / Math.PI)
    expect(edge[0]).toBeGreaterThan(200)
    expect(edge[1]).toBeGreaterThan(200)
    // 球冠边缘外：保持底色（alpha 混合后无透明黑污染）
    const out = sample(t, 0.5, (BADGE_RAD + 0.05) / Math.PI)
    near(out, hexRgb(BALL_COLOR[1]))
  })

  it('纹理尺寸正确', () => {
    const t = fillBase(eight(3))
    expect(t.w).toBe(TEX_W)
    expect(t.h).toBe(TEX_H)
    expect(t.data.length).toBe(TEX_W * TEX_H * 4)
  })
})

// Task 5 外观映射：外观对象由 RULES[rule].ballStyle(id) 分发（斯诺克分支随 Task 17 的
// snooker.ts 落地——红球纯红、彩球 SN_COLORS、全部无徽章），本层只消费外观对象
describe('外观映射与纹理键化', () => {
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
    // 无徽章：极点球冠仍为基色（旧实现会印白圆片数字）
    near(sample(t, 0.5, 0.02), [200, 32, 32])
  })
})
