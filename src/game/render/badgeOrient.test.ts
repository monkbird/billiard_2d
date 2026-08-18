import { describe, expect, it } from 'vitest'
import { fillBase, stampBadge } from './textures'
import type { BallTexture } from './textures'

const INV_2PI = 1 / (Math.PI * 2)

// 复刻修复后的 GameCanvas.drawBall 采样(无 DOM,纯数据)
function renderSample(tex: BallTexture, rx: number, ry: number, back = false): [number, number, number] {
  const nz = Math.sqrt(1 - rx * rx - ry * ry)
  // back=true:球绕竖直轴旋转 180°,观察者看到 -z 面,体 x 反向
  const bx = back ? -rx : rx
  const by = ry
  const bz = back ? -nz : nz
  const uf = (Math.atan2(by, bx) * INV_2PI + 1) * tex.w
  const vf = Math.acos(bz) / Math.PI * tex.h
  const u0 = Math.floor(uf) % tex.w
  const v0 = Math.min(Math.floor(vf), tex.h - 2)
  const i = (v0 * tex.w + u0) * 4
  return [tex.data[i], tex.data[i + 1], tex.data[i + 2]]
}

// 带红点的徽标图(左上角红点模拟数字顶部左侧)
function dotBadge(): Uint8ClampedArray {
  const size = 96
  const badge = new Uint8ClampedArray(size * size * 4).fill(0)
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const d = Math.hypot(x - size / 2, y - size / 2)
      if (d <= 44) {
        const i = (y * size + x) * 4
        badge[i] = 255; badge[i + 1] = 255; badge[i + 2] = 255; badge[i + 3] = 255
      }
    }
  }
  for (let y = 16; y < 26; y++) {
    for (let x = 16; x < 26; x++) {
      const i = (y * size + x) * 4
      badge[i] = 255; badge[i + 1] = 0; badge[i + 2] = 0; badge[i + 3] = 255
    }
  }
  return badge
}

// 左右镜像(模拟 paintBadgeImage back=true 的 scale(-1,1))
function mirrorX(src: Uint8ClampedArray, size: number): Uint8ClampedArray {
  const out = new Uint8ClampedArray(src)
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = (y * size + x) * 4
      const j = (y * size + (size - 1 - x)) * 4
      out[j] = src[i]; out[j + 1] = src[i + 1]; out[j + 2] = src[i + 2]; out[j + 3] = src[i + 3]
    }
  }
  return out
}

function scan(tex: BallTexture, back: boolean): [number, number] {
  const found: Array<[number, number]> = []
  for (let rx = -0.6; rx <= 0.6; rx += 0.025) {
    for (let ry = -0.6; ry <= 0.6; ry += 0.025) {
      if (rx * rx + ry * ry > 0.36 || rx * rx + ry * ry < 0.04) continue
      const c = renderSample(tex, rx, ry, back)
      if (c[0] > 200 && c[1] < 100) found.push([rx, ry])
    }
  }
  const cx = found.reduce((s, p) => s + p[0], 0) / Math.max(1, found.length)
  const cy = found.reduce((s, p) => s + p[1], 0) / Math.max(1, found.length)
  return [cx, cy]
}

describe('徽标朝向修复验证', () => {
  it('正面:徽标左上角(数字顶部)应落在屏幕左上', () => {
    const t = fillBase({ base: [255, 255, 255], stripe: false, badge: true })
    stampBadge(t, dotBadge(), 96)
    const [cx, cy] = scan(t, false)
    console.log(`正面红点落点: (${cx.toFixed(2)}, ${cy.toFixed(2)}) 期望 (-, -)`)
    expect(cx).toBeLessThan(0)
    expect(cy).toBeLessThan(0)
  })

  it('背面:镜像徽标经 180° 旋转视角后数字仍正立', () => {
    const t = fillBase({ base: [255, 255, 255], stripe: false, badge: true })
    stampBadge(t, mirrorX(dotBadge(), 96), 96, true)
    const [cx, cy] = scan(t, true)
    console.log(`背面红点落点: (${cx.toFixed(2)}, ${cy.toFixed(2)}) 期望 (-, -)`)
    expect(cx).toBeLessThan(0)
    expect(cy).toBeLessThan(0)
  })
})
