const CODE_CHARS = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ'
export function generateRoomCode(): string {
  let s = ''
  for (let i = 0; i < 4; i++) s += CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)]
  return s
}

import type { Vec2 } from '../physics/vec'
import type { Ball } from '../types'
import type { GameState } from '../rules/eightball'

export type PeerMsg =
  | { type: 'hello'; role: 'host' | 'guest' }
  | { type: 'shot'; dir: Vec2; power: number; tip?: { x: number; y: number } }
  | { type: 'place-cue'; pos: Vec2 }
  | { type: 'state'; balls: Ball[]; gameState: GameState }
  | { type: 'restart' }
  | { type: 'leave' }

export type ClientMsg =
  | { type: 'create-room' }
  | { type: 'join-room'; room: string; token?: string }
  | { type: 'relay'; room: string; payload: PeerMsg }

export type ServerMsg =
  | { type: 'room-created'; room: string }
  | { type: 'room-joined'; room: string; token: string }
  | { type: 'room-full' }
  | { type: 'room-not-found' }
  | { type: 'peer'; payload: PeerMsg }
  | { type: 'peer-left' }
  | { type: 'room-closed' }
  | { type: 'pong' }

export function encode(msg: ClientMsg | ServerMsg | PeerMsg): string {
  return JSON.stringify(msg)
}

const PEER_TYPES = new Set(['hello', 'shot', 'place-cue', 'state', 'restart', 'leave'])
const CLIENT_TYPES = new Set(['create-room', 'join-room', 'relay'])
const SERVER_TYPES = new Set(['room-created', 'room-joined', 'room-full', 'room-not-found', 'peer', 'peer-left', 'room-closed', 'pong'])

function parse<T>(raw: string, types: Set<string>): T | null {
  try {
    const m = JSON.parse(raw) as { type?: unknown }
    if (typeof m !== 'object' || m === null || typeof m.type !== 'string' || !types.has(m.type)) return null
    return m as T
  } catch {
    return null
  }
}

export function decodeClient(raw: string): ClientMsg | null {
  return parse<ClientMsg>(raw, CLIENT_TYPES)
}
export function decodeServer(raw: string): ServerMsg | null {
  return parse<ServerMsg>(raw, SERVER_TYPES)
}
export function decodePeer(raw: string): PeerMsg | null {
  return parse<PeerMsg>(raw, PEER_TYPES)
}
