import type { Ball } from '../types'
import type { Pocket, Rail, TableGeom } from '../table'
import { FOOT_POCKET_INDICES } from '../table'
import { FRICTION_K, MAX_SHOT_SPEED, MIN_STOP_SPEED, RESTITUTION_BALL, RESTITUTION_RAIL } from '../physics/constants'
import { closestPointOnSegment, raySegmentIntersect, vAdd, vDist, vDot, vLen, vNorm, vReflect, vRotate, vScale, vSub } from '../physics/vec'
import type { Vec2 } from '../physics/vec'
import { rayBallHit, tracePath } from '../prediction/trajectory'
import { createSimulation, isSettled, shoot, stepSimulation } from '../physics/engine'
import { RULES } from '../rules'
import type { GameState, RuleModule } from '../rules/types'

export type Difficulty = 'easy' | 'medium' | 'hard'

export interface AIShot {
  dir: Vec2
  power: number
  // 叫球叫袋（十球/14.1）：call 从进袋候选的最佳袋口得出，App 在 AI 回合 shoot 前
  // 写入 currentShotCallRef——不写则十球/14.1 AI 恒命中 called===null 防御分支无法续杆
  call?: { ballId: number; pocket: number }
}

export interface PotCandidate {
  ballId: number
  pocket: Pocket
  aimDir: Vec2
  power: number
  potAngle: number
  viaRail: boolean
  bankCount: number // 进袋前碰库次数（0 直射 / 1 一库 / 2 两库；反弹奖励评分用）
  score: number
  potDir: Vec2 // 目标球飞行方向（吃住位评估的碰撞物理用）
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

// 正碰速度传递系数 (1+e)/2 ≈ 0.975
const TRANSFER = (1 + RESTITUTION_BALL) / 2

// 进球所需力度（白球初速 / MAX_SHOT_SPEED）：
// 目标球需 vObj = (potLen·K + MIN_STOP)/TRANSFER 才能滚进袋；切角只传递 cos(cut) 分量；
// 白球行进 aimLen 途中被摩擦减速（v_contact = v0 − K·aimLen）；
// 再加 12% 余量吸收难度误差与模型偏差——旧模型漏算白球行程损耗，远台必短，是 AI 犯规主因
export function requiredPower(aimLen: number, potLen: number, cutAngle: number): number {
  const vObj = (potLen * FRICTION_K + MIN_STOP_SPEED) / TRANSFER
  const vContact = vObj / Math.max(Math.cos(cutAngle), 0.15)
  const v0 = (vContact + FRICTION_K * aimLen) * 1.12
  return Math.min(Math.max(v0 / MAX_SHOT_SPEED, 0.12), 1)
}

// 翻袋力度：目标球每碰一次库速度 ×RESTITUTION_RAIL（0.82），
// 直射模型算出的速度经碰库损耗后滚不到袋口——需按碰库次数补 1/0.82^bankCount 倍。
// 旧实现只补一次，两库候选（bankCount=2）系统性偏轻约 22%，hard 难度两库搜索基本白费
export function bankRequiredPower(aimLen: number, potLen: number, cutAngle: number, bankCount = 1): number {
  const vObj = (potLen * FRICTION_K + MIN_STOP_SPEED) / TRANSFER / Math.pow(RESTITUTION_RAIL, bankCount)
  const vContact = vObj / Math.max(Math.cos(cutAngle), 0.15)
  const v0 = (vContact + FRICTION_K * aimLen) * 1.12
  return Math.min(Math.max(v0 / MAX_SHOT_SPEED, 0.12), 1)
}

// 球心沿 dir 滚到库壁（内缩矩形）的距离：安全球力度估算用
function distToRail(pos: Vec2, dir: Vec2, table: TableGeom): number {
  const R = table.ballRadius
  const minX = table.bounds.x + R
  const maxX = table.bounds.x + table.bounds.w - R
  const minY = table.bounds.y + R
  const maxY = table.bounds.y + table.bounds.h - R
  let t = Infinity
  if (dir.x > 1e-9) t = (maxX - pos.x) / dir.x
  else if (dir.x < -1e-9) t = (minX - pos.x) / dir.x
  if (dir.y > 1e-9) t = Math.min(t, (maxY - pos.y) / dir.y)
  else if (dir.y < -1e-9) t = Math.min(t, (minY - pos.y) / dir.y)
  return Number.isFinite(t) ? Math.max(t, 0) : 200
}

export function mirrorPoint(p: Vec2, rail: Rail): Vec2 {
  const ab = vSub(rail.b, rail.a)
  const len2 = vDot(ab, ab)
  // 标准镜像：垂足不钳到 rail 段内。袋口常位于库壁开口处（垂足在延长线上），
  // 钳制会让翻袋瞄准点系统性偏移——球反弹后过不了袋口（必丢）
  const t = vDot(vSub(p, rail.a), ab) / len2
  const proj = vAdd(rail.a, vScale(ab, t))
  return vSub(vScale(proj, 2), p)
}

// 库壁垂线法线（与引擎碰撞的逐点法线一致；反射方向对法线符号不敏感）
function railNormal(rail: Rail): Vec2 {
  const ab = vSub(rail.b, rail.a)
  return vNorm({ x: -ab.y, y: ab.x })
}

// 球沿 dir 从 from 出发滚行 maxDist，路径是否穿过袋口捕获区（袋心距离 < 袋半径 + 球半径，
// 与引擎捕获半径一致）。一袋球"推进/送库不得把球洗进对方袋口"的判定原语
function rayCapturedByPocket(from: Vec2, dir: Vec2, pocket: Pocket, maxDist: number, R: number): boolean {
  const rel = vSub(pocket.pos, from)
  const t = vDot(rel, dir)
  if (t < 0 || t > maxDist) return false
  return vLen(vSub(vAdd(from, vScale(dir, t)), pocket.pos)) < pocket.radius + R
}

export function findPotCandidates(
  cuePos: Vec2,
  balls: Ball[],
  table: TableGeom,
  targets: number[], // 目标球 id 列表（调用方经规则层 legalTargets 计算）
  maxBanks = 0, // 最多允许的反弹次数：0 直射 / 1 一库 / 2 两库
  pocketFilter?: number[] // 袋口下标过滤（一袋球只搜索自己的袋口）
): PotCandidate[] {
  const R = table.ballRadius
  const candidates: PotCandidate[] = []
  const targetBalls = balls.filter((b) => b.inPlay && b.id !== 0 && targets.includes(b.id))
  for (const t of targetBalls) {
    table.pockets.forEach((pocket, pi) => {
      if (pocketFilter && !pocketFilter.includes(pi)) return
      addLineCandidate(t, pocket, pocket.pos, 0, null, null)
      if (maxBanks >= 1) {
        for (const rail1 of table.rails) {
          addLineCandidate(t, pocket, mirrorPoint(pocket.pos, rail1), 1, rail1, null)
          if (maxBanks >= 2) {
            // 两库：袋口先关于 rail2 镜像、再关于 rail1 镜像（目标球碰 rail1 反射后碰 rail2 进袋）
            for (const rail2 of table.rails) {
              if (rail2 === rail1) continue // 同一库壁两次镜像互相抵消，无意义
              addLineCandidate(t, pocket, mirrorPoint(mirrorPoint(pocket.pos, rail2), rail1), 2, rail1, rail2)
            }
          }
        }
      }
    })
  }
  return candidates.sort((a, b) => b.score - a.score)

  function addLineCandidate(t: Ball, pocket: Pocket, aimPoint: Vec2, bankCount: number, rail1: Rail | null, rail2: Rail | null) {
    const potDir = vNorm(vSub(aimPoint, t.pos))
    const potLen = vDist(aimPoint, t.pos)
    // 反弹必须校验碰库点落在库壁段内：袋口开口处无库壁，目标球穿过开口会滑出而非反弹
    if (bankCount >= 1 && rail1) {
      const tRail = raySegmentIntersect(t.pos, potDir, rail1.a, rail1.b)
      if (tRail === null || tRail >= potLen) return
      if (bankCount >= 2 && rail2) {
        const d1 = vReflect(potDir, railNormal(rail1))
        const q1 = vAdd(t.pos, vScale(potDir, tRail))
        if (raySegmentIntersect(q1, d1, rail2.a, rail2.b) === null) return
      }
    }
    if (isPathBlocked(t.pos, potDir, potLen, [0, t.id], balls, R)) return
    const ghost = vSub(t.pos, vScale(potDir, 2 * R))
    const aimDir = vNorm(vSub(ghost, cuePos))
    const aimLen = vDist(ghost, cuePos)
    if (aimLen < 1e-6) return
    if (isPathBlocked(cuePos, aimDir, aimLen, [0, t.id], balls, R)) return
    const cutAngle = Math.acos(Math.min(1, Math.max(-1, vDot(aimDir, potDir))))
    if (cutAngle > 65 * DEG) return
    const power = bankCount > 0 ? bankRequiredPower(aimLen, potLen, cutAngle, bankCount) : requiredPower(aimLen, potLen, cutAngle)
    // 超全力的线路：进袋窗口太窄，容易炸袋口或走位失控，不如放弃
    if (power > 0.95) return
    // 反弹奖励半权重计入评分：多库线路值得尝试（规则层反弹进袋有额外加分），验证层兜底打不进的
    const bankBonus = bankCount === 1 ? 30 : bankCount === 2 ? 90 : 0
    const score = -cutAngle * 3 - power * 1.2 - (bankCount > 0 ? 0.8 : 0) + bankBonus
    candidates.push({ ballId: t.id, pocket, aimDir, power, potAngle: cutAngle, viaRail: bankCount > 0, bankCount, score, potDir })
  }
}

// 白球停点预测（与 predictShot 同源物理）：碰撞后白球剩余速度方向走 tracePath 到停点。
// 吃住位评估的基础——从停点看下一杆还有没有线路
export function predictCueStop(cuePos: Vec2, balls: Ball[], table: TableGeom, cand: PotCandidate): Vec2 {
  const R = table.ballRadius
  const target = balls.find((b) => b.id === cand.ballId)!
  const n = cand.potDir
  const ghost = vSub(target.pos, vScale(n, 2 * R))
  const aimDist = vDist(ghost, cuePos)
  const vContact = Math.max(cand.power * MAX_SHOT_SPEED - FRICTION_K * aimDist, 0)
  const vn = vDot(vScale(cand.aimDir, vContact), n)
  const targetSpeed = (vn * (1 + RESTITUTION_BALL)) / 2
  const cueRemain = vSub(vScale(cand.aimDir, vContact), vScale(n, targetSpeed))
  const cueRemainSpeed = vLen(cueRemain)
  if (cueRemainSpeed < MIN_STOP_SPEED * 1.5) return ghost // 动量几乎全传：白球停在碰撞点
  const cp = tracePath(ghost, vScale(cueRemain, 1 / cueRemainSpeed), cueRemainSpeed, table, 3)
  return cp.points[cp.points.length - 1]
}

// 下一杆机会评估：假设当前目标球已进袋，以白球停点为新位置对剩余目标球做一层候选搜索。
// 返回最优候选评分（负值，越大越好）；无线路返回惩罚分 -10
export function nextShotBonus(
  cueStop: Vec2,
  balls: Ball[],
  table: TableGeom,
  targets: number[],
  pocketedId: number,
  pocketFilter?: number[]
): number {
  // 剩余球列表保留全部在台球（含挡球）——目标过滤在 findPotCandidates 内部做，
  // 提前滤掉挡球会让路径遮挡判定失效
  const remaining = balls.filter((b) => b.inPlay && b.id !== 0 && b.id !== pocketedId)
  if (!remaining.some((b) => targets.includes(b.id))) return 0
  const nextCands = findPotCandidates(cueStop, remaining, table, targets, 0, pocketFilter)
  return nextCands.length > 0 ? nextCands[0].score : -10
}

// 引擎级候选验证：真实跑物理到静止，确认目标球进袋、白球不掉袋、且首碰必须是目标球。
// ghost 几何模型与引擎子步离散碰撞存在固有偏差（切角误差 × 长行程被放大，
// 翻袋最明显——几何可行的线路实际可能打不进），职业级 AI 只采纳验证通过的线路。
// 首碰校验（2026-08-18）：贴线球（垂距恰在 2R 接触阈值附近）会被几何判定放过、
// 被离散物理先碰到——顺序制玩法（九/十球）下该杆必犯规，验证必须覆盖
export function simulatePotShot(cand: PotCandidate, _cuePos: Vec2, balls: Ball[], table: TableGeom): boolean {
  const sim = createSimulation(balls, table)
  shoot(sim, cand.aimDir, cand.power)
  for (let i = 0; i < 20000 && !isSettled(sim); i++) stepSimulation(sim, 1 / 60)
  const target = sim.balls.find((b) => b.id === cand.ballId)
  if (!target || target.inPlay) return false
  if (!sim.balls[0].inPlay) return false // 白球摔袋（犯规）
  if (sim.firstContactId !== cand.ballId) return false // 首碰非目标球（顺序制犯规）
  return true
}

// 开球：白球在 headSpot，方向指向球堆前缘（footSpot）略偏 y 制造炸散角，接近全力。
// 开球不是"进袋决策"——目标是炸散球堆 + 有球碰库（不犯规）
// 偏差钳制在 ±0.02rad（450px 行程偏移 ±9px < 球半径 13）：旧值 ±0.08 偏移 ±36px，
// 开球常擦空顶点球直接撞库/撞球堆尾部——九球按顺序制必须首碰 1 号顶点，偏大即开球犯规
export function chooseBreakShot(table: TableGeom, random: () => number = Math.random): AIShot {
  const base = vNorm(vSub(table.footSpot, table.headSpot))
  const dir = vNorm(vAdd(base, { x: 0, y: (random() * 2 - 1) * 0.02 }))
  return { dir, power: 0.95 }
}

export interface SafetyShot {
  aimDir: Vec2
  power: number
  cueStop: Vec2 // 预测白球停点（评分依据）
  score: number
  ballId: number // 出杆线预期首碰球（chooseAIShot 最终线路校验用）
}

// 防守球：无进袋线路时枚举"目标球送碰库"线路（目标球 → 各库壁段最近点方向，ghost 法）。
// 评分 = 白球与对方球最小距离（远离加分） − 白球距最近库壁距离 × 0.5（贴库加分）
//       − 切角 × 2（大切角白球动量残留、停点失控，重罚）
// hard 额外检查白球停点是否给对方留出畅通进袋线路（有则重罚 −12）。
// 目标是"先碰己方球 + 有球碰库"的合法击球，同时不把台面优势让给对手
export function findSafetyShots(
  cuePos: Vec2,
  balls: Ball[],
  table: TableGeom,
  targets: number[], // 目标球 id 列表（调用方经规则层 legalTargets 计算）
  difficulty: Difficulty,
  avoidPocket?: number // 一袋球：送库线路穿过对方袋口捕获区时放弃（退守原则：远离对方袋口区域）
): SafetyShot | null {
  const R = table.ballRadius
  const targetBalls = balls.filter((b) => b.inPlay && b.id !== 0 && targets.includes(b.id))
  // 对方球 = 在台非目标球（八球旧 group 语义等价：目标不含 8 号时 8 号也不计为对方球）
  const opponents = balls.filter(
    (b) => b.inPlay && b.id !== 0 && !targets.includes(b.id) && (targets.includes(8) || b.id !== 8)
  )
  const oppTargets = opponents.map((b) => b.id)
  const oppPocket = avoidPocket !== undefined ? table.pockets[avoidPocket] : null
  let best: SafetyShot | null = null
  for (const t of targetBalls) {
    for (const rail of table.rails) {
      const q = closestPointOnSegment(t.pos, rail.a, rail.b)
      const potDir = vNorm(vSub(q, t.pos))
      const railDist = vDist(q, t.pos)
      if (railDist < 1e-6) continue // 目标球已贴库，无法再送碰库
      // 目标球必须真能碰到该库壁段（袋口开口处无库壁，穿过开口会滑出）
      if (raySegmentIntersect(t.pos, potDir, rail.a, rail.b) === null) continue
      // 一袋球：送库线路穿过对方袋口捕获区 → 球会被洗进对方袋口（送分），放弃该线路
      if (oppPocket && rayCapturedByPocket(t.pos, potDir, oppPocket, railDist, R)) continue
      // ghost = 白球碰撞瞬间球心位置：目标球沿 potDir 反方向 2R（白球把目标球沿 potDir 推走）
      const ghost = vSub(t.pos, vScale(potDir, 2 * R))
      const aimDir = vNorm(vSub(ghost, cuePos))
      const aimLen = vDist(ghost, cuePos)
      if (aimLen < 1e-6) continue
      // 切角 >85° 时白球速度与法线几乎反向：白球追不上目标球（rel<0 无碰撞），线路无效
      const cutAngle = Math.acos(Math.min(1, Math.max(-1, vDot(aimDir, potDir))))
      if (cutAngle > 85 * DEG) continue
      if (isPathBlocked(cuePos, aimDir, aimLen, [0, t.id], balls, R)) continue
      if (isPathBlocked(t.pos, potDir, railDist, [0, t.id], balls, R)) continue
      // 力度：目标球滚到库壁 + 白球行程损耗，60 为碰库余量
      const vObj = railDist * FRICTION_K + MIN_STOP_SPEED + 60
      const power = Math.min(Math.max((vObj / TRANSFER + FRICTION_K * aimLen) / MAX_SHOT_SPEED, 0.25), 0.9)
      // 白球停点：复用进袋候选的碰撞物理（切角残留动量会让白球飞走，评分要反映）
      const pseudo: PotCandidate = {
        ballId: t.id, pocket: table.pockets[0], aimDir, power, potAngle: 0, viaRail: false, bankCount: 0, score: 0, potDir
      }
      const cueStop = predictCueStop(cuePos, balls, table, pseudo)
      let score = -minRailDist(cueStop, table) * 0.5 - cutAngle * 2
      if (opponents.length > 0) {
        score += Math.min(...opponents.map((b) => vDist(cueStop, b.pos))) * 1.0
      }
      if (difficulty === 'hard') {
        const oppCands = findPotCandidates(cueStop, balls, table, oppTargets)
        if (oppCands.length > 0) score -= 12
      }
      if (!best || score > best.score) best = { aimDir, power, cueStop, score, ballId: t.id }
    }
  }
  return best
}

function minRailDist(p: Vec2, table: TableGeom): number {
  return Math.min(...table.rails.map((r) => vDist(p, closestPointOnSegment(p, r.a, r.b))))
}

// 一袋球推进策略（评审修正 #20 防防守死循环）：
// 无直接进袋线路时不打防守球——选离自己袋口最近的目标球朝自己袋口轻推聚拢，
// 把球"养"在己方袋口附近等待机会（防守球=永远无进展）。仅当推进不可行
// （白球线路被挡/切角过陡）或推进会进对方袋口时才退守安全球。
// 力度：目标球滚到袋口 60% 行程即停（聚拢不进攻），钳制在轻推区间 0.25-0.35
export function findOnePocketPush(
  cuePos: Vec2,
  balls: Ball[],
  table: TableGeom,
  targets: number[],
  myPocketIndex: number,
  oppPocketIndex: number
): SafetyShot | null {
  const R = table.ballRadius
  const myPocket = table.pockets[myPocketIndex]
  const oppPocket = table.pockets[oppPocketIndex]
  const sorted = targets
    .map((id) => balls.find((b) => b.id === id))
    .filter((b): b is Ball => !!b && b.inPlay)
    .sort((a, b) => vDist(a.pos, myPocket.pos) - vDist(b.pos, myPocket.pos))
  for (const t of sorted) {
    const pushDir = vNorm(vSub(myPocket.pos, t.pos))
    const pushDist = vDist(myPocket.pos, t.pos)
    if (pushDist < 1e-6) continue
    // 推球会进对方袋口：推进方向穿过对方袋口捕获区 → 退守安全球（不送分）
    if (rayCapturedByPocket(t.pos, pushDir, oppPocket, pushDist, R)) continue
    const ghost = vSub(t.pos, vScale(pushDir, 2 * R))
    const aimDir = vNorm(vSub(ghost, cuePos))
    const aimLen = vDist(ghost, cuePos)
    if (aimLen < 1e-6) continue
    const cutAngle = Math.acos(Math.min(1, Math.max(-1, vDot(aimDir, pushDir))))
    if (cutAngle > 85 * DEG) continue // 白球追不上（同防守球判据）
    // 推进线路被白球撞散：白球到接触点的线路被挡 → 推进执行不了，退守安全球
    if (isPathBlocked(cuePos, aimDir, aimLen, [0, t.id], balls, R)) continue
    // 轻推力度：目标球滚到袋口 60% 行程即停（聚拢在袋口附近），钳制 0.25-0.35
    const vObj = pushDist * 0.6 * FRICTION_K + MIN_STOP_SPEED
    const vContact = vObj / TRANSFER / Math.max(Math.cos(cutAngle), 0.15)
    const v0 = vContact + FRICTION_K * aimLen
    const power = Math.min(Math.max(v0 / MAX_SHOT_SPEED, 0.25), 0.35)
    const pseudo: PotCandidate = {
      ballId: t.id, pocket: myPocket, aimDir, power, potAngle: cutAngle, viaRail: false, bankCount: 0, score: 0, potDir: pushDir
    }
    const cueStop = predictCueStop(cuePos, balls, table, pseudo)
    return { aimDir, power, cueStop, score: -vDist(t.pos, myPocket.pos), ballId: t.id }
  }
  return null
}

export function chooseAIShot(
  cuePos: Vec2,
  balls: Ball[],
  table: TableGeom,
  state: GameState,
  difficulty: Difficulty,
  random: () => number = Math.random
): AIShot {
  // 反弹搜索深度按难度：easy 直射 / medium 一库 / hard 两库（反弹进袋有规则层奖励，值得搜索）
  const maxBanks = difficulty === 'easy' ? 0 : difficulty === 'medium' ? 1 : 2
  const rule = state.rule
  // 目标来自规则层 legalTargets（各玩法自己的合法目标：八球己方花色/8 号、九/十球最小号、
  // 14.1 任意球、一袋球全部在台球、斯诺克红球/colorOn/free ball）；不在台面的剔除
  // 全 6 联合 Rule 索引窄注册表需宽化（与 HUD.tsx 同模式）；state.rule 恒为已登记玩法
  let targets = (RULES[rule] as RuleModule<GameState>).legalTargets(state).filter((id) =>
    balls.some((b) => b.inPlay && b.id === id)
  )
  // 袋口过滤（一袋球：只搜索自己的袋口——打进对方袋是给对方送分）
  let pocketFilter: number[] | undefined
  let ownPocket: number | null = null
  let oppPocket: number | null = null
  if (rule === 'onepocket') {
    const me = state.currentPlayer
    ownPocket = state.pockets[me]
    oppPocket = state.pockets[1 - me]
    pocketFilter = ownPocket !== null ? [ownPocket] : [...FOOT_POCKET_INDICES]
  }
  // 斯诺克 free ball：目标 = 指定彩球（规则层犯规结算自动指定最高分彩球 BLACK；
  // 指定球不在台则回落 legalTargets 的红球列表）
  if (rule === 'snooker' && state.freeBall !== null) {
    const fb = state.freeBall
    targets = balls.some((b) => b.inPlay && b.id === fb) ? [fb] : targets
  }

  let chosen: { dir: Vec2; power: number } | null = null
  let call: AIShot['call'] = undefined
  // 出杆预期首碰球（最终线路合法性校验用）：仅对"进袋候选/直推目标球"跟踪——
  // 一袋球推进与防守球的合法目标覆盖全台球（任何首碰都合法），无需校验
  let chosenBallId: number | null = null

  const candidates = findPotCandidates(cuePos, balls, table, targets, maxBanks, pocketFilter)
  if (candidates.length > 0) {
    // 难度分层：easy 保留原逻辑（top-3 随机、不验证，保留失误空间）；
    // medium/hard 引擎验证 top-N 候选，只打真能进的球
    let viable: PotCandidate[]
    if (difficulty === 'easy') {
      viable = candidates.slice(0, Math.min(3, candidates.length))
    } else {
      const top = candidates.slice(0, difficulty === 'hard' ? 10 : 5)
      viable = top.filter((c) => simulatePotShot(c, cuePos, balls, table))
    }
    if (viable.length > 0) {
      // 吃住位：验证通过的候选按"当前杆评分 + 下一杆机会 × 权重"综合排序。
      // 权重按难度：medium 轻、hard 重——职业级宁可打略难的球也要留好白球位置
      if (difficulty !== 'easy' && viable.length > 1) {
        const w = difficulty === 'hard' ? 0.25 : 0.12
        viable = [...viable].sort((a, b) => {
          const sa = a.score + w * nextShotBonus(predictCueStop(cuePos, balls, table, a), balls, table, targets, a.ballId, pocketFilter)
          const sb = b.score + w * nextShotBonus(predictCueStop(cuePos, balls, table, b), balls, table, targets, b.ballId, pocketFilter)
          return sb - sa
        })
      }
      const pick = difficulty === 'easy'
        ? viable[Math.min(viable.length - 1, Math.floor(random() * viable.length))]
        : viable[0]
      chosen = { dir: pick.aimDir, power: pick.power }
      chosenBallId = pick.ballId
      // AI 叫袋（十球/14.1）：call 从进袋候选的最佳袋口得出；App 在 AI 回合 shoot 前
      // 写 currentShotCallRef——否则十球/14.1 AI 恒命中 called===null 防御分支无法续杆/获胜
      if (rule === 'eightball' || rule === 'tenball' || rule === 'straight') {
        call = { ballId: pick.ballId, pocket: table.pockets.indexOf(pick.pocket) }
      }
    }
    // 候选全部验证失败：降级走安全球，不冒险打必丢的线路
  }

  // 一袋球推进策略：无直接进袋线路时向自己袋口轻推聚拢（评审修正 #20 防防守死循环）
  if (!chosen && rule === 'onepocket' && ownPocket !== null && oppPocket !== null) {
    const push = findOnePocketPush(cuePos, balls, table, targets, ownPocket, oppPocket)
    if (push) chosen = { dir: push.aimDir, power: push.power }
  }

  if (!chosen) {
    // 安全球：medium/hard 用防守球搜索（白球停点质量评分，躲开对方球、贴库、不给线路）；
    // 防守球不可得时回落简单版——把最近目标球直线送碰库，力度按"目标球滚到库壁"精确估算，
    // 保证"先碰己方球 + 有球碰库"（旧版固定 0.15 轻推会连球都碰不到而犯规）
    let safety: SafetyShot | null = null
    if (difficulty !== 'easy') {
      safety = findSafetyShots(cuePos, balls, table, targets, difficulty, oppPocket ?? undefined)
    }
    if (safety) {
      chosen = { dir: safety.aimDir, power: safety.power }
      chosenBallId = safety.ballId
    } else {
      const targetBalls = targets
        .map((id) => balls.find((b) => b.id === id))
        .filter((b): b is Ball => !!b && b.inPlay)
      // 目标球不在台面上（极端情况）时退而求其次：任意非 8 号球
      const pool = targetBalls.length > 0 ? targetBalls : balls.filter((b) => b.inPlay && b.id !== 0 && b.id !== 8)
      const sorted = [...pool].sort((a, b) => vDist(a.pos, cuePos) - vDist(b.pos, cuePos))
      const pick = sorted.find(
        (t) => !isPathBlocked(cuePos, vNorm(vSub(t.pos, cuePos)), vDist(t.pos, cuePos), [0, t.id], balls, table.ballRadius)
      ) ?? sorted[0]
      if (!pick) {
        chosen = { dir: { x: 1, y: 0 }, power: 0.3 }
      } else {
        const aimDir = vNorm(vSub(pick.pos, cuePos))
        const aimDist = vDist(pick.pos, cuePos)
        const vObj = distToRail(pick.pos, aimDir, table) * FRICTION_K + MIN_STOP_SPEED + 60 // 60 为碰库余量
        chosen = { dir: aimDir, power: Math.min(Math.max((vObj / TRANSFER + FRICTION_K * aimDist) / MAX_SHOT_SPEED, 0.25), 0.9) }
        chosenBallId = pick.id
      }
    }
  }

  // 最终线路首碰校验（2026-08-18）：随机角度误差施加后，真实引擎跑最终杆——
  // 首碰非目标球即"打错球"犯规杆（顺序制玩法必犯规），降级为直推最近未被挡的
  // 目标球（球心在线上，首碰必为目标）。覆盖进袋候选/安全球/直推三条出杆路径。
  // 旧实现用射线近似校验，贴线球（垂距恰在 2R 阈值）处几何与离散物理不一致漏判
  const err = DIFF_ERR[difficulty]
  const angErr = (random() * 2 - 1) * err.angle * DEG
  const pErr = (random() * 2 - 1) * err.power
  let finalDir = vRotate(vNorm(chosen.dir), angErr)
  let finalPower = Math.min(Math.max(chosen.power * (1 + pErr), 0.08), 1)
  if (chosenBallId !== null) {
    const sim = createSimulation(balls, table)
    shoot(sim, finalDir, finalPower)
    for (let i = 0; i < 20000 && !isSettled(sim); i++) stepSimulation(sim, 1 / 60)
    if (sim.firstContactId !== chosenBallId) {
      // 降级（2026-08-18）：原线路会"打错球"（九/十球顺序制必犯规）。
      // 顺序搜索合法杆：① 直推目标球（中心线，引擎验证首碰）→ ② 一库 kick
      // （mirrorPoint 镜像目标球，先碰库反弹再碰目标——真实台球打贴死球的唯一合法手段）
      // → ③ 兜底直推（贴死局面的最后手段，可能犯规但至少有进展意图）。
      // 该杆不是进袋尝试：清掉原候选的十球/14.1 叫袋声明（残留声明会被判未按声明犯规）
      call = undefined
      const pool = targets
        .map((id) => balls.find((b) => b.id === id))
        .filter((b): b is Ball => !!b && b.inPlay)
      const sorted = [...pool].sort((a, b) => vDist(a.pos, cuePos) - vDist(b.pos, cuePos))
      let degraded = false
      for (const t of sorted) {
        if (isPathBlocked(cuePos, vNorm(vSub(t.pos, cuePos)), vDist(t.pos, cuePos), [0, t.id], balls, table.ballRadius)) continue
        const aimDir = vNorm(vSub(t.pos, cuePos))
        const aimDist = vDist(t.pos, cuePos)
        const vObj = distToRail(t.pos, aimDir, table) * FRICTION_K + MIN_STOP_SPEED + 60
        const power = Math.min(Math.max((vObj / TRANSFER + FRICTION_K * aimDist) / MAX_SHOT_SPEED, 0.25), 0.9)
        const vs = createSimulation(balls, table)
        shoot(vs, aimDir, power)
        for (let i = 0; i < 20000 && !isSettled(vs); i++) stepSimulation(vs, 1 / 60)
        if (vs.firstContactId === t.id) {
          finalDir = aimDir
          finalPower = power
          degraded = true
          break
        }
      }
      if (!degraded) {
        // ② 一库/两库 kick：镜像点瞄准（与翻袋同源几何），引擎验证首碰目标球
        for (const t of sorted) {
          for (const rail1 of table.rails) {
            const kicks: Array<{ dir: Vec2; len: number }> = []
            const m1 = mirrorPoint(t.pos, rail1)
            kicks.push({ dir: vNorm(vSub(m1, cuePos)), len: vDist(m1, cuePos) })
            for (const rail2 of table.rails) {
              if (rail2 === rail1) continue
              const m2 = mirrorPoint(mirrorPoint(t.pos, rail2), rail1)
              kicks.push({ dir: vNorm(vSub(m2, cuePos)), len: vDist(m2, cuePos) })
            }
            for (const k of kicks) {
              if (isPathBlocked(cuePos, k.dir, k.len, [0, t.id], balls, table.ballRadius)) continue
              const vObj = k.len * FRICTION_K + MIN_STOP_SPEED + 120 // 碰库损耗 + 反弹行程余量
              const power = Math.min(Math.max((vObj / TRANSFER + FRICTION_K * k.len) / MAX_SHOT_SPEED, 0.3), 0.95)
              const vs = createSimulation(balls, table)
              shoot(vs, k.dir, power)
              for (let i = 0; i < 20000 && !isSettled(vs); i++) stepSimulation(vs, 1 / 60)
              if (vs.firstContactId === t.id) {
                finalDir = k.dir
                finalPower = power
                degraded = true
                break
              }
            }
            if (degraded) break
          }
          if (degraded) break
        }
      }
      if (!degraded && sorted[0]) {
        // ③ 兜底：直推最近目标球（引擎验证已失败，接受可能犯规）
        const aimDir = vNorm(vSub(sorted[0].pos, cuePos))
        const aimDist = vDist(sorted[0].pos, cuePos)
        const vObj = distToRail(sorted[0].pos, aimDir, table) * FRICTION_K + MIN_STOP_SPEED + 60
        finalDir = aimDir
        finalPower = Math.min(Math.max((vObj / TRANSFER + FRICTION_K * aimDist) / MAX_SHOT_SPEED, 0.25), 0.9)
      }
    }
  }

  return {
    dir: finalDir,
    power: finalPower,
    call
  }
}
