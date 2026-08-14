import { describe, expect, it } from 'vitest'
import { adjustTip, tipLabel } from './tip'

describe('adjustTip', () => {
  it('W/S 调高低杆、A/D 调塞、X 重置', () => {
    expect(adjustTip({ x: 0, y: 0 }, 'w')).toEqual({ x: 0, y: 0.1 })
    expect(adjustTip({ x: 0, y: 0 }, 's')).toEqual({ x: 0, y: -0.1 })
    expect(adjustTip({ x: 0, y: 0 }, 'd')).toEqual({ x: 0.1, y: 0 })
    expect(adjustTip({ x: 0.3, y: 0.2 }, 'x')).toEqual({ x: 0, y: 0 })
  })

  it('clamp 到 ±0.7', () => {
    let t = { x: 0, y: 0 }
    for (let i = 0; i < 10; i++) t = adjustTip(t, 'w')
    expect(t.y).toBe(0.7)
    for (let i = 0; i < 10; i++) t = adjustTip(t, 'a')
    expect(t.x).toBe(-0.7)
  })

  it('组合杆法标签', () => {
    expect(tipLabel({ x: 0, y: 0 })).toBe('')
    expect(tipLabel({ x: 0, y: 0.1 })).toBe('高杆')
    expect(tipLabel({ x: 0, y: -0.1 })).toBe('低杆')
    expect(tipLabel({ x: 0.1, y: 0 })).toBe('右塞')
    expect(tipLabel({ x: -0.1, y: 0.1 })).toBe('高杆·左塞')
    expect(tipLabel({ x: 0.1, y: -0.1 })).toBe('低杆·右塞')
  })
})
