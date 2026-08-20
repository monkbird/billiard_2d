const CODE_CHARS = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ'
export function generateRoomCode(): string {
  let s = ''
  for (let i = 0; i < 4; i++) s += CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)]
  return s
}

import type { Vec2 } from '../physics/vec'
import type { Ball } from '../types'
import type { GameState, Rule } from '../rules/types'

export type PeerMsg =
  | { type: 'hello'; role: 'host' | 'guest' }
  | { type: 'shot'; dir: Vec2; power: number; tip?: { x: number; y: number }; call?: { ballId: number; pocket: number } | null }
  | { type: 'pick-pocket'; pocketIndex: number }
  | { type: 'place-cue'; pos: Vec2 }
  | { type: 'state'; balls: Ball[]; gameState: GameState }
  | { type: 'free-ball'; ballId: number }
  | { type: 'color-on'; ballId: number }
  | { type: 'declare-push-out' }
  | { type: 'choice-accept' }
  | { type: 'choice-pass' }
  | { type: 'break-accept' }
  | { type: 'break-replay' }
  | { type: 'break-eight-spot' }
  | { type: 'break-eight-rerack' }
  | { type: 'miss-rerack' }
  | { type: 'miss-accept' }
  | { type: 'restart' }
  | { type: 'leave' }

export type ClientMsg =
  | { type: 'create-room'; rule: Rule }
  | { type: 'join-room'; room: string; rule: Rule; token?: string }
  | { type: 'relay'; room: string; payload: PeerMsg }

export type ServerMsg =
  | { type: 'room-created'; room: string }
  | { type: 'room-joined'; room: string; token: string; rule: Rule }
  | { type: 'room-full' }
  | { type: 'room-not-found' }
  | { type: 'peer'; payload: PeerMsg }
  | { type: 'peer-left' }
  | { type: 'room-closed' }
  | { type: 'pong' }

export function encode(msg: ClientMsg | ServerMsg | PeerMsg): string {
  return JSON.stringify(msg)
}

const PEER_TYPES = new Set(['hello', 'shot', 'pick-pocket', 'place-cue', 'state', 'free-ball', 'color-on', 'declare-push-out', 'choice-accept', 'choice-pass', 'break-accept', 'break-replay', 'break-eight-spot', 'break-eight-rerack', 'miss-rerack', 'miss-accept', 'restart', 'leave'])
const CLIENT_TYPES = new Set(['create-room', 'join-room', 'relay'])
const SERVER_TYPES = new Set(['room-created', 'room-joined', 'room-full', 'room-not-found', 'peer', 'peer-left', 'room-closed', 'pong'])

function parse(raw: string, types: Set<string>): Record<string, unknown> | null {
  try {
    const m = JSON.parse(raw) as unknown
    if (typeof m !== 'object' || m === null || typeof (m as { type?: unknown }).type !== 'string' || !types.has((m as { type: string }).type)) return null
    return m as Record<string, unknown>
  } catch {
    return null
  }
}

// 载荷校验：只校验 type 的旧实现对畸形消息（如 balls:'garbage'）原样放行，
// 对端渲染/物理读取时一击崩溃。按类型检查必填字段与值域（对已知字段放行额外字段，便于演进）
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
const isInt = (v: unknown): v is number => isNum(v) && Number.isInteger(v)
const isStr = (v: unknown): v is string => typeof v === 'string'
const isBallId = (v: unknown): v is number => isInt(v) && v >= 0 && v <= 21
const isObjectBallId = (v: unknown): v is number => isInt(v) && v >= 1 && v <= 21
function isVec(v: unknown): v is Vec2 {
  return !!v && typeof v === 'object' && isNum((v as Vec2).x) && isNum((v as Vec2).y)
}
// 叫袋声明（十球/14.1）：{ ballId, pocket } 均可空字段放行（break/自由球无需声明）
function isCall(v: unknown): v is { ballId: number; pocket: number } {
  return !!v && typeof v === 'object' &&
    isInt((v as { ballId?: unknown }).ballId) && (v as { ballId: number }).ballId >= 1 && (v as { ballId: number }).ballId <= 21 &&
    isInt((v as { pocket?: unknown }).pocket) && (v as { pocket: number }).pocket >= 0 && (v as { pocket: number }).pocket <= 5
}
// 玩法规则登记集合：create/join 携带 rule，服务器按此登记房间规则并随 room-joined 回传
function isRule(v: unknown): v is Rule {
  return v === 'eightball' || v === 'nineball' || v === 'tenball' || v === 'snooker' || v === 'straight' || v === 'onepocket'
}
function isBall(v: unknown): v is Ball {
  if (!v || typeof v !== 'object') return false
  const b = v as Record<string, unknown>
  return isBallId(b.id) && isVec(b.pos) && isVec(b.vel) && isNum(b.radius) && b.radius > 0 && b.radius <= 100 && typeof b.inPlay === 'boolean'
}
// 判别联合按 rule 校验变体字段：八球查 groups/streak，九球查 onBreak，十球/14.1 查 called，
// 斯诺克查计分局内字段，一袋球查双袋口对局字段；未登记规则拒绝（防伪造/演进期畸形载荷）。公共字段统一先查
function isGameState(v: unknown): v is GameState {
  if (!v || typeof v !== 'object') return false
  const g = v as Record<string, unknown>
  if (g.rule !== 'eightball' && g.rule !== 'nineball' && g.rule !== 'tenball' &&
      g.rule !== 'snooker' && g.rule !== 'straight' && g.rule !== 'onepocket') return false
  const baseOk = (g.mode === 'pvp' || g.mode === 'ai' || g.mode === 'online') &&
    (g.phase === 'break' || g.phase === 'play' || g.phase === 'free-ball' || g.phase === 'pick-pocket' || g.phase === 'game-over') &&
    (g.currentPlayer === 0 || g.currentPlayer === 1) &&
    Array.isArray(g.pocketed) && g.pocketed.every(isObjectBallId) && new Set(g.pocketed).size === g.pocketed.length &&
    (g.winner === null || g.winner === 0 || g.winner === 1) &&
    isStr(g.message) && typeof g.needsRerack === 'boolean' &&
    Array.isArray(g.scores) && g.scores.length === 2 && g.scores.every(isNum)
  if (!baseOk) return false
  switch (g.rule) {
    case 'eightball':
      return Array.isArray(g.groups) && g.groups.length === 2 &&
        g.groups.every((group) => group === null || group === 'solid' || group === 'stripe') &&
        isInt(g.streak) && g.streak >= 0 && (g.called === null || isCall(g.called)) &&
        typeof g.breakChoicePending === 'boolean' && (g.breakChoicePlayer === 0 || g.breakChoicePlayer === 1) &&
        typeof g.breakCueBehindHead === 'boolean' && Array.isArray(g.spotPending) && g.spotPending.every(isNum)
    case 'nineball':
      return typeof g.onBreak === 'boolean' &&
        Array.isArray(g.spotPending) && g.spotPending.every(isNum) &&
        Array.isArray(g.foulStreaks) && g.foulStreaks.length === 2 && g.foulStreaks.every((n) => isInt(n) && n >= 0 && n <= 3) &&
        typeof g.pushOutAvailable === 'boolean' && typeof g.pushOutActive === 'boolean' &&
        typeof g.choicePending === 'boolean' && (g.choiceShooter === 0 || g.choiceShooter === 1)
    case 'tenball':
      return (g.called === null || isCall(g.called)) &&
        Array.isArray(g.spotPending) && g.spotPending.every(isNum) &&
        Array.isArray(g.foulStreaks) && g.foulStreaks.length === 2 && g.foulStreaks.every((n) => isInt(n) && n >= 0 && n <= 3) &&
        typeof g.pushOutAvailable === 'boolean' && typeof g.pushOutActive === 'boolean' &&
        typeof g.choicePending === 'boolean' && (g.choiceShooter === 0 || g.choiceShooter === 1)
    case 'straight':
      return isNum(g.target) && (g.breakBallId === null || isNum(g.breakBallId)) &&
        (g.called === null || isCall(g.called)) &&
        Array.isArray(g.spotPending) && g.spotPending.every(isNum) &&
        Array.isArray(g.foulStreaks) && g.foulStreaks.length === 2 && g.foulStreaks.every((n) => isInt(n) && n >= 0 && n <= 2) &&
        typeof g.breakChoicePending === 'boolean' && (g.breakFoulPlayer === 0 || g.breakFoulPlayer === 1) &&
        typeof g.fullRerack === 'boolean'
    case 'snooker':
      return isNum(g.redsLeft) && (g.colorOn === null || isNum(g.colorOn)) &&
        (g.freeBall === null || isNum(g.freeBall)) && typeof g.freeBallPending === 'boolean' &&
        Array.isArray(g.spotPending) && g.spotPending.every(isNum) &&
        isNum(g.currentColorIdx) && typeof g.colorSeqActive === 'boolean' &&
        typeof g.replayBlack === 'boolean' && typeof g.missPending === 'boolean' &&
        (g.missFoulPlayer === 0 || g.missFoulPlayer === 1)
    case 'onepocket':
      return Array.isArray(g.pockets) && g.pockets.length === 2 &&
        g.pockets.every((p) => p === null || isNum(p)) &&
        Array.isArray(g.ballsToWin) && g.ballsToWin.length === 2 && g.ballsToWin.every(isNum) &&
        Array.isArray(g.pocketedBy) && g.pocketedBy.length === 2 &&
        g.pocketedBy.every((arr) => Array.isArray(arr) && arr.every(isNum)) &&
        typeof g.spotFromPocket === 'boolean' &&
        Array.isArray(g.spotPending) && g.spotPending.every(isNum)
  }
  return false
}

function decodePeerInner(m: Record<string, unknown>): PeerMsg | null {
  switch (m.type) {
    case 'hello':
      return m.role === 'host' || m.role === 'guest' ? m as PeerMsg : null
    case 'shot':
      return isVec(m.dir) && Math.hypot(m.dir.x, m.dir.y) > 1e-9 &&
        isNum(m.power) && m.power >= 0 && m.power <= 1 &&
        (m.tip === undefined || (isVec(m.tip) && Math.abs(m.tip.x) <= 0.7 && Math.abs(m.tip.y) <= 0.7)) &&
        (m.call === undefined || m.call === null || isCall(m.call)) ? m as PeerMsg : null
    case 'pick-pocket':
      return m.pocketIndex === 1 || m.pocketIndex === 3 ? m as PeerMsg : null
    case 'free-ball':
      return isInt(m.ballId) && m.ballId >= 16 && m.ballId <= 21 ? m as PeerMsg : null
    case 'color-on':
      return isInt(m.ballId) && m.ballId >= 16 && m.ballId <= 21 ? m as PeerMsg : null
    case 'miss-rerack':
    case 'miss-accept':
    case 'declare-push-out':
    case 'choice-accept':
    case 'choice-pass':
    case 'break-accept':
    case 'break-replay':
    case 'break-eight-spot':
    case 'break-eight-rerack':
      return m as PeerMsg
    case 'place-cue':
      return isVec(m.pos) ? m as PeerMsg : null
    case 'state':
      if (!Array.isArray(m.balls) || !m.balls.every(isBall) || !isGameState(m.gameState)) return null
      {
        const ids = m.balls.map((b) => b.id)
        const maxId = m.gameState.rule === 'nineball' ? 9 : m.gameState.rule === 'tenball' ? 10 :
          m.gameState.rule === 'snooker' ? 21 : 15
        return ids.includes(0) && new Set(ids).size === ids.length && ids.every((id) => id <= maxId) ? m as PeerMsg : null
      }
    case 'restart':
    case 'leave':
      return m as PeerMsg
  }
  return null
}

function decodeClientInner(m: Record<string, unknown>): ClientMsg | null {
  switch (m.type) {
    case 'create-room':
      return isRule(m.rule) ? m as ClientMsg : null
    case 'join-room':
      return isStr(m.room) && isRule(m.rule) && (m.token === undefined || isStr(m.token)) ? m as ClientMsg : null
    case 'relay':
      return isStr(m.room) && !!m.payload && typeof m.payload === 'object' && decodePeerInner(m.payload as Record<string, unknown>) ? m as ClientMsg : null
  }
  return null
}

function decodeServerInner(m: Record<string, unknown>): ServerMsg | null {
  switch (m.type) {
    case 'room-created':
      return isStr(m.room) ? m as ServerMsg : null
    case 'room-joined':
      return isStr(m.room) && isStr(m.token) && isRule(m.rule) ? m as ServerMsg : null
    case 'peer':
      return !!m.payload && typeof m.payload === 'object' && decodePeerInner(m.payload as Record<string, unknown>) ? m as ServerMsg : null
    case 'room-full':
    case 'room-not-found':
    case 'peer-left':
    case 'room-closed':
    case 'pong':
      return m as ServerMsg
  }
  return null
}

export function decodeClient(raw: string): ClientMsg | null {
  const m = parse(raw, CLIENT_TYPES)
  return m ? decodeClientInner(m) : null
}
export function decodeServer(raw: string): ServerMsg | null {
  const m = parse(raw, SERVER_TYPES)
  return m ? decodeServerInner(m) : null
}
export function decodePeer(raw: string): PeerMsg | null {
  const m = parse(raw, PEER_TYPES)
  return m ? decodePeerInner(m) : null
}
