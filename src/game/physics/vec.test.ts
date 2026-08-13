import { describe, expect, it } from 'vitest'
import {
  vAdd, vClamp, vCross, vDist, vDot, vLen, vNorm, vPerp, vReflect, vRotate, vScale, vSub,
  raySegmentIntersect, rayCircleHit, closestPointOnSegment
} from './vec'

describe('vec 基础运算', () => {
  it('加减缩放', () => {
    expect(vAdd({ x: 1, y: 2 }, { x: 3, y: 4 })).toEqual({ x: 4, y: 6 })
    expect(vSub({ x: 1, y: 2 }, { x: 3, y: 4 })).toEqual({ x: -2, y: -2 })
    expect(vScale({ x: 2, y: -1 }, 3)).toEqual({ x: 6, y: -3 })
  })

  it('点积叉积', () => {
    expect(vDot({ x: 1, y: 2 }, { x: 3, y: 4 })).toBe(11)
    expect(vCross({ x: 1, y: 0 }, { x: 0, y: 1 })).toBe(1)
  })

  it('长度与归一化（零向量安全）', () => {
    expect(vLen({ x: 3, y: 4 })).toBe(5)
    expect(vDist({ x: 0, y: 0 }, { x: 3, y: 4 })).toBe(5)
    expect(vClamp(5, 0, 3)).toBe(3)
    expect(vNorm({ x: 0, y: 0 })).toEqual({ x: 0, y: 0 })
    const n = vNorm({ x: 3, y: 4 })
    expect(n.x).toBeCloseTo(0.6, 9)
    expect(n.y).toBeCloseTo(0.8, 9)
  })
})

describe('vec 反射与旋转', () => {
  it('法线反射：向上墙反射 y 分量', () => {
    const r = vReflect({ x: 1, y: -1 }, { x: 0, y: -1 }) // n=(0,-1) 向上法线
    expect(r.x).toBeCloseTo(1, 9)
    expect(r.y).toBeCloseTo(1, 9)
  })

  it('旋转 90° 与垂直', () => {
    const r = vRotate({ x: 1, y: 0 }, Math.PI / 2)
    expect(r.x).toBeCloseTo(0, 9)
    expect(r.y).toBeCloseTo(1, 9)
    expect(vPerp({ x: 1, y: 0 })).toEqual({ x: 0, y: 1 })
  })
})

describe('raySegmentIntersect', () => {
  it('射线与竖直线段相交', () => {
    const t = raySegmentIntersect({ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 2, y: -1 }, { x: 2, y: 1 })
    expect(t).toBeCloseTo(2, 9)
  })

  it('平行返回 null', () => {
    expect(raySegmentIntersect({ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 0, y: 1 }, { x: 5, y: 1 })).toBeNull()
  })

  it('交点在线段外返回 null', () => {
    expect(raySegmentIntersect({ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 2, y: 1 }, { x: 2, y: 3 })).toBeNull()
  })

  it('交点在射线后方返回 null', () => {
    expect(raySegmentIntersect({ x: 10, y: 0 }, { x: 1, y: 0 }, { x: 2, y: -1 }, { x: 2, y: 1 })).toBeNull()
  })
})

describe('rayCircleHit 与 closestPointOnSegment', () => {
  it('射线穿圆返回最近交点', () => {
    const t = rayCircleHit({ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 5, y: 0 }, 2)
    expect(t).toBeCloseTo(3, 9)
  })

  it('射线不穿圆返回 null', () => {
    expect(rayCircleHit({ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 5, y: 5 }, 2)).toBeNull()
  })

  it('起点在圆内朝外返回出口交点', () => {
    expect(rayCircleHit({ x: 1, y: 0 }, { x: 1, y: 0 }, { x: 0, y: 0 }, 2)).toBeCloseTo(1, 9)
    expect(rayCircleHit({ x: 1, y: 0 }, { x: -1, y: 0 }, { x: 0, y: 0 }, 2)).toBeCloseTo(3, 9)
  })

  it('起点在圆外背向圆返回 null', () => {
    expect(rayCircleHit({ x: 5, y: 0 }, { x: 1, y: 0 }, { x: 0, y: 0 }, 2)).toBeNull()
  })

  it('线段最近点', () => {
    const q = closestPointOnSegment({ x: 5, y: 10 }, { x: 0, y: 0 }, { x: 10, y: 0 })
    expect(q).toEqual({ x: 5, y: 0 })
  })
})
