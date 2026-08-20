import { describe, expect, it } from 'vitest'
import { generateRoomCode } from './protocol'
import { encode, decodeClient, decodeServer, decodePeer } from './protocol'
import type { PeerMsg, ClientMsg, ServerMsg } from './protocol'
import type { Ball } from '../types'
import type { GameState } from '../rules/eightball'
import type { GameState as UnionGameState } from '../rules/types'

describe('generateRoomCode', () => {
  it('生成 4 位且排除易混淆字符 0/O/1/I', () => {
    for (let i = 0; i < 50; i++) {
      const code = generateRoomCode()
      expect(code).toMatch(/^[2-9A-HJ-NP-Z]{4}$/)
    }
  })
})

const ball = (id: number, x: number, y: number): Ball => ({ id, pos: { x, y }, vel: { x: 0, y: 0 }, radius: 13, inPlay: true })
const gs: GameState = { rule: 'eightball', mode: 'online', phase: 'break', currentPlayer: 0, groups: [null, null], pocketed: [], winner: null, message: 'm', needsRerack: false, scores: [0, 0], streak: 0, called: null,
  breakChoicePending: false, breakChoicePlayer: 0, breakCueBehindHead: false, spotPending: [] }

describe('协议编解码', () => {
  it('对局层消息 round-trip', () => {
    const msgs: PeerMsg[] = [
      { type: 'hello', role: 'guest' },
      { type: 'shot', dir: { x: 0.6, y: 0.8 }, power: 0.5 },
      { type: 'place-cue', pos: { x: 100, y: 200 } },
      { type: 'state', balls: [ball(0, 1, 2)], gameState: gs },
      { type: 'free-ball', ballId: 21 },
      { type: 'color-on', ballId: 20 },
      { type: 'declare-push-out' },
      { type: 'choice-accept' },
      { type: 'choice-pass' },
      { type: 'break-accept' },
      { type: 'break-replay' },
      { type: 'break-eight-spot' },
      { type: 'break-eight-rerack' },
      { type: 'miss-rerack' },
      { type: 'miss-accept' },
      { type: 'restart' },
      { type: 'leave' }
    ]
    for (const m of msgs) {
      expect(decodePeer(encode(m))).toEqual(m)
    }
  })

  it('连接层消息 round-trip', () => {
    const client: ClientMsg = { type: 'join-room', room: 'ABCD', rule: 'eightball', token: 't1' }
    expect(decodeClient(encode(client))).toEqual(client)
    expect(decodeClient(encode({ type: 'create-room', rule: 'eightball' }))).toEqual({ type: 'create-room', rule: 'eightball' })
    const server: ServerMsg = { type: 'room-joined', room: 'ABCD', token: 't1', rule: 'eightball' }
    expect(decodeServer(encode(server))).toEqual(server)
  })

  it('shot 消息携带可选 call(叫袋声明,十球/14.1)', () => {
    const m: PeerMsg = { type: 'shot', dir: { x: 1, y: 0 }, power: 0.5, call: { ballId: 3, pocket: 1 } }
    expect(decodePeer(encode(m))).toEqual(m)
    const none: PeerMsg = { type: 'shot', dir: { x: 1, y: 0 }, power: 0.5, call: null }
    expect(decodePeer(encode(none))).toEqual(none)
    expect(decodePeer('{"type":"shot","dir":{"x":1,"y":0},"power":0.5,"call":{"ballId":"x","pocket":1}}')).toBeNull()
  })

  it('shot 消息携带可选 tip', () => {
    const m: PeerMsg = { type: 'shot', dir: { x: 1, y: 0 }, power: 0.5, tip: { x: -0.3, y: 0.5 } }
    expect(decodePeer(encode(m))).toEqual(m)
    const plain: PeerMsg = { type: 'shot', dir: { x: 1, y: 0 }, power: 0.5 }
    expect(decodePeer(encode(plain))).toEqual(plain)
  })

  // —— Task 20: 联机协议扩展（rule / shot.call / pick-pocket）——
  it('shot 消息携带 call 声明(编码解码往返)', () => {
    const raw = encode({ type: 'shot', dir: { x: 1, y: 0 }, power: 0.5, call: { ballId: 3, pocket: 2 } })
    const msg = decodePeer(raw)
    expect(msg?.type === 'shot' && msg.call).toEqual({ ballId: 3, pocket: 2 })
  })

  it('pick-pocket 消息编码解码', () => {
    const raw = encode({ type: 'pick-pocket', pocketIndex: 1 })
    expect(decodePeer(raw)).toEqual({ type: 'pick-pocket', pocketIndex: 1 })
    // 畸形载荷拒绝
    expect(decodePeer('{"type":"pick-pocket"}')).toBeNull()
    expect(decodePeer('{"type":"pick-pocket","pocketIndex":"x"}')).toBeNull()
  })

  // —— Task 21: 斯诺克自由球改选同步（guest 改选 → host 权威结算用对 designation）——
  it('free-ball 消息编码解码(改选指定彩球)', () => {
    const raw = encode({ type: 'free-ball', ballId: 16 })
    expect(decodePeer(raw)).toEqual({ type: 'free-ball', ballId: 16 })
    // 畸形载荷拒绝
    expect(decodePeer('{"type":"free-ball"}')).toBeNull()
    expect(decodePeer('{"type":"free-ball","ballId":"x"}')).toBeNull()
    expect(decodePeer('{"type":"free-ball","ballId":4}')).toBeNull()
  })

  it('create-room 消息携带 rule(编码解码往返)', () => {
    const raw = encode({ type: 'create-room', rule: 'snooker' })
    expect(decodeClient(raw)).toEqual({ type: 'create-room', rule: 'snooker' })
    // 缺 rule / 未登记规则拒绝
    expect(decodeClient('{"type":"create-room"}')).toBeNull()
    expect(decodeClient('{"type":"create-room","rule":"kicker"}')).toBeNull()
  })

  it('join-room 携带 rule；room-joined 响应回传 rule', () => {
    const join = encode({ type: 'join-room', room: 'ABCD', rule: 'tenball' })
    expect(decodeClient(join)).toEqual({ type: 'join-room', room: 'ABCD', rule: 'tenball' })
    const joined = encode({ type: 'room-joined', room: 'ABCD', token: 't1', rule: 'tenball' })
    expect(decodeServer(joined)).toEqual({ type: 'room-joined', room: 'ABCD', token: 't1', rule: 'tenball' })
    expect(decodeServer('{"type":"room-joined","room":"ABCD","token":"t1","rule":"garbage"}')).toBeNull()
  })

  it('state 消息接受全部玩法状态(tenball/straight 含 called 字段)', () => {
    const states: UnionGameState[] = [
      { rule: 'tenball', mode: 'online', phase: 'play', currentPlayer: 0, pocketed: [], winner: null, message: 'm', needsRerack: false, scores: [0, 0], called: { ballId: 3, pocket: 1 }, spotPending: [], foulStreaks: [0, 0], pushOutAvailable: false, pushOutActive: false, choicePending: false, choiceShooter: 0 },
      { rule: 'straight', mode: 'online', phase: 'play', currentPlayer: 0, pocketed: [], winner: null, message: 'm', needsRerack: false, scores: [0, 0], target: 150, breakBallId: null, called: null, spotPending: [], foulStreaks: [0, 0], breakChoicePending: false, breakFoulPlayer: 0, fullRerack: false },
      { rule: 'snooker', mode: 'online', phase: 'play', currentPlayer: 0, pocketed: [], winner: null, message: 'm', needsRerack: false, scores: [0, 0], redsLeft: 15, colorOn: null, freeBall: null, freeBallPending: false, spotPending: [], currentColorIdx: 1, colorSeqActive: false, replayBlack: false, missPending: false, missFoulPlayer: 0 },
      { rule: 'onepocket', mode: 'online', phase: 'play', currentPlayer: 0, pocketed: [], winner: null, message: 'm', needsRerack: false, scores: [0, 0], pockets: [null, null], ballsToWin: [8, 8], pocketedBy: [[], []], spotFromPocket: false, spotPending: [] }
    ]
    for (const s of states) {
      const m: PeerMsg = { type: 'state', balls: [ball(0, 1, 2)], gameState: s }
      expect(decodePeer(encode(m))).toEqual(m)
    }
    // called 字段畸形 / 未登记规则拒绝
    expect(decodePeer('{"type":"state","balls":[],"gameState":{"rule":"tenball","mode":"online","phase":"play","currentPlayer":0,"pocketed":[],"winner":null,"message":"m","needsRerack":false,"scores":[0,0],"called":{"ballId":"x","pocket":1}}}')).toBeNull()
    expect(decodePeer('{"type":"state","balls":[],"gameState":{"rule":"billiards","mode":"online","phase":"play","currentPlayer":0,"pocketed":[],"winner":null,"message":"m","needsRerack":false,"scores":[0,0]}}')).toBeNull()
  })

  it('非法 JSON 与未知 type 返回 null', () => {
    expect(decodePeer('not json')).toBeNull()
    expect(decodePeer('{"type":"bogus"}')).toBeNull()
    expect(decodeClient('{"type":"create-room","rule":"eightball"}')).toEqual({ type: 'create-room', rule: 'eightball' })
    expect(decodeClient('{"type":"nope"}')).toBeNull()
  })

  it('畸形载荷被拒绝（只校验 type 会放行导致对端崩溃）', () => {
    // 畸形消息直接 JSON 字符串构造（绕开 TS 类型，模拟网络任意输入）
    // state：balls 非数组 / gameState 残缺 —— 旧实现对端渲染/物理读取时一击崩溃
    expect(decodePeer('{"type":"state","balls":"garbage","gameState":{}}')).toBeNull()
    expect(decodePeer('{"type":"state","balls":[],"gameState":null}')).toBeNull()
    expect(decodePeer('{"type":"state","balls":[{"id":"x","pos":null}],"gameState":{}}')).toBeNull()
    // 球 id 必须唯一、含白球且落在当前玩法范围；半径与状态枚举也不能任意伪造
    expect(decodePeer(encode({ type: 'state', balls: [ball(0, 1, 2), ball(0, 3, 4)], gameState: gs }))).toBeNull()
    expect(decodePeer(encode({ type: 'state', balls: [ball(16, 1, 2)], gameState: gs }))).toBeNull()
    expect(decodePeer(encode({ type: 'state', balls: [{ ...ball(0, 1, 2), radius: -1 }], gameState: gs }))).toBeNull()
    expect(decodePeer(JSON.stringify({ type: 'state', balls: [ball(0, 1, 2)], gameState: { ...gs, phase: 'bogus' } }))).toBeNull()
    // shot：dir/power 缺失或非数字
    expect(decodePeer('{"type":"shot","power":0.5}')).toBeNull()
    expect(decodePeer('{"type":"shot","dir":{"x":1,"y":0},"power":"fast"}')).toBeNull()
    // hello：role 非法
    expect(decodePeer('{"type":"hello","role":"hacker"}')).toBeNull()
    // server 层：room-joined 缺 token、peer 载荷畸形
    expect(decodeServer('{"type":"room-joined","room":"ABCD"}')).toBeNull()
    expect(decodeServer('{"type":"peer","payload":{"type":"state","balls":[],"gameState":null}}')).toBeNull()
    // client 层：join-room 缺 room、relay 载荷畸形
    expect(decodeClient('{"type":"join-room"}')).toBeNull()
    expect(decodeClient('{"type":"relay","room":"ABCD","payload":{"type":"bogus"}}')).toBeNull()
  })
})
