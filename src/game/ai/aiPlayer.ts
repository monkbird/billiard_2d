import { ballGroup } from '../types'
import type { Ball, BallGroup } from '../types'
import type { Pocket, Rail, TableGeom } from '../table'
import { FRICTION_K, MAX_SHOT_SPEED, MIN_STOP_SPEED } from '../physics/constants'
import { vAdd, vClamp, vDist, vDot, vNorm, vRotate, vScale, vSub } from '../physics/vec'
import type { Vec2 } from '../physics/vec'
import { rayBallHit } from '../prediction/trajectory'

export type Difficulty = 'easy' | 'medium' | 'hard'

export interface AIShot { dir: Vec2; power: number }

export interface PotCandidate {
  ballId: number
  pocket: Pocket
  aimDir: Vec2
  power: number
  potAngle: number
  viaRail: boolean
  score: number
}

const DEG = Math.PI / 180

const DIFF_ERR = {
  easy: { angle: 2, power: 0.15 },
  medium: { angle: 0.8, power: 0.08 },
  hard: { angle: 0.3, power: 0.04 }
} as const

function isPathBlocked(from: Vec2, dir: Vec2, length: number, ignoreIds: number[], balls: Ball[], radius: number): boolean {
  for (const b of balls) {
    if (!b.inPlay || ignoreIds.includes(b.id)) continue
    const t = rayBallHit(from, dir, b.pos, radius)
    if (t !== null && t <= length) return true
  }
  return false
}

export function requiredPower(dist: number, cutAngle: number): number {
  const vt = dist * FRICTION_K + MIN_STOP_SPEED
  const vc = vt / Math.max(Math.cos(cutAngle), 0.1)
  return Math.min(Math.max(vc / MAX_SHOT_SPEED, 0.1), 1)
}

export function mirrorPoint(p: Vec2, rail: Rail): Vec2 {
  const ab = vSub(rail.b, rail.a)
  const len2 = vDot(ab, ab)
  // t 钳制到 [0,1]：镜像点落在 rail 线段内，避免投影到延长线上产生桌外瞄准点
  const t = vClamp(vDot(vSub(p, rail.a), ab) / len2, 0, 1)
  const proj = vAdd(rail.a, vScale(ab, t))
  return vSub(vScale(proj, 2), p)
}

export function findPotCandidates(
  cuePos: Vec2,
  balls: Ball[],
  table: TableGeom,
  group: BallGroup,
  allowBank = false
): PotCandidate[] {
  const R = table.ballRadius
  const candidates: PotCandidate[] = []
  const targets = balls.filter(
    (b) => b.inPlay && b.id !== 0 && (group === 'eight' ? b.id === 8 : ballGroup(b.id) === group)
  )
  for (const t of targets) {
    for (const pocket of table.pockets) {
      addLineCandidate(t, pocket, pocket.pos, false)
      if (allowBank) {
        for (const rail of table.rails) {
          addLineCandidate(t, pocket, mirrorPoint(pocket.pos, rail), true)
        }
      }
    }
  }
  return candidates.sort((a, b) => b.score - a.score)

  function addLineCandidate(t: Ball, pocket: Pocket, aimPoint: Vec2, viaRail: boolean) {
    const potDir = vNorm(vSub(aimPoint, t.pos))
    const potLen = vDist(aimPoint, t.pos)
    if (isPathBlocked(t.pos, potDir, potLen, [0, t.id], balls, R)) return
    const ghost = vSub(t.pos, vScale(potDir, 2 * R))
    const aimDir = vNorm(vSub(ghost, cuePos))
    const aimLen = vDist(ghost, cuePos)
    if (aimLen < 1e-6) return
    if (isPathBlocked(cuePos, aimDir, aimLen, [0, t.id], balls, R)) return
    const cutAngle = Math.acos(Math.min(1, Math.max(-1, vDot(aimDir, potDir))))
    if (cutAngle > 65 * DEG) return
    const power = requiredPower(potLen, cutAngle)
    const score = -cutAngle * 3 - power * 1.2 - (viaRail ? 0.8 : 0)
    candidates.push({ ballId: t.id, pocket, aimDir, power, potAngle: cutAngle, viaRail, score })
  }
}

export function chooseAIShot(
  cuePos: Vec2,
  balls: Ball[],
  table: TableGeom,
  group: BallGroup,
  difficulty: Difficulty,
  random: () => number = Math.random
): AIShot {
  const allowBank = difficulty === 'hard'
  const candidates = findPotCandidates(cuePos, balls, table, group, allowBank)
  let dir: Vec2
  let power: number
  if (candidates.length > 0) {
    const pool = difficulty === 'easy' ? candidates.slice(0, Math.min(3, candidates.length)) : candidates.slice(0, 1)
    const pick = pool[Math.min(pool.length - 1, Math.floor(random() * pool.length))]
    dir = pick.aimDir
    power = pick.power
  } else {
    // 安全球：轻推最近己方球
    const targets = balls.filter(
      (b) => b.inPlay && b.id !== 0 && (group === 'eight' ? b.id === 8 : ballGroup(b.id) === group)
    )
    if (targets.length === 0) {
      dir = { x: 1, y: 0 }
      power = 0.3
    } else {
      let nearest = targets[0]
      for (const t of targets) {
        if (vDist(t.pos, cuePos) < vDist(nearest.pos, cuePos)) nearest = t
      }
      dir = vNorm(vSub(nearest.pos, cuePos))
      power = 0.15
    }
  }
  const err = DIFF_ERR[difficulty]
  const angErr = (random() * 2 - 1) * err.angle * DEG
  const pErr = (random() * 2 - 1) * err.power
  return {
    dir: vRotate(vNorm(dir), angErr),
    power: Math.min(Math.max(power * (1 + pErr), 0.08), 1)
  }
}
