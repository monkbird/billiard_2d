// 程序化球面纹理生成：每球一张 equirectangular 展开图（经度→宽、纬度→高）。
// 纹理坐标约定：u = atan2(by,bx)/2π（u=0 对应体 +x），v = acos(bz)/π（v=0 对应体 +z 极点，
// 即徽标朝向观察者的方向）。渲染层按球面姿态矩阵逐像素采样。
// 徽标（白圆片+数字）以极点为中心画入球冠区域——数字是球面图案的一部分，
// 随姿态投影连续滚动，不存在平面贴花的"翘开/跳变/白区不包球"问题。
// 外观解耦：本模块只消费 BallAppearance 外观对象（基色/stripe/badge 均来自
// RULES[rule].ballStyle(id) 的分发结果），不感知具体规则/色表——斯诺克纯红与
// SN_COLORS 分支落在 snooker.ts 的 ballStyle（Task 17），纹理层无需规则分支。

import type { BallAppearance } from '../rules/types'

export const TEX_W = 512
export const TEX_H = 256
// 徽标球冠半角（弧度）：数字圆片在球面上覆盖约 1.1 rad ≈ 63° 直径（接近真实台球，
// 更大 = 数字在屏幕上更清晰）
export const BADGE_RAD = 0.55
// 花色赤道色带半宽（弧度）
export const BAND_RAD = 0.3

export const BALL_COLOR: Record<number, string> = {
  0: '#f6f4ec',
  1: '#f2c94c', 2: '#2d5fd0', 3: '#d63131', 4: '#7a3bd9',
  5: '#ef7a26', 6: '#2e9e3f', 7: '#a03a2e', 8: '#1c1e22',
  9: '#f2c94c', 10: '#2d5fd0', 11: '#d63131', 12: '#7a3bd9',
  13: '#ef7a26', 14: '#2e9e3f', 15: '#a03a2e'
}

export interface BallTexture { w: number; h: number; data: Uint8ClampedArray }

export function hexRgb(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}

function setPx(t: BallTexture, u: number, v: number, c: [number, number, number]): void {
  const i = (v * t.w + u) * 4
  t.data[i] = c[0]
  t.data[i + 1] = c[1]
  t.data[i + 2] = c[2]
  t.data[i + 3] = 255
}

// 底色 + 花色赤道色带（纯数组数据，无 DOM 依赖，可单测）。
// 基色/stripe 由外观对象决定（基色即 style.base，花色与否即 style.stripe）
export function fillBase(style: BallAppearance): BallTexture {
  const t: BallTexture = { w: TEX_W, h: TEX_H, data: new Uint8ClampedArray(TEX_W * TEX_H * 4) }
  const stripe = style.stripe === true
  const solid: [number, number, number] = style.base
  const white: [number, number, number] = [248, 245, 236]
  for (let v = 0; v < TEX_H; v++) {
    // 纬度 0..π（0=+z 极点）；两极微暗增强球体感
    const lat = (v / TEX_H) * Math.PI
    const shade = 1 - 0.06 * (Math.sin(lat) ** 2)
    // 花色：白底 + 赤道色带；全色：纯底色。色带羽化 2 行
    let c: [number, number, number]
    if (stripe && Math.abs(lat - Math.PI / 2) < BAND_RAD - 0.02) {
      c = style.base
    } else if (stripe && Math.abs(lat - Math.PI / 2) < BAND_RAD) {
      // 羽化：与白底线性过渡
      const k = (BAND_RAD - Math.abs(lat - Math.PI / 2)) / 0.02
      const b = style.base
      c = [
        Math.round(white[0] + (b[0] - white[0]) * k),
        Math.round(white[1] + (b[1] - white[1]) * k),
        Math.round(white[2] + (b[2] - white[2]) * k)
      ]
    } else {
      c = stripe ? white : solid
    }
    for (let u = 0; u < TEX_W; u++) {
      setPx(t, u, v, [
        Math.min(255, Math.round(c[0] * shade)),
        Math.min(255, Math.round(c[1] * shade)),
        Math.min(255, Math.round(c[2] * shade))
      ])
    }
  }
  return t
}

// 徽标平面图（白圆+数字，可含透明/抗锯齿）→ 方位等距投影映射进纹理极点球冠。
// badge 为平面图像素数据（RGBA）。平面坐标：px ∝ bx（体 x 向）、py ∝ by（体 y 向）——
// 投影渲染后数字正立朝观察者。双线性采样（高分辨率下避免最近邻锯齿）。纯数据映射，无 DOM 依赖。
// back=true 时映射到 -z 极点球冠（背面），数字在球背面朝向观察者时正立可见
export function stampBadge(t: BallTexture, badge: Uint8ClampedArray, badgeSize = 192, back = false): void {
  const half = badgeSize / 2
  for (let v = 0; v < TEX_H; v++) {
    const lat = (v / TEX_H) * Math.PI
    if (back) {
      if (lat < Math.PI - BADGE_RAD) continue // 只映射背面球冠（lat 接近 π）
    } else if (lat >= BADGE_RAD) {
      break // 正面球冠之外（lat 从 0 递增，直接退出）
    }
    const rho = ((back ? Math.PI - lat : lat) / BADGE_RAD) * half
    for (let u = 0; u < TEX_W; u++) {
      const phi = (u / TEX_W) * Math.PI * 2
      const fx = half + rho * Math.cos(phi)
      const fy = half + rho * Math.sin(phi)
      // 双线性采样徽标图（含 alpha）
      const x0 = Math.min(badgeSize - 1, Math.max(0, Math.floor(fx)))
      const y0 = Math.min(badgeSize - 1, Math.max(0, Math.floor(fy)))
      const x1 = Math.min(badgeSize - 1, x0 + 1)
      const y1 = Math.min(badgeSize - 1, y0 + 1)
      const tx = fx - Math.floor(fx)
      const ty = fy - Math.floor(fy)
      const i00 = (y0 * badgeSize + x0) * 4
      const i10 = (y0 * badgeSize + x1) * 4
      const i01 = (y1 * badgeSize + x0) * 4
      const i11 = (y1 * badgeSize + x1) * 4
      const w00 = (1 - tx) * (1 - ty)
      const w10 = tx * (1 - ty)
      const w01 = (1 - tx) * ty
      const w11 = tx * ty
      const cr = badge[i00] * w00 + badge[i10] * w10 + badge[i01] * w01 + badge[i11] * w11
      const cg = badge[i00 + 1] * w00 + badge[i10 + 1] * w10 + badge[i01 + 1] * w01 + badge[i11 + 1] * w11
      const cb = badge[i00 + 2] * w00 + badge[i10 + 2] * w10 + badge[i01 + 2] * w01 + badge[i11 + 2] * w11
      // alpha 前景/背景混合：徽标图圆片外是透明（RGB=0 黑），若直接取 RGB 会在圆片边缘
      // 混入透明黑形成黑晕圈——按 alpha 混合到纹理底色，边缘自然过渡
      const a = (badge[i00 + 3] * w00 + badge[i10 + 3] * w10 + badge[i01 + 3] * w01 + badge[i11 + 3] * w11) / 255
      const i = (v * t.w + u) * 4
      setPx(t, u, v, [
        cr * a + t.data[i] * (1 - a),
        cg * a + t.data[i + 1] * (1 - a),
        cb * a + t.data[i + 2] * (1 - a)
      ])
    }
  }
}

// 绘制徽标平面图（白圆+数字）→ ImageData。back=true 时数字做左右镜像（scale(-1,1)）：
// 从 -z 方向观察球时体 x 轴在观察者坐标系中反向（x→-x），y 轴不变——
// 镜像变换使背面数字在屏幕上的朝向与正面完全一致；旋转 180°（x、y 均反）会上下颠倒。
// 白圆片圆对称不受影响。仅浏览器环境可用
export function paintBadgeImage(id: number, size = 192, back = false): Uint8ClampedArray {
  const canvas = document.createElement('canvas')
  canvas.width = size
  canvas.height = size
  const ctx = canvas.getContext('2d')!
  ctx.fillStyle = '#ffffff'
  ctx.beginPath()
  ctx.arc(size / 2, size / 2, size / 2 - 4, 0, Math.PI * 2)
  ctx.fill()
  ctx.save()
  if (back) {
    ctx.translate(size / 2, 0)
    ctx.scale(-1, 1)
    ctx.translate(-size / 2, 0)
  }
  ctx.fillStyle = '#22242a'
  ctx.font = `900 ${Math.round(size * 0.62)}px Arial`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(String(id), size / 2, size / 2 + 4)
  ctx.restore()
  return ctx.getImageData(0, 0, size, size).data
}

// 完整纹理：底色 + 正反两面徽标（编号球，双面数字——滚动到背面仍可读）。
// 外观（基色/stripe/badge）由 style 决定：badge=false（如斯诺克纯色球）不印号码。
// DOM 依赖仅在此函数（浏览器首次渲染时调用一次）
export function buildBallTexture(style: BallAppearance, id: number): BallTexture {
  const t = fillBase(style)
  if (style.badge !== false && id !== 0) {
    stampBadge(t, paintBadgeImage(id))
    stampBadge(t, paintBadgeImage(id, 192, true), 192, true)
  }
  return t
}

// 屏幕光照因子表：按球内像素归一化坐标 (dx,dy)（单位半径）索引，
// 漫反射（中心亮、边缘暗）+ 左上高光 + 右下微阴影，与球面纹理相乘
export function buildLightTable(size: number): Float32Array {
  const table = new Float32Array(size * size)
  const half = size / 2
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = (x + 0.5 - half) / half
      const dy = (y + 0.5 - half) / half
      const r2 = dx * dx + dy * dy
      if (r2 > 1) {
        table[y * size + x] = 0
        continue
      }
      const nz = Math.sqrt(Math.max(0, 1 - r2)) // 朝观察者法线分量（lambertian）
      let f = 0.66 + 0.34 * nz
      // 高光：偏离左上 0.4 半径处的高斯亮斑
      const hx = dx + 0.38
      const hy = dy + 0.42
      f += 0.42 * Math.exp(-(hx * hx + hy * hy) * 4)
      // 底部微阴影
      f -= 0.08 * Math.max(0, dy)
      table[y * size + x] = f
    }
  }
  return table
}
