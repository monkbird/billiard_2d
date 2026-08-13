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

const CORNER_JAW = 46   // 角袋库壁开口（沿库壁从角点算起）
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
    { pos: { x: -POCKET_OFFSET, y: H / 2 }, radius: SIDE_POCKET_R },
    { pos: { x: W + POCKET_OFFSET, y: H / 2 }, radius: SIDE_POCKET_R }
  ]
  const rails: Rail[] = [
    // 顶、底（无中袋，整段，角袋开口）
    { a: { x: CORNER_JAW, y: 0 }, b: { x: W - CORNER_JAW, y: 0 } },
    { a: { x: CORNER_JAW, y: H }, b: { x: W - CORNER_JAW, y: H } },
    // 左、右（被中袋分成两段）
    { a: { x: 0, y: CORNER_JAW }, b: { x: 0, y: H / 2 - SIDE_JAW / 2 } },
    { a: { x: 0, y: H / 2 + SIDE_JAW / 2 }, b: { x: 0, y: H - CORNER_JAW } },
    { a: { x: W, y: CORNER_JAW }, b: { x: W, y: H / 2 - SIDE_JAW / 2 } },
    { a: { x: W, y: H / 2 + SIDE_JAW / 2 }, b: { x: W, y: H - CORNER_JAW } }
  ]
  return {
    bounds: { x: 0, y: 0, w: W, h: H },
    rails,
    pockets,
    ballRadius: BALL_RADIUS,
    // 球桌纵向：球堆在上方（footSpot），开球端在下方（headSpot/headString）
    footSpot: { x: W / 2, y: H / 4 },
    headSpot: { x: W / 2, y: (3 * H) / 4 },
    headString: (3 * H) / 4
  }
}

const RACK_ORDER: number[][] = [
  [1],
  [2, 3],
  [4, 8, 5],
  [6, 7, 9, 10],
  [11, 12, 13, 14, 15]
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
        pos: {
          x: table.footSpot.x - (i * spacing) / 2 + j * spacing,
          y: table.footSpot.y + i * dy
        },
        vel: { x: 0, y: 0 },
        radius: BALL_RADIUS,
        inPlay: true
      })
    })
  })
  return balls
}
