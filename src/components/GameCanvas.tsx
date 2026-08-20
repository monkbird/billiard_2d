import { useEffect, useRef, useState } from 'react'
import type { Simulation } from '../game/physics/engine'
import { isSettled, placeCueBall, shoot, stepSimulation } from '../game/physics/engine'
import { createTable, FOOT_POCKET_INDICES } from '../game/table'
import type { TableGeom } from '../game/table'
import type { Ball } from '../game/types'
import { RULES } from '../game/rules'
import type { GameState, Rule, ShotOutcome } from '../game/rules/types'
import { predictShot } from '../game/prediction/trajectory'
import type { PredictionResult } from '../game/prediction/trajectory'
import { MAX_SHOT_SPEED } from '../game/physics/constants'
import { adjustTip, tipLabel, tipToSpin } from '../game/input/tip'
import type { Vec2 } from '../game/physics/vec'
import { vDist, vLen, vNorm, vSub } from '../game/physics/vec'
import type { SoundFX } from '../game/audio/sound'
import { buildBallTexture, buildLightTable } from '../game/render/textures'
import type { BallTexture } from '../game/render/textures'

const MARGIN = 40

export function drawTable(ctx: CanvasRenderingContext2D, table: TableGeom, w: number, h: number): void {
  const fx = MARGIN
  const fy = MARGIN
  const fw = table.bounds.w
  const fh = table.bounds.h
  // 胡桃木外框（纵向渐变 + 框缘高光 + 内沿阴影）
  const wood = ctx.createLinearGradient(0, 0, 0, h)
  wood.addColorStop(0, '#7d5a36')
  wood.addColorStop(0.5, '#5d3f24')
  wood.addColorStop(1, '#452f1a')
  ctx.fillStyle = wood
  ctx.fillRect(0, 0, w, h)
  ctx.strokeStyle = 'rgba(255, 230, 180, 0.13)'
  ctx.lineWidth = 2
  ctx.strokeRect(3, 3, w - 6, h - 6)
  ctx.strokeStyle = 'rgba(0, 0, 0, 0.45)'
  ctx.lineWidth = 5
  ctx.strokeRect(fx - 7, fy - 7, fw + 14, fh + 14)
  // 呢面：吊灯聚光径向渐变（中心亮、四角色）
  const cx = fx + fw / 2
  const cy = fy + fh / 2
  const felt = ctx.createRadialGradient(cx, cy - 40, 60, cx, cy, 640)
  felt.addColorStop(0, '#39875a')
  felt.addColorStop(0.55, '#2b6c43')
  felt.addColorStop(1, '#1a4529')
  ctx.fillStyle = felt
  ctx.fillRect(fx, fy, fw, fh)
  // 袋口（垫在库壁之下）：黄铜外圈 + 黑洞 + 内沿暗角
  for (const p of table.pockets) {
    const px = fx + p.pos.x
    const py = fy + p.pos.y
    ctx.fillStyle = '#7c5f2e'
    ctx.beginPath()
    ctx.arc(px, py, p.radius * 0.86, 0, Math.PI * 2)
    ctx.fill()
    ctx.fillStyle = '#0a0b0c'
    ctx.beginPath()
    ctx.arc(px, py, p.radius * 0.72, 0, Math.PI * 2)
    ctx.fill()
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.6)'
    ctx.lineWidth = 3
    ctx.beginPath()
    ctx.arc(px, py, p.radius * 0.6, 0, Math.PI * 2)
    ctx.stroke()
  }
  // 库壁：胶边主体 + 上沿高光
  ctx.lineCap = 'round'
  for (const rail of table.rails) {
    ctx.strokeStyle = '#143b24'
    ctx.lineWidth = 12
    ctx.beginPath()
    ctx.moveTo(fx + rail.a.x, fy + rail.a.y)
    ctx.lineTo(fx + rail.b.x, fy + rail.b.y)
    ctx.stroke()
    ctx.strokeStyle = 'rgba(88, 176, 118, 0.32)'
    ctx.lineWidth = 3
    ctx.beginPath()
    ctx.moveTo(fx + rail.a.x, fy + rail.a.y)
    ctx.lineTo(fx + rail.b.x, fy + rail.b.y)
    ctx.stroke()
  }
  ctx.lineCap = 'butt'
  // 库边钻石点位（黄铜小方块，上下边各 6 颗跳开中袋，左右边各 3 颗）
  ctx.fillStyle = '#d8b36a'
  const diamond = (x: number, y: number) => {
    ctx.save()
    ctx.translate(x, y)
    ctx.rotate(Math.PI / 4)
    ctx.fillRect(-3, -3, 6, 6)
    ctx.restore()
  }
  for (let i = 1; i < 8; i++) {
    if (i === 4) continue // 中袋位置无点位
    diamond(fx + (fw * i) / 8, fy / 2 + 3)
    diamond(fx + (fw * i) / 8, h - fy / 2 - 3)
  }
  for (let i = 1; i < 4; i++) {
    diamond(fx / 2 + 3, fy + (fh * i) / 4)
    diamond(w - fx / 2 - 3, fy + (fh * i) / 4)
  }
  // 开球线：球桌横向、开球端在左，headString 为 x 坐标，开球线是 x=headString 的竖直线
  ctx.strokeStyle = 'rgba(236, 228, 208, 0.16)'
  ctx.lineWidth = 1
  ctx.setLineDash([4, 6])
  ctx.beginPath()
  ctx.moveTo(fx + table.headString, fy)
  ctx.lineTo(fx + table.headString, fy + fh)
  ctx.stroke()
  ctx.setLineDash([])
  ctx.fillStyle = 'rgba(236, 228, 208, 0.3)'
  ctx.beginPath()
  ctx.arc(fx + table.footSpot.x, fy + table.footSpot.y, 3, 0, Math.PI * 2)
  ctx.fill()
}

// ---- 球面纹理映射渲染（业界标准正交投影逐像素球面采样）----
// 规则键控纹理缓存：每玩法一套（八球 16 张——白球+1-15；斯诺克登记后 22 张——白球+1-15 红+16-21 彩）。
// 纹理数 = 该规则摆球数（rackBalls 含白球，id 0..N-1 连续）；外观按 RULES[rule].ballStyle(id) 分发，
// 纹理层只消费外观对象不感知规则色表（斯诺克纯红/SN_COLORS 分支落在 snooker.ts 的 ballStyle）。
// 光照表缓存：首次渲染时生成
let lightTable: Float32Array | null = null

const LIGHT_TBL = 64
const LIGHT_HALF = LIGHT_TBL / 2
const INV_2PI = 1 / (Math.PI * 2)
const INV_PI = 1 / Math.PI

const ballTextureCache: Partial<Record<Rule, BallTexture[]>> = {}
const countTable = createTable() // 纹理数派生用（与运行期 table 解耦，模块级纯数据）

// 按规则取纹理引用（命中缓存返回同一数组；未生成则惰性生成）：
// 运行期每帧只做一次 map 取值，玩法切换不触发 22 张离屏纹理的批量生成
function getBallTextures(rule: Rule): BallTexture[] {
  const cached = ballTextureCache[rule]
  if (cached) return cached
  const mod = RULES[rule as keyof typeof RULES]
  if (!mod) throw new Error(`未登记规则 ${rule}：无法生成球面纹理`)
  const list = Array.from({ length: mod.rackBalls(countTable).length }, (_, i) =>
    buildBallTexture(mod.ballStyle(i), i)
  )
  ballTextureCache[rule] = list
  return list
}

// 启动预热：对全部已登记规则各生成一套纹理（未来规则登记后自动纳入，无需改动此处），
// 避免玩法切换瞬间批量生成离屏纹理导致帧率骤降
for (const rule of Object.keys(RULES) as Rule[]) getBallTextures(rule)

function getLightTable(): Float32Array {
  if (!lightTable) lightTable = buildLightTable(LIGHT_TBL)
  return lightTable
}

// table 参数为后续任务预留（定位/辅助线需读取球桌几何），tsconfig 开启 noUnusedParameters，故以下划线开头
// rule：当前玩法——球面纹理按规则键控（外观经 RULES[rule].ballStyle(id) 分发）
// dpr：devicePixelRatio——getImageData/putImageData 按设备像素寻址
export function drawBall(ctx: CanvasRenderingContext2D, ball: Ball, _table: TableGeom, rule: Rule, dpr = 1): void {
  const x = MARGIN + ball.pos.x
  const y = MARGIN + ball.pos.y
  const r = ball.radius
  const M = ball.rot
  // 投影（柔和椭圆，略偏右下）
  ctx.fillStyle = 'rgba(0, 0, 0, 0.32)'
  ctx.beginPath()
  ctx.ellipse(x + 2.5, y + 4, r, r * 0.9, 0, 0, Math.PI * 2)
  ctx.fill()

  // 逐像素球面映射：屏幕像素 → 归一化 (rx,ry) → 视线分量 nz=√(1-rx²-ry²) →
  // 世界方向 w=(rx,ry,nz) 经姿态转置（世界→体）得体方向 b →
  // equirectangular 采样 (atan2(by,bx), acos(bz))，双线性插值，乘屏幕光照因子。
  // 数字徽标/色带是球面纹理的一部分——随姿态连续投影，无平面贴花的跳变/翘开
  const dev = Math.max(1, dpr)
  const rd = r * dev
  const pad = Math.ceil(dev)
  const ox = Math.round(x * dev - rd - pad)
  const oy = Math.round(y * dev - rd - pad)
  const size = Math.ceil(rd * 2) + pad * 2
  const img = ctx.getImageData(ox, oy, size, size)
  const out = img.data
  const tex = getBallTextures(rule)[ball.id]
  const td = tex.data
  const tw = tex.w
  const th = tex.h
  const light = getLightTable()
  const xDev = x * dev
  const yDev = y * dev
  for (let py = 0; py < size; py++) {
    const dyDev = py + oy - yDev
    for (let px = 0; px < size; px++) {
      const dxDev = px + ox - xDev
      const rx = dxDev / rd
      const ry = dyDev / rd
      const r2 = rx * rx + ry * ry
      if (r2 > 1) continue // 圆外像素保持原样（不覆盖桌面）
      const nz = Math.sqrt(1 - r2)
      let bx: number, by: number, bz: number
      if (M) {
        bx = M[0] * rx + M[3] * ry + M[6] * nz
        by = M[1] * rx + M[4] * ry + M[7] * nz
        bz = M[2] * rx + M[5] * ry + M[8] * nz
      } else {
        bx = rx; by = ry; bz = nz
      }
      // u = atan2(by,bx)/2π（u=0 对应体 +x，与 stampBadge 的"u=0 显示徽标右侧"约定一致；
      // 旧实现 +0.5 周期把经度整体偏转 180°，数字在球面上倒立显示）
      const uf = (Math.atan2(by, bx) * INV_2PI + 1) * tw
      const vf = Math.acos(bz < -1 ? -1 : bz > 1 ? 1 : bz) * INV_PI * th
      const u0 = (Math.floor(uf) + tw) % tw // u 方向环绕（经度无缝）
      const v0 = Math.min(Math.floor(vf), th - 2)
      const fu = uf - Math.floor(uf)
      const fv = vf - Math.floor(vf)
      const u1 = (u0 + 1) % tw
      const v1 = v0 + 1
      const i00 = (v0 * tw + u0) * 4
      const i10 = (v0 * tw + u1) * 4
      const i01 = (v1 * tw + u0) * 4
      const i11 = (v1 * tw + u1) * 4
      const w00 = (1 - fu) * (1 - fv)
      const w10 = fu * (1 - fv)
      const w01 = (1 - fu) * fv
      const w11 = fu * fv
      const cr = td[i00] * w00 + td[i10] * w10 + td[i01] * w01 + td[i11] * w11
      const cg = td[i00 + 1] * w00 + td[i10 + 1] * w10 + td[i01 + 1] * w01 + td[i11 + 1] * w11
      const cb = td[i00 + 2] * w00 + td[i10 + 2] * w10 + td[i01 + 2] * w01 + td[i11 + 2] * w11
      // 屏幕光照（中心亮、边缘暗 + 高光 + 底部阴影）
      let li = Math.round(LIGHT_HALF + rx * LIGHT_HALF)
      let lj = Math.round(LIGHT_HALF + ry * LIGHT_HALF)
      li = Math.min(LIGHT_TBL - 1, Math.max(0, li))
      lj = Math.min(LIGHT_TBL - 1, Math.max(0, lj))
      const lf = light[lj * LIGHT_TBL + li]
      const di = (py * size + px) * 4
      out[di] = cr * lf
      out[di + 1] = cg * lf
      out[di + 2] = cb * lf
      out[di + 3] = 255
    }
  }
  ctx.putImageData(img, ox, oy)

  // 白球麻点：6 个体轴标记点随姿态投影，转到背面（z≤0）即隐去（叠加在纹理球上）
  if (ball.id === 0) {
    const rot = (vx: number, vy: number, vz: number): [number, number, number] =>
      M
        ? [
            M[0] * vx + M[1] * vy + M[2] * vz,
            M[3] * vx + M[4] * vy + M[5] * vz,
            M[6] * vx + M[7] * vy + M[8] * vz
          ]
        : [vx, vy, vz]
    ctx.save()
    ctx.beginPath()
    ctx.arc(x, y, r, 0, Math.PI * 2)
    ctx.clip()
    const dots = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]] as const
    for (const [vx, vy, vz] of dots) {
      const [wx, wy, wz] = rot(vx, vy, vz)
      if (wz <= 0.05) continue
      ctx.fillStyle = `rgba(20, 22, 18, ${0.3 * wz})`
      ctx.beginPath()
      ctx.arc(x + wx * r, y + wy * r, r * 0.09 * (0.4 + 0.6 * wz), 0, Math.PI * 2)
      ctx.fill()
    }
    ctx.restore()
  }

  // 顶部高光（叠加在纹理球上）
  const spec = ctx.createRadialGradient(x - r * 0.38, y - r * 0.42, 0, x - r * 0.38, y - r * 0.42, r * 0.52)
  spec.addColorStop(0, 'rgba(255, 255, 255, 0.5)')
  spec.addColorStop(1, 'rgba(255, 255, 255, 0)')
  ctx.fillStyle = spec
  ctx.beginPath()
  ctx.arc(x, y, r, 0, Math.PI * 2)
  ctx.fill()
}

// ---- 预瞄线绘制 ----
export function drawPrediction(
  ctx: CanvasRenderingContext2D,
  pred: PredictionResult | null,
  _table: TableGeom,
  power: number,
  tipText = ''
): void {
  if (!pred) return
  const off = (p: { x: number; y: number }) => ({ x: MARGIN + p.x, y: MARGIN + p.y })
  // 瞄准线（米白）：优先画接近段实际轨迹（含塞球 swerve 弯曲的数值积分路径），
  // 侧塞时白球实际弯曲撞球，直线 [aimStart, aimEnd] 会指不到球——用 aimPath 让白线贴合实际
  ctx.setLineDash([8, 6])
  ctx.lineWidth = 2
  ctx.strokeStyle = 'rgba(240, 232, 210, 0.9)'
  if (pred.aimPath && pred.aimPath.length >= 2) {
    strokePoly(ctx, pred.aimPath.map(off))
  } else {
    strokePoly(ctx, [pred.aimStart, pred.aimEnd].map(off))
  }
  // 目标球轨迹（琥珀，细线低透明，弱化存在感）
  ctx.lineWidth = 1
  ctx.strokeStyle = 'rgba(255, 176, 84, 0.45)'
  strokePoly(ctx, pred.targetPath.map(off))
  ctx.setLineDash([])
  ctx.lineWidth = 2
  // 进袋高亮（黄铜圈）
  if (pred.targetPocket) {
    ctx.strokeStyle = 'rgba(236, 212, 155, 0.95)'
    ctx.lineWidth = 3
    const p = off(pred.targetPocket.pos)
    ctx.beginPath()
    ctx.arc(p.x, p.y, pred.targetPocket.radius * 0.85, 0, Math.PI * 2)
    ctx.stroke()
    ctx.lineWidth = 2
  }
  // 白球走位线（青绿细虚线）：碰目标球后白球的路径——随杆法实时变化
  // （左右塞滑行段 swerve 弯曲 + 碰库 pull 出射角、低杆回拉、高杆跟进）
  if (pred.cuePath.length >= 2) {
    ctx.setLineDash([6, 5])
    ctx.lineWidth = 1.6
    ctx.strokeStyle = 'rgba(150, 220, 205, 0.85)'
    strokePoly(ctx, pred.cuePath.map(off))
    ctx.setLineDash([])
    ctx.lineWidth = 2
  }
  // 力度指示（左上角小胶囊）
  const label = `力度 ${Math.round(power * 100)}%`
  ctx.font = '600 12px "Segoe UI", "Microsoft YaHei", sans-serif'
  ctx.fillStyle = 'rgba(12, 14, 11, 0.72)'
  ctx.beginPath()
  ctx.roundRect(60, 8, 76, 22, 11)
  ctx.fill()
  ctx.strokeStyle = 'rgba(201, 165, 92, 0.35)'
  ctx.lineWidth = 1
  ctx.stroke()
  ctx.fillStyle = 'rgba(236, 212, 155, 0.92)'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(label, 98, 19)
  // 杆法标签（力度胶囊右侧，复用同款胶囊）：中心击点显示「中心」，组合杆法如「高杆·左塞」
  const tipLabelText = tipText || '中心'
  ctx.font = '600 12px "Segoe UI", "Microsoft YaHei", sans-serif'
  const tcw = ctx.measureText(tipLabelText).width + 24
  ctx.fillStyle = 'rgba(12, 14, 11, 0.72)'
  ctx.beginPath()
  ctx.roundRect(144, 8, tcw, 22, 11)
  ctx.fill()
  ctx.strokeStyle = 'rgba(201, 165, 92, 0.35)'
  ctx.lineWidth = 1
  ctx.stroke()
  ctx.fillStyle = 'rgba(236, 212, 155, 0.92)'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(tipLabelText, 144 + tcw / 2, 19)
}

function strokePoly(ctx: CanvasRenderingContext2D, pts: { x: number; y: number }[]): void {
  if (pts.length < 2) return
  ctx.beginPath()
  ctx.moveTo(pts[0].x, pts[0].y)
  for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y)
  ctx.stroke()
}

// ---- 击球杆 ----
const CUE_LEN = 330
// 拉杆距离：随力度加大，出杆动画以此为起点
export function cuePullBack(power: number): number {
  return 14 + power * 70
}

// 以白球为原点、击球方向为 +x 绘制球杆（杆头细、后把粗的木纹梯形杆身 + 铜箍 + 皮头）
// tip 偏移：杆头对准击球点——ty 沿杆方向（高杆前移、低杆后缩）、tx 垂直（左右塞平移）
export function drawCueStick(ctx: CanvasRenderingContext2D, cuePos: Vec2, dir: Vec2, pullBack: number, ballR: number, alpha = 1, tip?: { x: number; y: number }): void {
  ctx.save()
  ctx.globalAlpha = alpha
  ctx.translate(MARGIN + cuePos.x, MARGIN + cuePos.y)
  ctx.rotate(Math.atan2(dir.y, dir.x))
  const tx = (tip?.x ?? 0) * ballR // 垂直杆向偏移（塞）
  const ty = (tip?.y ?? 0) * ballR // 沿杆向偏移（高杆 +、低杆 −）
  const tipEnd = -(ballR + 5 + pullBack) + ty // 皮头最前端（靠近白球一侧）
  const butt = tipEnd - CUE_LEN
  // 杆身木质渐变（梯形：头 2.6px 半宽，尾 5.4px 半宽）
  const grad = ctx.createLinearGradient(tipEnd, tx, butt, tx)
  grad.addColorStop(0, '#e0b984')
  grad.addColorStop(0.55, '#b98a52')
  grad.addColorStop(1, '#6b4226')
  ctx.fillStyle = grad
  ctx.beginPath()
  ctx.moveTo(tipEnd, -2.6 + tx)
  ctx.lineTo(butt, -5.4 + tx)
  ctx.lineTo(butt, 5.4 + tx)
  ctx.lineTo(tipEnd, 2.6 + tx)
  ctx.closePath()
  ctx.fill()
  // 后把深色缠线段
  ctx.fillStyle = 'rgba(43, 26, 14, 0.85)'
  ctx.fillRect(butt, -5.4 + tx, 96, 10.8)
  ctx.fillStyle = 'rgba(216, 179, 106, 0.5)'
  ctx.fillRect(butt + 96, -5 + tx, 3, 10)
  // 铜箍与皮头
  ctx.fillStyle = '#e8dcc2'
  ctx.fillRect(tipEnd - 9, -2.9 + tx, 9, 5.8)
  ctx.fillStyle = '#3a6bd0'
  ctx.fillRect(tipEnd - 12, -2.6 + tx, 3.2, 5.2)
  ctx.restore()
}

// 出杆动画时长（ms）：杆头从拉杆位置加速冲向白球
const STRIKE_MS = 130

interface GameCanvasProps {
  sim: Simulation
  rule: Rule                         // 当前玩法：球面纹理按规则键控（RULES[rule].ballStyle 分发外观）
  gameState: GameState               // 对局状态：袋口交互按 phase/called/legalTargets 门控（十球声明；Task 13/18 复用）
  controlMode: 'drag' | 'point'      // 操作方式
  enabled: boolean                   // 是否允许输入（回合等待中才 true）
  cueInHand: boolean                 // 自由球/开球摆放模式（白球掉袋或 phase==='break' 时 true）
  cueConstraint: 'free' | 'behind-head-string' | 'snooker-d'  // 摆放约束（'snooker-d' = 斯诺克 D 区半圆，Task 16 引擎）
  onShotResolved: (outcome: ShotOutcome) => void   // 停稳后回调
  onCuePlaced: (pos: Vec2) => void  // 摆放成功回调
  onCallShot?: (call: { ballId: number; pocket: number } | null) => void  // 袋口点击声明（十球/14.1 play 阶段）
  onPickPocket?: (pocketIndex: number) => void  // 选袋点击（一袋球 pick-pocket 阶段，仅 foot 端两袋）
  onFire?: (dir: Vec2, power: number, tip: { x: number; y: number }, call?: { ballId: number; pocket: number } | null) => void  // fire() 中 shoot 之后调用（乐观模拟同步通知）；call 为击球瞬间的 UI 声明
  sound: SoundFX                     // 帧内新事件时触发音效
}

interface AimState { dir: Vec2; power: number; dragging: boolean; tip: { x: number; y: number } }

// 叫袋交互常量：袋口 hover 判定阈值 = 袋半径 + 20（brief 规定）
const CALL_HOVER_PAD = 20

interface AimState { dir: Vec2; power: number; dragging: boolean; tip: { x: number; y: number } }

export default function GameCanvas({ sim, rule, gameState, controlMode, enabled, cueInHand, cueConstraint, onShotResolved, onCuePlaced, onCallShot, onPickPocket, onFire, sound }: GameCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const aimRef = useRef<AimState | null>(null)
  const predRef = useRef<PredictionResult | null>(null)
  // 出杆动画：fire 时记录方向/力度/时刻/白球位置，loop 里按 STRIKE_MS 加速收杆后清除
  const cueAnimRef = useRef<{ dir: Vec2; power: number; t0: number; pos: Vec2; tip: { x: number; y: number } } | null>(null)
  const shotFiredRef = useRef(false)
  const headStringCrossRef = useRef<Set<number>>(new Set())
  const enabledRef = useRef(enabled)
  // cueInHand/cueConstraint 经 ref 使用：不进 effect 依赖，避免摆放状态变化导致监听器重建
  const placingRef = useRef(false)
  const placedOnceRef = useRef(false)
  const cueInHandRef = useRef(cueInHand)
  const cueConstraintRef = useRef(cueConstraint)
  // rule 经 ref 供 draw loop 读取：玩法切换（纹理已预热）下一帧即生效，不重建监听器/画布
  const ruleRef = useRef(rule)
  // gameState 经 ref 供事件处理器/loop 读取（主 effect 只挂载一次，不能闭包捕获每帧变化的 prop）
  const gameStateRef = useRef(gameState)
  // 叫袋交互（十球/14.1 play 阶段）：
  // - hoverPocketRef：鼠标靠近袋口（距离 < 袋半径+20）的袋口下标，loop 画高亮（仅 ref，无需重渲染）
  // - localCallRef：本端声明的 call。事件处理器乐观写入（onCallShot 同步 onFire 携带，消除 React 时序），
  //   prop 同步 effect 里以 gameState.called 为准回写（结算后 App 清空声明时本地引用同步清空，
  //   避免陈旧声明被下一次 fire 携带——续杆需重新声明）
  const hoverPocketRef = useRef<number | null>(null)
  const localCallRef = useRef<{ ballId: number; pocket: number } | null>(null)
  // 14.1 声明的目标球（本端 UI 状态）：无顺序制可点任意在台球作声明目标；
  // 点击球选中 → 点击袋口组合成 call。十球顺序制不用（声明球恒为最小号）
  const selectedBallRef = useRef<number | null>(null)
  // 袋口点击后消费本次 mouseup/click：drag 模式 onUp 会无条件 fire()，声明点击不能误击球；
  // point 模式 click 也会 fire()，同样要消费（onUp 与 onClick 按模式各自消费，互不冲突）
  const pocketClickPendingRef = useRef(false)
  // 选球点击后消费本次 mouseup/click：点球选目标是声明操作，不能触发击球（同 pocket 机制）
  const ballClickPendingRef = useRef(false)
  // 摆放失败提示（自由球摆进非法位置时短暂显示）。
  // 文本经 noticeRef 供 loop 读取，state 仅用于触发重渲染（主 effect 依赖不含它，不重建监听器）
  const [, setNotice] = useState<string | null>(null)
  const noticeRef = useRef<string | null>(null)
  const noticeTimerRef = useRef<number | null>(null)
  // 当前 DPR（resize 时更新）：getImageData/putImageData 按设备像素寻址，画布尺寸需随 DPR 重设
  const dprRef = useRef(window.devicePixelRatio || 1)

  // props → ref 同步移入 effect：render 期写 ref 与 React 并发渲染冲突（反模式）；
  // commit 后同步，事件监听器在 effect 内挂载、读取时机均晚于赋值，行为等价
  useEffect(() => {
    enabledRef.current = enabled
    cueInHandRef.current = cueInHand
    cueConstraintRef.current = cueConstraint
    ruleRef.current = rule
    gameStateRef.current = gameState
    // 声明同步：App 结算/重开后清空 called 时，本地声明引用同步清空（续杆需重新声明）。
    // selectedBallRef 只在 called 被清空（结算/换人后）时跟随清空——不能每次 render 都清，
    // 否则 14.1 选球后任何一次重渲染都会丢掉已选球
    if (gameState.rule === 'eightball' || gameState.rule === 'tenball' || gameState.rule === 'straight') {
      if (localCallRef.current !== null && gameState.called === null) selectedBallRef.current = null
      localCallRef.current = gameState.called
    } else {
      localCallRef.current = null
      selectedBallRef.current = null
    }
  })

  const showNotice = (text: string) => {
    // 事件处理器内写 ref 合法（反模式仅限 render 期）；loop 同步读取
    noticeRef.current = text
    setNotice(text)
    if (noticeTimerRef.current !== null) window.clearTimeout(noticeTimerRef.current)
    noticeTimerRef.current = window.setTimeout(() => {
      noticeRef.current = null
      setNotice(null)
    }, 2500)
  }

  const toGame = (e: { clientX: number; clientY: number }): { x: number; y: number } => {
    const canvas = canvasRef.current!
    const rect = canvas.getBoundingClientRect()
    const scaleX = (sim.table.bounds.w + MARGIN * 2) / rect.width
    const scaleY = (sim.table.bounds.h + MARGIN * 2) / rect.height
    return { x: (e.clientX - rect.left) * scaleX - MARGIN, y: (e.clientY - rect.top) * scaleY - MARGIN }
  }

  // 鼠标下的袋口（叫袋交互）：十球/14.1 的 play 阶段返回命中下标，其余返回 null
  // （14.1 开球非叫球、free-ball 无进球——break/free-ball 阶段免声明，与十球同门控）。
  // 一袋球 pick-pocket 阶段：仅 foot 端两角袋（1/3）可点/hover，其余袋口返回 null（禁点）
  const pocketIndexAt = (p: { x: number; y: number }): number | null => {
    const g = gameStateRef.current
    if (g.rule === 'onepocket' && g.phase === 'pick-pocket') {
      for (let i = 0; i < sim.table.pockets.length; i++) {
        if (!(FOOT_POCKET_INDICES as readonly number[]).includes(i)) continue
        const pk = sim.table.pockets[i]
        if (vDist(p, pk.pos) < pk.radius + CALL_HOVER_PAD) return i
      }
      return null
    }
    const callPhase = g.phase === 'play' || (g.rule === 'straight' && g.phase === 'break')
    if ((g.rule !== 'tenball' && g.rule !== 'straight') || !callPhase) return null
    for (let i = 0; i < sim.table.pockets.length; i++) {
      const pk = sim.table.pockets[i]
      if (vDist(p, pk.pos) < pk.radius + CALL_HOVER_PAD) return i
    }
    return null
  }

  // 点击球命中检测（十球/14.1 声明目标球）：返回被点击的在台球 id（不含白球）。
  // 命中阈值 = 球半径 + 6px 容差，方便点击
  const ballIndexAt = (p: { x: number; y: number }): number | null => {
    for (const b of sim.balls) {
      if (!b.inPlay || b.id === 0) continue
      if (vDist(p, b.pos) < b.radius + 6) return b.id
    }
    return null
  }

  // 袋口点击声明/改选/取消：
  // 十球的“必须先碰最小号”不等于“只能叫最小号”：组合球可叫任一在台目标球。
  // 14.1 同样可叫任一在台球；二者都先点球、再点袋口。
  // 点击同袋取消，点其他袋改。
  const declarePocket = (pocketIndex: number) => {
    const g = gameStateRef.current
    if ((g.rule === 'straight' && (g.phase === 'play' || g.phase === 'break')) ||
        (g.rule === 'eightball' && g.phase === 'play') ||
        (g.rule === 'tenball' && g.phase === 'play')) {
      const sel = selectedBallRef.current
      const selectable = sel !== null && (g.rule === 'straight' ? RULES.straight.legalTargets(g).includes(sel)
        : g.rule === 'eightball' ? RULES.eightball.legalTargets(g).includes(sel)
          : sel >= 1 && sel <= 10 && !g.pocketed.includes(sel))
      if (!selectable || sel === null) {
        showNotice('请先点击目标球，再点击袋口声明')
        return
      }
      const next = localCallRef.current?.pocket === pocketIndex ? null : { ballId: sel, pocket: pocketIndex }
      localCallRef.current = next
      onCallShot?.(next)
      return
    }
    return
  }

  // 统一预瞄线刷新：按当前 dir/power/tip 计算预测。tip 经 tipToSpin 转成击球瞬间初始 spin
  // 传入（predictShot 内部积分到触球时刻，白球走位呈现杆法效果）；中心击点传 undefined，
  // 与 shoot 行为一致（{x:0,y:0} 会走滑动段摩擦，中心击球行程显著缩短）
  const refreshPrediction = () => {
    const aim = aimRef.current
    if (!aim || aim.power <= 0.02) {
      predRef.current = null
      return
    }
    const spin = tipToSpin(aim.tip.x !== 0 || aim.tip.y !== 0 ? aim.tip : undefined, aim.power * MAX_SHOT_SPEED).spin
    predRef.current = predictShot(sim.balls[0].pos, sim.balls, sim.table, aim.dir, aim.power, 3, spin)
  }

  const updateAim = (p: { x: number; y: number }) => {
    const cue = sim.balls[0]
    const tip = aimRef.current?.tip ?? { x: 0, y: 0 } // 保留已调杆法，初次瞄准为中心
    if (controlMode === 'drag') {
      const dist = vDist(cue.pos, p)
      aimRef.current = { dir: vNorm(vSub(cue.pos, p)), power: Math.min(dist / 200, 1), dragging: true, tip }
    } else {
      aimRef.current = { dir: vNorm(vSub(p, cue.pos)), power: aimRef.current?.power ?? 0.5, dragging: false, tip }
    }
    refreshPrediction()
  }

  const fire = () => {
    const aim = aimRef.current
    if (!aim || !enabledRef.current) return
    // 选袋阶段禁击球：inputEnabled 在 pick-pocket 为 true（允许点袋口），
    // 出杆必须在此拦截（drag 模式 mouseup / point 模式 click 都会走 fire）
    if (gameStateRef.current.phase === 'pick-pocket') return
    // 叫球叫袋守卫（十球/14.1）：play 阶段未声明目标球+袋口禁击球（声明前的输入已放行，
    // 未声明出杆在这里拒绝；HUD 提示"请先声明"。break/自由球阶段免声明——开球非叫球）
    const gNow = gameStateRef.current
    if ((gNow.rule === 'eightball' || gNow.rule === 'tenball' || gNow.rule === 'straight') && gNow.phase === 'play' &&
        !(gNow.rule === 'tenball' && gNow.pushOutActive) && localCallRef.current === null) {
      showNotice('请先点击目标球，再点击袋口声明')
      return
    }
    if (aim.power <= 0.1) {
      // 力度不足被拒：清掉残留瞄准，避免幽灵预瞄线与下一次误击球
      aimRef.current = null
      predRef.current = null
      return
    }
    if (vLen(aim.dir) < 1e-9) {
      // 零方向（point 模式点击恰在白球中心）：vNorm 得零向量，出杆即空打犯规白送回合，
      // 拒击并清除瞄准
      aimRef.current = null
      predRef.current = null
      return
    }
    cueAnimRef.current = { dir: aim.dir, power: aim.power, t0: performance.now(), pos: { ...sim.balls[0].pos }, tip: { ...aim.tip } }
    // 中心击点传 undefined：{x:0,y:0} 会置 spin={0,0}（truthy），引擎走滑动段摩擦（常数减速度）
    // 而非无 spin 的纯滚动指数衰减，中心击球行程会显著缩短
    shoot(sim, aim.dir, aim.power, aim.tip.x !== 0 || aim.tip.y !== 0 ? aim.tip : undefined)
    // 击球瞬间携带本杆声明（十球/14.1）：App 写入 currentShotCallRef 供结算消费，与 React 时序解耦
    onFire?.(aim.dir, aim.power, aim.tip, localCallRef.current ?? undefined)
    aimRef.current = null
    predRef.current = null
    // 注意：shotFiredRef 不在 fire 里设置——在 loop 里检测 shotActive 为真且非静止即标记待结算。
    // 这样 App 层直接调 sim.shoot（AI 击球）同样能触发停稳回调。
  }

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    // willReadFrequently：每帧对每颗球 getImageData/putImageData（16 次回读），
    // 无该选项时 canvas 走 GPU 后备存储、每次回读强制 GPU→CPU 同步，帧率不稳
    const ctx = canvas.getContext('2d', { willReadFrequently: true })
    if (!ctx) return
    const W = sim.table.bounds.w + MARGIN * 2
    const H = sim.table.bounds.h + MARGIN * 2
    // DPR 只在挂载时取一次的话，浏览器缩放/跨缩放显示器拖动后渲染模糊；
    // resize 时按最新 DPR 重设物理尺寸并复位变换（canvas 尺寸重置会清空变换）
    const setupCanvas = () => {
      const d = window.devicePixelRatio || 1
      dprRef.current = d
      canvas.width = W * d
      canvas.height = H * d
      ctx.setTransform(d, 0, 0, d, 0, 0)
    }
    setupCanvas()
    const onResize = () => {
      if ((window.devicePixelRatio || 1) !== dprRef.current) setupCanvas()
    }
    window.addEventListener('resize', onResize)

    // sim 变化（新开局/重摆）时重置摆放状态，break 阶段允许重新摆放
    placedOnceRef.current = false

    const onDown = (e: MouseEvent) => {
      // 仅左键触发瞄准/摆放：右键/中键是系统菜单与滚轮，按下不应拾取白球（旧实现会误击球）
      if (e.button !== 0) return
      if (sim.shotActive) return
      const p = toGame(e)
      // 十球/14.1 声明目标球：点击任意可叫的在台球 → 选中为声明目标（点击同球取消）。
      // 挂在 enabled 门控下（App 已放行未声明时的输入）：AI 回合 enabled=false 天然挡住，
      // 未声明时 enabled=true 可点球选目标；"未声明禁击球"由 fire 拦截
      const clickState = gameStateRef.current
      if (((clickState.rule === 'straight' && (clickState.phase === 'play' || clickState.phase === 'break')) ||
          (clickState.rule === 'eightball' && clickState.phase === 'play') ||
          (clickState.rule === 'tenball' && clickState.phase === 'play')) && enabledRef.current) {
        const ballId = ballIndexAt(p)
        if (ballId !== null && (clickState.rule !== 'tenball' || ballId <= 10) &&
            (clickState.rule !== 'eightball' || RULES.eightball.legalTargets(clickState).includes(ballId))) {
          selectedBallRef.current = selectedBallRef.current === ballId ? null : ballId
          ballClickPendingRef.current = true
          return
        }
      }
      // 袋口声明优先于瞄准/摆放：未声明时 enabled 为 false（输入守卫），袋口点击必须在守卫前放行；
      // 声明后拖拽瞄准中改选/取消袋口同样走此分支（mouseup 由 pocketClickPendingRef 消费，不误击球）
      const pocketIdx = pocketIndexAt(p)
      if (pocketIdx !== null) {
        if (gameStateRef.current.rule === 'onepocket') onPickPocket?.(pocketIdx)
        else declarePocket(pocketIdx)
        pocketClickPendingRef.current = true
        return
      }
      // 选袋阶段：非袋口点击一律忽略（禁瞄准/禁摆放/禁击球，仅袋口点击有效）
      if (gameStateRef.current.phase === 'pick-pocket') return
      const cue = sim.balls[0]
      if (cueInHandRef.current) {
        // 摆放分支同样受 enabled 门控：AI 回合思考窗口内玩家不得抓球/摆球
        if (!enabledRef.current) return
        // 自由球（白球掉袋，inPlay=false）：点击任意处开始拖动
        if (!cue.inPlay) {
          placingRef.current = true
          cue.inPlay = true
          cue.pos = p
          aimRef.current = null
          predRef.current = null
          return
        }
        // 摆放后确认即离开 free-ball，不会死锁；break 阶段摆放不流转阶段，
        // 故仅首次抓球为摆放（placedOnce），之后转为正常瞄准。
        // 按 phase 而非约束值判定（Task 18）：'snooker-d' 同时覆盖 break（需首抓语义）
        // 与 replayBlack 加赛 free-ball（白球仍在台、需自由拾取摆回 D 区）两种阶段
        const isBreak = gameStateRef.current.phase === 'break'
        if (vDist(p, cue.pos) < cue.radius * 3 && (!isBreak || !placedOnceRef.current)) {
          placingRef.current = true
          cue.pos = p
          aimRef.current = null
          predRef.current = null
          return
        }
        // 摆放完成后的按下：落入下方正常瞄准逻辑（否则 break 阶段永远无法击球）
      }
      if (!enabledRef.current) return
      if (controlMode === 'drag') {
        if (vDist(p, cue.pos) < cue.radius * 3) {
          aimRef.current = { dir: { x: 0, y: 1 }, power: 0, dragging: true, tip: { x: 0, y: 0 } }
          updateAim(p)
        } else {
          // 白球 3R 外按下：清掉残留瞄准，避免幽灵预瞄线与误击球
          aimRef.current = null
          predRef.current = null
        }
      }
    }
    const onMove = (e: MouseEvent) => {
      if (sim.shotActive) return
      const p = toGame(e)
      // 叫袋 hover 追踪（十球 play 阶段；其余返回 null 即清空高亮）
      hoverPocketRef.current = pocketIndexAt(p)
      if (placingRef.current) {
        sim.balls[0].pos = p
        return
      }
      if (!enabledRef.current) return
      // 选袋阶段：只追踪 hover 不建立瞄准（防误导球杆，击球另有 fire 守卫拦截）
      if (gameStateRef.current.phase === 'pick-pocket') return
      if (controlMode === 'drag') {
        if (aimRef.current?.dragging) updateAim(p)
      } else {
        updateAim(p)
      }
    }
    const onUp = (e: MouseEvent) => {
      // 仅左键结束瞄准/摆放（mouseup 的 button 是本次按下的键）
      if (e.button !== 0) return
      // drag 模式：本次按下是袋口声明或选球 → mouseup 不再触发 fire（声明/选球后不能误出杆）。
      // point 模式不在这里消费——其击球走 onClick，由 onClick 消费同样标记
      if (controlMode === 'drag' && (pocketClickPendingRef.current || ballClickPendingRef.current)) {
        pocketClickPendingRef.current = false
        ballClickPendingRef.current = false
        return
      }
      if (placingRef.current) {
        placingRef.current = false
        const ok = placeCueBall(sim, sim.balls[0].pos, cueConstraintRef.current)
        if (ok) {
          // 摆放成功后本次摆放完成：break 阶段后续拖动转为正常瞄准击球
          placedOnceRef.current = true
          onCuePlaced(sim.balls[0].pos)
        } else {
          // 非法位置（重叠/越界/袋口/开球线后）：白球保持掉袋状态等待再次抓取，
          // 提示玩家重摆（旧实现无任何反馈，白球"消失"）
          sim.balls[0].inPlay = false
          showNotice('摆放位置不合法，请重新摆放')
        }
        return
      }
      if (controlMode === 'drag') fire()
    }
    const onClick = (e: MouseEvent) => {
      if (e.button !== 0) return
      // point 模式：本次按下是袋口声明或选球 → click 不再触发 fire（同 drag 模式 onUp 语义）
      if (controlMode === 'point' && (pocketClickPendingRef.current || ballClickPendingRef.current)) {
        pocketClickPendingRef.current = false
        ballClickPendingRef.current = false
        return
      }
      if (controlMode === 'point') fire()
    }
    const onWheel = (e: WheelEvent) => {
      if (controlMode !== 'point' || !enabledRef.current || sim.shotActive) return
      e.preventDefault()
      const cur = aimRef.current?.power ?? 0.5
      const next = Math.min(1, Math.max(0, cur - e.deltaY * 0.001))
      aimRef.current = { dir: aimRef.current?.dir ?? { x: 0, y: 1 }, power: next, dragging: false, tip: aimRef.current?.tip ?? { x: 0, y: 0 } }
      refreshPrediction()
    }
    const onKey = (e: KeyboardEvent) => {
      // tip 键（W/S/A/D/X）：在 point 门控之前处理，drag/point 两种操作模式都生效。
      // 仅瞄准中（aimRef 非空）调节击球点，随即刷新预测线（白球走位呈现杆法效果）。
      // 显式键集合替代 'wasd x'.includes 子串匹配——空格键（' '）落在字符串内曾被吞掉；
      // 修饰键守卫：Ctrl/Cmd/Alt 组合键（如 Ctrl+W 关标签页、Ctrl+A 全选、Ctrl+D 收藏）不拦截；
      // enabled 门控：非本端回合（AI 思考/联机等待）时热键不响应
      const k = e.key.toLowerCase()
      if (aimRef.current && enabledRef.current && !e.ctrlKey && !e.metaKey && !e.altKey && ['w', 'a', 's', 'd', 'x'].includes(k)) {
        e.preventDefault()
        aimRef.current.tip = adjustTip(aimRef.current.tip, e.key)
        refreshPrediction()
        return
      }
      if (controlMode !== 'point' || !enabledRef.current || sim.shotActive) return
      // 键盘走的也是 onWheel：先 preventDefault 抑制页面滚动，再派发 {deltaY} 假事件
      if (e.key === 'ArrowUp') {
        e.preventDefault()
        onWheel({ deltaY: -50, preventDefault: () => {} } as WheelEvent)
      }
      if (e.key === 'ArrowDown') {
        e.preventDefault()
        onWheel({ deltaY: 50, preventDefault: () => {} } as WheelEvent)
      }
    }
    // mousemove 挂 window：拖拽加力时鼠标可移出台面/画布范围，力度随距离继续累积（上限 100%）
    window.addEventListener('mousemove', onMove)
    canvas.addEventListener('mousedown', onDown)
    window.addEventListener('mouseup', onUp)
    canvas.addEventListener('click', onClick)
    canvas.addEventListener('wheel', onWheel, { passive: false })
    window.addEventListener('keydown', onKey)

    let raf = 0
    let last = performance.now()
    const loop = (now: number) => {
      const dt = Math.min((now - last) / 1000, 0.05)
      last = now
      const wasActive = sim.shotActive
      // shotActive 的 false→true 跳变只可能发生在帧间隙（事件处理器/AI setTimeout 中调用 shoot），
      // 逐帧比对 wasActive 永远看不到该跳变；改为“shotActive 为真且非静止即标记待结算”，
      // 否则 onShotResolved 永不触发、回合永不流转。
      // 挂载时新建的空闲 sim（全静止）由引擎首帧自停：不标记待结算，
      // 否则开局空结算（firstContactId=null、无进球）会被误判为开球犯规
      if (sim.shotActive && !isSettled(sim) && !shotFiredRef.current) {
        shotFiredRef.current = true
        headStringCrossRef.current.clear()
      }
      // 音效：对比帧内 events 增量，含进袋事件播 pocket，否则播撞击
      const eventsBefore = sim.events.length
      // 每帧都交给 stepSimulation：空闲 sim 由其内部空闲自停处理（首帧即停）
      if (sim.shotActive) stepSimulation(sim, dt)
      if (shotFiredRef.current) {
        for (const b of sim.balls) {
          if (b.id !== 0 && b.pos.x <= sim.table.headString) headStringCrossRef.current.add(b.id)
        }
      }
      if (sim.events.length > eventsBefore) {
        const hasPocket = sim.events.slice(eventsBefore).some((ev) => ev.type === 'pocket')
        if (hasPocket) sound.pocket()
        else sound.click()
      }
      if (wasActive && !sim.shotActive && shotFiredRef.current) {
        shotFiredRef.current = false
        // 统计扩展：从事件流组装袋口索引、碰库球集合与碰库次数（8 号进袋方式/翻袋/多库反弹成就判定）
        const pocketedPockets: Record<number, number> = {}
        const railContactCounts: Record<number, number> = {}
        for (const e of sim.events) {
          if (e.type === 'pocket' && e.pocketIndex !== undefined) pocketedPockets[e.ballId] = e.pocketIndex
          if (e.type === 'rail') railContactCounts[e.ballId] = (railContactCounts[e.ballId] ?? 0) + 1
        }
        const railContactBallIds = Object.keys(railContactCounts).map(Number)
        onShotResolved({
          firstContactId: sim.firstContactId,
          railContact: sim.anyRailContact,
          railAfterContact: sim.railAfterContact,
          pocketedIds: sim.events.filter((e) => e.type === 'pocket').map((e) => e.ballId),
          pocketedPockets,
          railContactBallIds,
          railContactCounts,
          headStringCrossBallIds: [...headStringCrossRef.current]
        })
        headStringCrossRef.current.clear()
      }
      ctx.clearRect(0, 0, W, H)
      drawTable(ctx, sim.table, W, H)
      // 叫袋标记（十球/14.1 play 阶段）：已声明袋口画琥珀圈；鼠标靠近袋口（< 袋半径+20）画绿色高亮圈
      const gs = gameStateRef.current
      if ((gs.rule === 'eightball' && gs.phase === 'play') ||
          (gs.rule === 'tenball' && gs.phase === 'play') ||
          (gs.rule === 'straight' && (gs.phase === 'play' || gs.phase === 'break'))) {
        const call = localCallRef.current
        if (call) {
          const pk = sim.table.pockets[call.pocket]
          if (pk) {
            ctx.strokeStyle = 'rgba(236, 212, 155, 0.95)' // 黄铜色（与预瞄进袋高亮同色系）
            ctx.lineWidth = 4
            ctx.beginPath()
            ctx.arc(MARGIN + pk.pos.x, MARGIN + pk.pos.y, pk.radius * 0.85, 0, Math.PI * 2)
            ctx.stroke()
            ctx.lineWidth = 2
          }
        }
        const hp = hoverPocketRef.current
        if (hp !== null) {
          const pk = sim.table.pockets[hp]
          if (pk) {
            ctx.strokeStyle = 'rgba(130, 225, 170, 0.9)'
            ctx.lineWidth = 3
            ctx.beginPath()
            ctx.arc(MARGIN + pk.pos.x, MARGIN + pk.pos.y, pk.radius * 0.85, 0, Math.PI * 2)
            ctx.stroke()
            ctx.lineWidth = 2
          }
        }
      }
      // 选袋阶段（一袋球 pick-pocket）袋口提示：
      // foot 端两袋（1/3）黄铜圈高亮可点，已选袋口实心填充归属色（玩家 0 红、玩家 1 蓝）；
      // 其余袋口（0/2/4/5）灰圈 + 灰叉禁点；hover 可选袋口画绿色高亮圈
      if (gs.rule === 'onepocket' && gs.phase === 'pick-pocket') {
        for (let i = 0; i < sim.table.pockets.length; i++) {
          const pk = sim.table.pockets[i]
          const px = MARGIN + pk.pos.x
          const py = MARGIN + pk.pos.y
          if ((FOOT_POCKET_INDICES as readonly number[]).includes(i)) {
            ctx.strokeStyle = 'rgba(236, 212, 155, 0.95)'
            ctx.lineWidth = 3
            ctx.beginPath()
            ctx.arc(px, py, pk.radius * 0.85, 0, Math.PI * 2)
            ctx.stroke()
            ctx.lineWidth = 2
            if (gs.pockets[0] === i || gs.pockets[1] === i) {
              ctx.fillStyle = gs.pockets[0] === i ? 'rgba(217, 83, 79, 0.55)' : 'rgba(74, 144, 217, 0.55)'
              ctx.beginPath()
              ctx.arc(px, py, pk.radius * 0.72, 0, Math.PI * 2)
              ctx.fill()
            }
          } else {
            ctx.strokeStyle = 'rgba(120, 122, 118, 0.45)'
            ctx.lineWidth = 2
            ctx.beginPath()
            ctx.arc(px, py, pk.radius * 0.85, 0, Math.PI * 2)
            ctx.stroke()
            ctx.lineWidth = 3
            ctx.beginPath()
            ctx.moveTo(px - 6, py - 6)
            ctx.lineTo(px + 6, py + 6)
            ctx.moveTo(px + 6, py - 6)
            ctx.lineTo(px - 6, py + 6)
            ctx.stroke()
            ctx.lineWidth = 2
          }
        }
        const hp = hoverPocketRef.current
        if (hp !== null) {
          const pk = sim.table.pockets[hp]
          if (pk) {
            ctx.strokeStyle = 'rgba(130, 225, 170, 0.9)'
            ctx.lineWidth = 3
            ctx.beginPath()
            ctx.arc(MARGIN + pk.pos.x, MARGIN + pk.pos.y, pk.radius * 0.85, 0, Math.PI * 2)
            ctx.stroke()
            ctx.lineWidth = 2
          }
        }
      }
      for (const b of sim.balls) {
        if (b.inPlay) drawBall(ctx, b, sim.table, ruleRef.current, dprRef.current)
      }
      // 十球/14.1 声明的目标球高亮：选球后还需点袋口完成声明。
      if ((gameStateRef.current.rule === 'straight' &&
          (gameStateRef.current.phase === 'play' || gameStateRef.current.phase === 'break')) ||
          (gameStateRef.current.rule === 'tenball' && gameStateRef.current.phase === 'play')) {
        const sel = selectedBallRef.current
        if (sel !== null) {
          const b = sim.balls[sel]
          if (b && b.inPlay) {
            ctx.strokeStyle = 'rgba(130, 225, 170, 0.95)'
            ctx.lineWidth = 3
            ctx.beginPath()
            ctx.arc(MARGIN + b.pos.x, MARGIN + b.pos.y, b.radius + 5, 0, Math.PI * 2)
            ctx.stroke()
            ctx.lineWidth = 2
          }
        }
      }
      // 摆放失败提示条（顶部居中，2.5s 自动消失）
      if (noticeRef.current) {
        ctx.font = '600 14px "Segoe UI", "Microsoft YaHei", sans-serif'
        const tw = ctx.measureText(noticeRef.current).width
        ctx.fillStyle = 'rgba(12, 14, 11, 0.8)'
        ctx.beginPath()
        ctx.roundRect((W - tw) / 2 - 14, 10, tw + 28, 28, 8)
        ctx.fill()
        ctx.fillStyle = 'rgba(255, 214, 130, 0.95)'
        ctx.textAlign = 'center'
        ctx.textBaseline = 'middle'
        ctx.fillText(noticeRef.current, W / 2, 24)
      }
      const cueBall = sim.balls[0]
      // 击球点红点：瞄准中叠加在白球纹理之上（tip 相对白球：y 沿击球方向、x 垂直）
      if (cueBall.inPlay && aimRef.current) {
        const tip = aimRef.current.tip
        const right = { x: -aimRef.current.dir.y, y: aimRef.current.dir.x }
        const px = cueBall.pos.x + right.x * tip.x * cueBall.radius + aimRef.current.dir.x * tip.y * cueBall.radius
        const py = cueBall.pos.y + right.y * tip.x * cueBall.radius + aimRef.current.dir.y * tip.y * cueBall.radius
        ctx.fillStyle = 'rgba(230, 80, 60, 0.95)'
        ctx.beginPath()
        ctx.arc(MARGIN + px, MARGIN + py, 4, 0, Math.PI * 2)
        ctx.fill()
      }
      if (cueBall.inPlay) {
        drawPrediction(ctx, predRef.current, sim.table, aimRef.current?.power ?? 0, aimRef.current ? tipLabel(aimRef.current.tip) : '')
      }
      // 击球杆：瞄准中随力度拉杆；出杆后按 STRIKE_MS 加速收杆（杆头偏移同样传 tip，对齐击球点）
      const cueAnim = cueAnimRef.current
      if (
        cueBall.inPlay && !sim.shotActive && !placingRef.current &&
        aimRef.current && aimRef.current.power > 0.02 && enabledRef.current
      ) {
        drawCueStick(ctx, cueBall.pos, aimRef.current.dir, cuePullBack(aimRef.current.power), cueBall.radius, 1, aimRef.current.tip)
      } else if (cueAnim) {
        const k = (now - cueAnim.t0) / STRIKE_MS
        if (k >= 1) {
          cueAnimRef.current = null
        } else {
          // 加速收杆：pullBack 随 1-k² 收进，杆头末段加速触球；位置取击球瞬间快照（白球已滚离）
          drawCueStick(ctx, cueAnim.pos, cueAnim.dir, cuePullBack(cueAnim.power) * (1 - k * k), cueBall.radius, 1, cueAnim.tip)
        }
      }
      raf = requestAnimationFrame(loop)
    }
    raf = requestAnimationFrame(loop)
    return () => {
      cancelAnimationFrame(raf)
      window.removeEventListener('resize', onResize)
      window.removeEventListener('mousemove', onMove)
      canvas.removeEventListener('mousedown', onDown)
      window.removeEventListener('mouseup', onUp)
      canvas.removeEventListener('click', onClick)
      canvas.removeEventListener('wheel', onWheel)
      window.removeEventListener('keydown', onKey)
      if (noticeTimerRef.current !== null) window.clearTimeout(noticeTimerRef.current)
    }
  }, [sim, controlMode, onShotResolved, onCuePlaced, onFire, sound])

  return (
    <canvas
      ref={canvasRef}
      // 球桌横向：固定逻辑尺寸，屏幕不够宽时等比缩小（canvas 自带 intrinsic 比例，height 自动）
      style={{ width: `min(${sim.table.bounds.w + MARGIN * 2}px, 96vw)`, display: 'block', cursor: 'crosshair' }}
    />
  )
}
