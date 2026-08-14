import { describe, expect, it } from 'vitest'
import { generateRoomCode } from './protocol'
import { encode, decodeClient, decodeServer, decodePeer } from './protocol'
import type { PeerMsg, ClientMsg, ServerMsg } from './protocol'
import type { Ball } from '../types'
import type { GameState } from '../rules/eightball'

describe('generateRoomCode', () => {
  it('生成 4 位且排除易混淆字符 0/O/1/I', () => {
    for (let i = 0; i < 50; i++) {
      const code = generateRoomCode()
      expect(code).toMatch(/^[2-9A-HJ-NP-Z]{4}$/)
    }
  })
})

const ball = (id: number, x: number, y: number): Ball => ({ id, pos: { x, y }, vel: { x: 0, y: 0 }, radius: 13, inPlay: true })
const gs: GameState = { mode: 'online', phase: 'break', currentPlayer: 0, groups: [null, null], pocketed: [], winner: null, message: 'm', needsRerack: false, scores: [0, 0], streak: 0 }

describe('协议编解码', () => {
  it('对局层消息 round-trip', () => {
    const msgs: PeerMsg[] = [
      { type: 'hello', role: 'guest' },
      { type: 'shot', dir: { x: 0.6, y: 0.8 }, power: 0.5 },
      { type: 'place-cue', pos: { x: 100, y: 200 } },
      { type: 'state', balls: [ball(0, 1, 2)], gameState: gs },
      { type: 'restart' },
      { type: 'leave' }
    ]
    for (const m of msgs) {
      expect(decodePeer(encode(m))).toEqual(m)
    }
  })

  it('连接层消息 round-trip', () => {
    const client: ClientMsg = { type: 'join-room', room: 'ABCD', token: 't1' }
    expect(decodeClient(encode(client))).toEqual(client)
    expect(decodeClient(encode({ type: 'create-room' }))).toEqual({ type: 'create-room' })
    const server: ServerMsg = { type: 'room-joined', room: 'ABCD', token: 't1' }
    expect(decodeServer(encode(server))).toEqual(server)
  })

  it('shot 消息携带可选 tip', () => {
    const m: PeerMsg = { type: 'shot', dir: { x: 1, y: 0 }, power: 0.5, tip: { x: -0.3, y: 0.5 } }
    expect(decodePeer(encode(m))).toEqual(m)
    const plain: PeerMsg = { type: 'shot', dir: { x: 1, y: 0 }, power: 0.5 }
    expect(decodePeer(encode(plain))).toEqual(plain)
  })

  it('非法 JSON 与未知 type 返回 null', () => {
    expect(decodePeer('not json')).toBeNull()
    expect(decodePeer('{"type":"bogus"}')).toBeNull()
    expect(decodeClient('{"type":"create-room"}')).toEqual({ type: 'create-room' })
    expect(decodeClient('{"type":"nope"}')).toBeNull()
  })
})
