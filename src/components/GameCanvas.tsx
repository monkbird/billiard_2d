import { useEffect, useRef } from 'react'
import type { Simulation } from '../game/physics/engine'
import { isSettled, stepSimulation } from '../game/physics/engine'
import type { TableGeom } from '../game/table'
import type { Ball } from '../game/types'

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

interface GameCanvasProps {
  sim: Simulation
}

export default function GameCanvas({ sim }: GameCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null)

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

    let raf = 0
    let last = performance.now()
    const loop = (now: number) => {
      const dt = Math.min((now - last) / 1000, 0.05)
      last = now
      if (!isSettled(sim)) stepSimulation(sim, dt)
      ctx.clearRect(0, 0, W, H)
      drawTable(ctx, sim.table, W, H)
      for (const b of sim.balls) {
        if (b.inPlay) drawBall(ctx, b, sim.table)
      }
      raf = requestAnimationFrame(loop)
    }
    raf = requestAnimationFrame(loop)
    return () => cancelAnimationFrame(raf)
  }, [sim])

  return (
    <canvas
      ref={canvasRef}
      style={{ width: sim.table.bounds.w + MARGIN * 2, height: sim.table.bounds.h + MARGIN * 2, display: 'block' }}
    />
  )
}
