import { BALL_RADIUS, CORNER_POCKET_R, SIDE_POCKET_R, TABLE_H, TABLE_W } from './physics/constants'
import type { Ball } from './types'
import type { Vec2 } from './physics/vec'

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

// 标准摆球：1 号顶点、8 号第三排居中、两底角一全色一花色（原排列两底角 11/15 同为花色球）
const RACK_ORDER: number[][] = [
  [1],
  [2, 3],
  [4, 8, 5],
  [6, 15, 9, 10],
  [11, 12, 13, 14, 7]
]

export function rackBalls(table: TableGeom): Ball[] {
  const balls: Ball[] = []
  const spacing = BALL_RADIUS * 2 + 0.2
  const dy = spacing * Math.sin(Math.PI / 3)
  // 白球必须放在数组首位：engine 的 shoot/placeCueBall 与 GameCanvas 均以 balls[0] 作为白球
  balls.push({
    id: 0,
    pos: { ...table.headSpot },
    vel: { x: 0, y: 0 },
    radius: BALL_RADIUS,
    inPlay: true
  })
  RACK_ORDER.forEach((row, i) => {
    row.forEach((id, j) => {
      balls.push({
        id,
        // 球堆在右侧：从 footSpot 向左逐行延伸（1 号顶点朝左对开球端），行内沿 y 展开
        pos: {
          x: table.footSpot.x - i * dy,
          y: table.footSpot.y - (i * spacing) / 2 + j * spacing
        },
        vel: { x: 0, y: 0 },
        radius: BALL_RADIUS,
        inPlay: true
      })
    })
  })
  return balls
}
