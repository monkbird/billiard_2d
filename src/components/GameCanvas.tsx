import { useEffect, useRef } from 'react'
import type { Simulation } from '../game/physics/engine'
import { isSettled, placeCueBall, shoot, stepSimulation } from '../game/physics/engine'
import type { TableGeom } from '../game/table'
import type { Ball } from '../game/types'
import type { ShotOutcome } from '../game/rules/eightball'
import { predictShot } from '../game/prediction/trajectory'
import type { PredictionResult } from '../game/prediction/trajectory'
import type { Vec2 } from '../game/physics/vec'
import { vDist, vNorm, vSub } from '../game/physics/vec'
import type { SoundFX } from '../game/audio/sound'

const MARGIN = 40

const BALL_COLOR: Record<number, string> = {
  0: '#f6f4ec',
  1: '#f2c94c', 2: '#2d5fd0', 3: '#d63131', 4: '#7a3bd9',
  5: '#ef7a26', 6: '#2e9e3f', 7: '#a03a2e', 8: '#1c1e22',
  9: '#f2c94c', 10: '#2d5fd0', 11: '#d63131', 12: '#7a3bd9',
  13: '#ef7a26', 14: '#2e9e3f', 15: '#a03a2e'
}

function isStripe(id: number): boolean {
  return id >= 9 && id <= 15
}

export function drawTable(ctx: CanvasRenderingContext2D, table: TableGeom, w: number, h: number): void {
  // 木框
  ctx.fillStyle = '#5d3f24'
  ctx.fillRect(0, 0, w, h)
  ctx.fillStyle = '#7a5533'
  ctx.fillRect(6, 6, w - 12, h - 12)
  // 呢面
  ctx.fillStyle = '#2d6b3f'
  ctx.fillRect(MARGIN, MARGIN, table.bounds.w, table.bounds.h)
  // 库壁
  ctx.strokeStyle = '#1e4d2c'
  ctx.lineWidth = 10
  ctx.lineJoin = 'round'
  ctx.beginPath()
  for (const rail of table.rails) {
    ctx.moveTo(MARGIN + rail.a.x, MARGIN + rail.a.y)
    ctx.lineTo(MARGIN + rail.b.x, MARGIN + rail.b.y)
  }
  ctx.stroke()
  // 袋口
  for (const p of table.pockets) {
    ctx.fillStyle = '#0c0d0f'
    ctx.beginPath()
    ctx.arc(MARGIN + p.pos.x, MARGIN + p.pos.y, p.radius * 0.72, 0, Math.PI * 2)
    ctx.fill()
  }
  // 开球线与摆位点
  ctx.strokeStyle = 'rgba(255,255,255,0.18)'
  ctx.lineWidth = 1
  ctx.setLineDash([4, 6])
  ctx.beginPath()
  ctx.moveTo(MARGIN, MARGIN + table.headString)
  ctx.lineTo(MARGIN + table.bounds.w, MARGIN + table.headString)
  ctx.stroke()
  ctx.setLineDash([])
  ctx.fillStyle = 'rgba(255,255,255,0.25)'
  ctx.beginPath()
  ctx.arc(MARGIN + table.footSpot.x, MARGIN + table.footSpot.y, 3, 0, Math.PI * 2)
  ctx.fill()
}

// table 参数为后续任务预留（定位/辅助线需读取球桌几何），tsconfig 开启 noUnusedParameters，故以下划线开头
export function drawBall(ctx: CanvasRenderingContext2D, ball: Ball, _table: TableGeom): void {
  const x = MARGIN + ball.pos.x
  const y = MARGIN + ball.pos.y
  const r = ball.radius
  const base = BALL_COLOR[ball.id] ?? '#ccc'
  // 阴影
  ctx.fillStyle = 'rgba(0,0,0,0.3)'
  ctx.beginPath()
  ctx.arc(x + 2.5, y + 3.5, r, 0, Math.PI * 2)
  ctx.fill()
  // 球体渐变
  const g = ctx.createRadialGradient(x - r * 0.35, y - r * 0.35, r * 0.1, x, y, r)
  if (isStripe(ball.id)) {
    g.addColorStop(0, '#ffffff')
    g.addColorStop(0.45, '#ffffff')
    g.addColorStop(0.5, base)
    g.addColorStop(1, '#000000')
  } else {
    g.addColorStop(0, lighten(base))
    g.addColorStop(0.7, base)
    g.addColorStop(1, '#000000')
  }
  ctx.fillStyle = g
  ctx.beginPath()
  ctx.arc(x, y, r, 0, Math.PI * 2)
  ctx.fill()
  // 编号
  if (ball.id !== 0) {
    ctx.fillStyle = '#ffffff'
    ctx.beginPath()
    ctx.arc(x, y, r * 0.45, 0, Math.PI * 2)
    ctx.fill()
    ctx.fillStyle = '#1c1e22'
    ctx.font = `bold ${Math.round(r * 0.62)}px Arial`
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(String(ball.id), x, y + 1)
  }
}

function lighten(hex: string): string {
  const n = parseInt(hex.slice(1), 16)
  const r = Math.min(255, ((n >> 16) & 255) + 90)
  const g = Math.min(255, ((n >> 8) & 255) + 90)
  const b = Math.min(255, (n & 255) + 90)
  return `rgb(${r},${g},${b})`
}

// ---- 预瞄线绘制 ----
export function drawPrediction(
  ctx: CanvasRenderingContext2D,
  pred: PredictionResult | null,
  _table: TableGeom,
  power: number
): void {
  if (!pred) return
  const off = (p: { x: number; y: number }) => ({ x: MARGIN + p.x, y: MARGIN + p.y })
  ctx.lineWidth = 2
  ctx.setLineDash([8, 6])
  // 瞄准线（白）
  ctx.strokeStyle = 'rgba(255,255,255,0.85)'
  strokePoly(ctx, [pred.aimStart, pred.aimEnd].map(off))
  // 目标球轨迹（橙）
  ctx.strokeStyle = 'rgba(255,140,40,0.9)'
  strokePoly(ctx, pred.targetPath.map(off))
  // 白球偏转（青）
  ctx.strokeStyle = 'rgba(70,200,220,0.9)'
  strokePoly(ctx, pred.cuePath.map(off))
  ctx.setLineDash([])
  // 进袋高亮
  if (pred.targetPocket) {
    ctx.strokeStyle = 'rgba(255,220,60,0.95)'
    ctx.lineWidth = 3
    const p = off(pred.targetPocket.pos)
    ctx.beginPath()
    ctx.arc(p.x, p.y, pred.targetPocket.radius * 0.85, 0, Math.PI * 2)
    ctx.stroke()
    ctx.lineWidth = 2
  }
  // 力度指示
  ctx.fillStyle = 'rgba(255,255,255,0.9)'
  ctx.font = '12px Arial'
  ctx.textAlign = 'left'
  ctx.fillText(`力度 ${Math.round(power * 100)}%`, 12, 22)
}

function strokePoly(ctx: CanvasRenderingContext2D, pts: { x: number; y: number }[]): void {
  if (pts.length < 2) return
  ctx.beginPath()
  ctx.moveTo(pts[0].x, pts[0].y)
  for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y)
  ctx.stroke()
}

interface GameCanvasProps {
  sim: Simulation
  controlMode: 'drag' | 'point'      // 操作方式
  enabled: boolean                   // 是否允许输入（回合等待中才 true）
  cueInHand: boolean                 // 自由球/开球摆放模式（白球掉袋或 phase==='break' 时 true）
  cueConstraint: 'free' | 'behind-head-string'
  onShotResolved: (outcome: ShotOutcome) => void   // 停稳后回调
  onCuePlaced: (pos: Vec2) => void  // 摆放成功回调
  sound: SoundFX                     // 帧内新事件时触发音效
}

interface AimState { dir: Vec2; power: number; dragging: boolean }

export default function GameCanvas({ sim, controlMode, enabled, cueInHand, cueConstraint, onShotResolved, onCuePlaced, sound }: GameCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const aimRef = useRef<AimState | null>(null)
  const predRef = useRef<PredictionResult | null>(null)
  const shotFiredRef = useRef(false)
  const enabledRef = useRef(enabled)
  enabledRef.current = enabled
  // cueInHand/cueConstraint 经 ref 使用：不进 effect 依赖，避免摆放状态变化导致监听器重建
  const placingRef = useRef(false)
  const placedOnceRef = useRef(false)
  const cueInHandRef = useRef(cueInHand)
  cueInHandRef.current = cueInHand
  const cueConstraintRef = useRef(cueConstraint)
  cueConstraintRef.current = cueConstraint

  const toGame = (e: { clientX: number; clientY: number }): { x: number; y: number } => {
    const canvas = canvasRef.current!
    const rect = canvas.getBoundingClientRect()
    const scaleX = (sim.table.bounds.w + MARGIN * 2) / rect.width
    const scaleY = (sim.table.bounds.h + MARGIN * 2) / rect.height
    return { x: (e.clientX - rect.left) * scaleX - MARGIN, y: (e.clientY - rect.top) * scaleY - MARGIN }
  }

  const updateAim = (p: { x: number; y: number }) => {
    const cue = sim.balls[0]
    if (controlMode === 'drag') {
      const dist = vDist(cue.pos, p)
      aimRef.current = { dir: vNorm(vSub(cue.pos, p)), power: Math.min(dist / 200, 1), dragging: true }
    } else {
      aimRef.current = { dir: vNorm(vSub(p, cue.pos)), power: aimRef.current?.power ?? 0.5, dragging: false }
    }
    if (aimRef.current && aimRef.current.power > 0.02) {
      predRef.current = predictShot(cue.pos, sim.balls, sim.table, aimRef.current.dir, aimRef.current.power)
    } else {
      predRef.current = null
    }
  }

  const fire = () => {
    const aim = aimRef.current
    if (!aim || !enabledRef.current) return
    if (aim.power <= 0.1) {
      // 力度不足被拒：清掉残留瞄准，避免幽灵预瞄线与下一次误击球
      aimRef.current = null
      predRef.current = null
      return
    }
    shoot(sim, aim.dir, aim.power)
    aimRef.current = null
    predRef.current = null
    // 注意：shotFiredRef 不在 fire 里设置——在 loop 里检测 shotActive 为真且非静止即标记待结算。
    // 这样 App 层直接调 sim.shoot（AI 击球）同样能触发停稳回调。
  }

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    const dpr = window.devicePixelRatio || 1
    const W = sim.table.bounds.w + MARGIN * 2
    const H = sim.table.bounds.h + MARGIN * 2
    canvas.width = W * dpr
    canvas.height = H * dpr
    ctx.scale(dpr, dpr)

    // sim 变化（新开局/重摆）时重置摆放状态，break 阶段允许重新摆放
    placedOnceRef.current = false

    const onDown = (e: MouseEvent) => {
      if (sim.shotActive) return
      const p = toGame(e)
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
        // 故仅首次抓球为摆放（placedOnce），之后转为正常瞄准
        const isBreak = cueConstraintRef.current === 'behind-head-string'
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
          aimRef.current = { dir: { x: 0, y: 1 }, power: 0, dragging: true }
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
      if (placingRef.current) {
        sim.balls[0].pos = p
        return
      }
      if (!enabledRef.current) return
      if (controlMode === 'drag') {
        if (aimRef.current?.dragging) updateAim(p)
      } else {
        updateAim(p)
      }
    }
    const onUp = () => {
      if (placingRef.current) {
        placingRef.current = false
        const ok = placeCueBall(sim, sim.balls[0].pos, cueConstraintRef.current)
        if (ok) {
          // 摆放成功后本次摆放完成：break 阶段后续拖动转为正常瞄准击球
          placedOnceRef.current = true
          onCuePlaced(sim.balls[0].pos)
        } else {
          // 非法位置：白球保持掉袋状态，等待再次抓取
          sim.balls[0].inPlay = false
        }
        return
      }
      if (controlMode === 'drag') fire()
    }
    const onClick = () => {
      if (controlMode === 'point') fire()
    }
    const onWheel = (e: WheelEvent) => {
      if (controlMode !== 'point' || !enabledRef.current || sim.shotActive) return
      e.preventDefault()
      const cur = aimRef.current?.power ?? 0.5
      const next = Math.min(1, Math.max(0, cur - e.deltaY * 0.001))
      aimRef.current = { dir: aimRef.current?.dir ?? { x: 0, y: 1 }, power: next, dragging: false }
      if (next > 0.02) {
        predRef.current = predictShot(sim.balls[0].pos, sim.balls, sim.table, aimRef.current.dir, next)
      } else {
        predRef.current = null
      }
    }
    const onKey = (e: KeyboardEvent) => {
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
    canvas.addEventListener('mousemove', onMove)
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
      if (sim.shotActive && !isSettled(sim) && !shotFiredRef.current) shotFiredRef.current = true
      // 音效：对比帧内 events 增量，含进袋事件播 pocket，否则播撞击
      const eventsBefore = sim.events.length
      // 每帧都交给 stepSimulation：空闲 sim 由其内部空闲自停处理（首帧即停）
      if (sim.shotActive) stepSimulation(sim, dt)
      if (sim.events.length > eventsBefore) {
        const hasPocket = sim.events.slice(eventsBefore).some((ev) => ev.type === 'pocket')
        if (hasPocket) sound.pocket()
        else sound.click()
      }
      if (wasActive && !sim.shotActive && shotFiredRef.current) {
        shotFiredRef.current = false
        const pocketedIds = sim.events.filter((e) => e.type === 'pocket').map((e) => e.ballId)
        onShotResolved({
          firstContactId: sim.firstContactId,
          railContact: sim.anyRailContact,
          pocketedIds
        })
      }
      ctx.clearRect(0, 0, W, H)
      drawTable(ctx, sim.table, W, H)
      for (const b of sim.balls) {
        if (b.inPlay) drawBall(ctx, b, sim.table)
      }
      if (sim.balls[0].inPlay) drawPrediction(ctx, predRef.current, sim.table, aimRef.current?.power ?? 0)
      raf = requestAnimationFrame(loop)
    }
    raf = requestAnimationFrame(loop)
    return () => {
      cancelAnimationFrame(raf)
      canvas.removeEventListener('mousemove', onMove)
      canvas.removeEventListener('mousedown', onDown)
      window.removeEventListener('mouseup', onUp)
      canvas.removeEventListener('click', onClick)
      canvas.removeEventListener('wheel', onWheel)
      window.removeEventListener('keydown', onKey)
    }
  }, [sim, controlMode, onShotResolved, onCuePlaced, sound])

  return (
    <canvas
      ref={canvasRef}
      // 球桌纵向：固定逻辑尺寸，屏幕不够高时等比缩小（canvas 自带 intrinsic 比例，width 自动）
      style={{ height: `min(${sim.table.bounds.h + MARGIN * 2}px, 92vh)`, display: 'block', cursor: 'crosshair' }}
    />
  )
}
