import { describe, expect, it } from 'vitest'
import { adjustTip, tipLabel, tipToSpin } from './tip'
import { K_ROLL, K_SIDE, K_TIP_LOSS, SPIN_MAX_TIP } from '../physics/constants'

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

describe('tipToSpin（引擎 shoot 与预测共用）', () => {
  it('无 tip：无自旋、v0 不减损', () => {
    expect(tipToSpin(undefined, 1200)).toEqual({ spin: undefined, v0: 1200 })
  })

  it('带 tip：自旋按未减损 v0、v0 含 K_TIP_LOSS 减损', () => {
    // 0.5 力满低杆：f = K_ROLL·(−0.7)·1200 = −840；v0' = 1200·(1−0.15·0.49) = 1111.8
    const r = tipToSpin({ x: 0, y: -0.7 }, 1200)
    expect(r.spin).toEqual({ z: 0, f: K_ROLL * -0.7 * 1200 })
    expect(r.spin!.z).toBeCloseTo(K_SIDE * 0 * 1200, 6)
    expect(r.spin!.f).toBeCloseTo(K_ROLL * -0.7 * 1200, 6)
    expect(r.v0).toBeCloseTo(1200 * (1 - K_TIP_LOSS * 0.49), 6)
  })

  it('越界 tip 被夹紧：与 shoot 历史行为一致', () => {
    const r = tipToSpin({ x: 2, y: 2 }, 1200)
    expect(r.spin!.z).toBeCloseTo(K_SIDE * SPIN_MAX_TIP * 1200, 6)
    expect(r.spin!.f).toBeCloseTo(K_ROLL * SPIN_MAX_TIP * 1200, 6)
    expect(r.v0).toBeGreaterThan(0) // 未夹紧时 (1−0.15·8) < 0，球会反向出杆
    expect(r.v0).toBeCloseTo(1200 * (1 - K_TIP_LOSS * 2 * SPIN_MAX_TIP * SPIN_MAX_TIP), 6)
  })
})
