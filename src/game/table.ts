import { BALL_RADIUS, CORNER_POCKET_R, SIDE_POCKET_R, TABLE_H, TABLE_W } from './physics/constants'
import type { Ball } from './types'
import type { Vec2 } from './physics/vec'
import type { Rule } from './rules/types'

export interface Rail { a: Vec2; b: Vec2 }
export interface Pocket { pos: Vec2; radius: number }

export interface TableGeom {
  bounds: { x: number; y: number; w: number; h: number }
  rails: Rail[]
  pockets: Pocket[]
  ballRadius: number
  headSpot: Vec2
  footSpot: Vec2
  headString: number
}

export const CORNER_JAW = 46   // 角袋库壁开口（沿库壁从角点算起）
const SIDE_JAW = 36     // 中袋库壁开口
const POCKET_OFFSET = 16 // 角袋心外扩量

export function createTable(): TableGeom {
  const W = TABLE_W
  const H = TABLE_H
  const pockets: Pocket[] = [
    { pos: { x: -POCKET_OFFSET, y: -POCKET_OFFSET }, radius: CORNER_POCKET_R },
    { pos: { x: W + POCKET_OFFSET, y: -POCKET_OFFSET }, radius: CORNER_POCKET_R },
    { pos: { x: -POCKET_OFFSET, y: H + POCKET_OFFSET }, radius: CORNER_POCKET_R },
    { pos: { x: W + POCKET_OFFSET, y: H + POCKET_OFFSET }, radius: CORNER_POCKET_R },
    { pos: { x: W / 2, y: -POCKET_OFFSET }, radius: SIDE_POCKET_R },
    { pos: { x: W / 2, y: H + POCKET_OFFSET }, radius: SIDE_POCKET_R }
  ]
  const rails: Rail[] = [
    // 顶、底（长边，被中袋分成两段，角袋开口）
    { a: { x: CORNER_JAW, y: 0 }, b: { x: W / 2 - SIDE_JAW / 2, y: 0 } },
    { a: { x: W / 2 + SIDE_JAW / 2, y: 0 }, b: { x: W - CORNER_JAW, y: 0 } },
    { a: { x: CORNER_JAW, y: H }, b: { x: W / 2 - SIDE_JAW / 2, y: H } },
    { a: { x: W / 2 + SIDE_JAW / 2, y: H }, b: { x: W - CORNER_JAW, y: H } },
    // 左、右（短边，无中袋，整段，角袋开口）
    { a: { x: 0, y: CORNER_JAW }, b: { x: 0, y: H - CORNER_JAW } },
    { a: { x: W, y: CORNER_JAW }, b: { x: W, y: H - CORNER_JAW } }
  ]
  return {
    bounds: { x: 0, y: 0, w: W, h: H },
    rails,
    pockets,
    ballRadius: BALL_RADIUS,
    // 球桌横向：球堆在右侧（footSpot），开球端在左侧（headSpot/headString 沿 x）
    footSpot: { x: (3 * W) / 4, y: H / 2 },
    headSpot: { x: W / 4, y: H / 2 },
    headString: W / 4
  }
}

// foot 端（右侧）两角袋：右上、右下，对应 createTable pockets 数组下标。
// onepocket 模块引用它选择自己的袋口，禁止模块内硬编码袋口下标
export const FOOT_POCKET_INDICES = [1, 3] as const

// 摆球（按 rule 分派的多模式摆法）。
// 白球必须放在数组首位：engine 的 shoot/placeCueBall 与 GameCanvas 均以 balls[0] 作为白球

// 标准摆球：1 号顶点、8 号第三排居中、两底角一全色一花色（原排列两底角 11/15 同为花色球）
const RACK_ORDER: number[][] = [
  [1],
  [2, 3],
  [4, 8, 5],
  [6, 15, 9, 10],
  [11, 12, 13, 14, 7]
]

// 9 球菱形：行数 [1,2,3,2,1]，9 号在第三排（菱形中心）中间位
const NINEBALL_ORDER: number[][] = [
  [1],
  [2, 3],
  [4, 9, 5],
  [6, 7],
  [8]
]

// 10 球三角：4 排 [1,2,3,4]，10 号在第三排中间位（(row2, idx1)）
const TENBALL_ORDER: number[][] = [
  [1],
  [2, 3],
  [4, 10, 5],
  [6, 7, 8, 9]
]

// 斯诺克彩球点位（Ruling R7 按真实比例）：黄/绿/棕在开球线，蓝/粉/黑在中线；
// 黑球 818 紧贴红堆堆尾（球心距 26.2 = 2R），距库边 887-818 = 69px
const SN_POTS: Record<number, Vec2> = {
  16: { x: 225, y: 390 },   // 黄
  17: { x: 225, y: 60 },    // 绿
  18: { x: 225, y: 225 },   // 棕
  19: { x: 450, y: 225 },   // 蓝
  20: { x: 675, y: 225 },   // 粉
  21: { x: 818, y: 225 }    // 黑
}
// 红堆顶点 (701,225)：尖朝开球端、紧贴粉球（球心距 26.2 = 2R），5 排向顶库（x 增大）展开
const SN_RED_APEX_X = 701
// 白球初始位置：开球端 D 区（距棕球与 D 圆心均 35px < 3.2R≈41.6，无重叠）
const SN_CUE_POS: Vec2 = { x: 190, y: 225 }

// 逐排 y 展开的行坐标：第 i 排（c 球）以 apexY 为行中点沿 y 展开，行间沿 x 以 dy 步进
// （dir: 1 向顶库 +x、-1 向开球端 -x）。与既有八球公式同构：x = apexX + dir*i*dy，
// y = apexY - ((c-1)/2)*spacing + j*spacing（三角堆第 i 排 c=i+1 → 每排自身居中）
function rackPositions(apexX: number, apexY: number, rowCounts: number[], dir: 1 | -1): Vec2[] {
  const spacing = BALL_RADIUS * 2 + 0.2
  const dy = spacing * Math.sin(Math.PI / 3)
  const pts: Vec2[] = []
  rowCounts.forEach((c, i) => {
    for (let j = 0; j < c; j++) {
      pts.push({
        x: apexX + dir * i * dy,
        y: apexY - ((c - 1) / 2) * spacing + j * spacing
      })
    }
  })
  return pts
}

// 三角堆：count = 1,3,6,10,15 → 1..n 排（n(n+1)/2 = count）
function triangle(apexX: number, apexY: number, count: number, dir: 1 | -1 = 1): Vec2[] {
  const rows: number[] = []
  let n = 0
  while ((n * (n + 1)) / 2 < count) n++
  for (let i = 0; i < n; i++) rows.push(i + 1)
  return rackPositions(apexX, apexY, rows, dir)
}

// 白球 + 逐球拼装：位置与 ids 一一对应（ids 顺序即数组顺序）。
// 注意：九球/十球的摆球顺序（9 号/10 号居中排）会使数组下标 ≠ 球 id——
// 依赖 balls[id] 下标约定处必须改用 id 查找（见 engine.placeBall 的 find 定位）
function makeBalls(cuePos: Vec2, ids: number[], positions: Vec2[]): Ball[] {
  const balls: Ball[] = [
    { id: 0, pos: { ...cuePos }, vel: { x: 0, y: 0 }, radius: BALL_RADIUS, inPlay: true }
  ]
  ids.forEach((id, k) => {
    balls.push({
      id,
      pos: { ...positions[k] },
      vel: { x: 0, y: 0 },
      radius: BALL_RADIUS,
      inPlay: true
    })
  })
  return balls
}

export function rackBalls(table: TableGeom, rule: Rule): Ball[] {
  switch (rule) {
    case 'eightball': {
      // 球堆在右侧：从 footSpot 向右逐行延伸（1 号顶点在 footSpot、朝开球端），行内沿 y 展开
      const ids = RACK_ORDER.flat()
      return makeBalls(table.headSpot, ids, triangle(table.footSpot.x, table.footSpot.y, ids.length, 1))
    }
    case 'nineball': {
      const ids = NINEBALL_ORDER.flat()
      return makeBalls(
        table.headSpot,
        ids,
        rackPositions(table.footSpot.x, table.footSpot.y, NINEBALL_ORDER.map((r) => r.length), 1)
      )
    }
    case 'tenball': {
      const ids = TENBALL_ORDER.flat()
      return makeBalls(table.headSpot, ids, triangle(table.footSpot.x, table.footSpot.y, ids.length, 1))
    }
    case 'snooker': {
      // 红球 1-15 三角堆 + 彩球 16-21 定点位；白球 D 区初始位
      const colorIds = [16, 17, 18, 19, 20, 21]
      const ids = [...Array.from({ length: 15 }, (_, i) => i + 1), ...colorIds]
      const positions = [
        ...triangle(SN_RED_APEX_X, 225, 15, 1),
        ...colorIds.map((id) => SN_POTS[id])
      ]
      return makeBalls(SN_CUE_POS, ids, positions)
    }
    case 'straight':
    case 'onepocket': {
      // 标准 15 球三角（无 8 号居中要求，按号序逐排 1-15），白球在开球线后（headSpot）
      const ids = Array.from({ length: 15 }, (_, i) => i + 1)
      return makeBalls(table.headSpot, ids, triangle(table.footSpot.x, table.footSpot.y, 15, 1))
    }
  }
}
