import { describe, expect, it } from 'vitest'
import { NetConn } from './netConn'
import type { SocketLike } from './netConn'
import type { Ball } from '../types'
import type { GameState } from '../rules/eightball'

const ball = (id: number, x: number, y: number): Ball => ({ id, pos: { x, y }, vel: { x: 0, y: 0 }, radius: 13, inPlay: true })
const gs: GameState = { rule: 'eightball', mode: 'online', phase: 'break', currentPlayer: 0, groups: [null, null], pocketed: [], winner: null, message: 'm', needsRerack: false, scores: [0, 0], streak: 0, called: null,
  breakChoicePending: false, breakChoicePlayer: 0, breakCueBehindHead: false, spotPending: [] }

class FakeSocket implements SocketLike {
  sent: string[] = []
  onopen: (() => void) | null = null
  onmessage: ((e: { data: string }) => void) | null = null
  onclose: (() => void) | null = null
  onerror: (() => void) | null = null
  closed = false
  private opened = false
  send(d: string): void {
    // 模拟真实浏览器：非 OPEN 状态（CONNECTING/CLOSED）下 send() 抛 InvalidStateError
    if (!this.opened) throw new Error('InvalidStateError: send on closed socket')
    this.sent.push(d)
  }
  close(): void { this.closed = true; this.onclose?.() }
  open(): void { this.opened = true; this.onopen?.() }
  recv(d: string): void { this.onmessage?.({ data: d }) }
}

function make(over: Partial<ConstructorParameters<typeof NetConn>[0]> = {}) {
  const socket = new FakeSocket()
  const events: string[] = []
  // rule 显式传入（缺省会触发构造告警；既有用例不测默认值路径）
  const conn = new NetConn({
    url: 'ws://x', role: 'guest', room: 'ABCD', token: 't', rule: 'eightball',
    createSocket: () => socket,
    retryBaseMs: 5, maxRetries: 3,
    ...over
  })
  conn.start()
  return { conn, socket, events }
}

describe('NetConn', () => {
  it('连接后发送 join-room（guest 带 token）', () => {
    const { socket } = make()
    socket.open()
    const join = JSON.parse(socket.sent[0])
    expect(join).toEqual({ type: 'join-room', room: 'ABCD', rule: 'eightball', token: 't' })
  })

  it('host 创建房间后等待 room-created，再发 hello', () => {
    const { socket, conn } = make({ role: 'host' })
    socket.open()
    expect(JSON.parse(socket.sent[0])).toEqual({ type: 'create-room', rule: 'eightball' })
    socket.recv(JSON.stringify({ type: 'room-created', room: 'EFGH' }))
    expect(conn.roomCode).toBe('EFGH')
    const hello = socket.sent[1]
    expect(JSON.parse(hello)).toEqual({ type: 'relay', room: 'EFGH', payload: { type: 'hello', role: 'host' } })
  })

  // —— Task 21: 房间 rule 由服务器回传(创建方决定),guest 以回传值为准 ——
  it('room-joined 回传 rule 时触发 onRule(非默认八球)', () => {
    const { socket, conn } = make()
    const rules: string[] = []
    conn.on({ onRule: (r) => rules.push(r) })
    socket.open()
    socket.recv(JSON.stringify({ type: 'room-joined', room: 'ABCD', token: 't', rule: 'snooker' }))
    expect(rules).toEqual(['snooker'])
  })

  // room-created 到达时状态已是 connected(setStatus 不变不触发 App 重渲染),
  // 房间码若不单独通知,host 界面永远显示空房间码(两浏览器验证实测复现)——必须显式事件
  it('room-created 触发 onRoomCreated(房间码就绪通知)', () => {
    const { socket, conn } = make({ role: 'host' })
    const rooms: string[] = []
    conn.on({ onRoomCreated: (r) => rooms.push(r) })
    socket.open()
    socket.recv(JSON.stringify({ type: 'room-created', room: 'EFGH' }))
    expect(rooms).toEqual(['EFGH'])
  })

  it('create-room / join-room 携带构造时传入的 rule(联机静默八球防线)', () => {
    const { socket } = make({ role: 'host', rule: 'snooker' })
    socket.open()
    expect(JSON.parse(socket.sent[0])).toEqual({ type: 'create-room', rule: 'snooker' })
    const guest = make({ role: 'guest', rule: 'onepocket' })
    guest.socket.open()
    expect(JSON.parse(guest.socket.sent[0]).rule).toBe('onepocket')
  })

  it('收到 peer state 触发 onState；其他 peer 消息走 onPeer', () => {
    const { socket, conn } = make()
    const states: unknown[] = []
    const peers: unknown[] = []
    conn.on({ onState: (s) => states.push(s), onPeer: (m) => peers.push(m) })
    socket.open()
    socket.recv(JSON.stringify({ type: 'peer', payload: { type: 'state', balls: [ball(0, 1, 2)], gameState: gs } }))
    socket.recv(JSON.stringify({ type: 'peer', payload: { type: 'restart' } }))
    expect(states).toHaveLength(1)
    expect(peers).toHaveLength(1)
    expect(peers[0]).toEqual({ type: 'restart' })
  })

  it('peer-left 与 room-closed 分发事件', () => {
    const { socket, conn } = make()
    const got: string[] = []
    conn.on({ onPeerLeft: () => got.push('left'), onRoomClosed: () => got.push('closed') })
    socket.open()
    socket.recv(JSON.stringify({ type: 'peer-left' }))
    socket.recv(JSON.stringify({ type: 'room-closed' }))
    expect(got).toEqual(['left', 'closed'])
  })

  it('断线自动重连：退避重试，重连后重新 join 并回传 token', () => {
    const sockets: FakeSocket[] = []
    make({ createSocket: () => { const s = new FakeSocket(); sockets.push(s); return s } })
    sockets[0].open()
    // 首次 join 拿到的 token 保存在客户端，重连时必须回传（服务端只认原 token 取回槽位）
    sockets[0].recv(JSON.stringify({ type: 'room-joined', room: 'ABCD', token: 'tok-1', rule: 'eightball' }))
    sockets[0].close() // 触发重连
    return new Promise<void>((resolve) => {
      setTimeout(() => {
        expect(sockets.length).toBeGreaterThan(1)
        sockets[1].open()
        const join = JSON.parse(sockets[1].sent[0])
        expect(join.type).toBe('join-room')
        expect(join.token).toBe('tok-1')
        resolve()
      }, 30)
    })
  })

  it('非法 URL 不抛异常：置 error 状态且不创建 socket', () => {
    // 不用 make（其 start 会先触发一次 error，onStatus 监听注册在 start 之后收不到）
    const conn = new NetConn({ url: 'abc', role: 'guest', room: 'ABCD', createSocket: () => { throw new Error('不应被调用') } })
    const statuses: string[] = []
    conn.on({ onStatus: (s) => statuses.push(s) })
    expect(() => conn.start()).not.toThrow()
    expect(statuses).toContain('error')
  })

  it('room-closed 后停止连接（socket 关闭、不再重连）', () => {
    const { socket } = make()
    socket.open()
    socket.recv(JSON.stringify({ type: 'room-closed' }))
    expect(socket.closed).toBe(true)
    // stop 置位后 onclose 不再触发重连
    socket.close()
    return new Promise<void>((resolve) => {
      setTimeout(() => { expect(socket.sent.length).toBeLessThanOrEqual(2); resolve() }, 30)
    })
  })

  it('room-closed 分发给 onRoomClosed 且状态置 closed', () => {
    const { socket, conn } = make()
    const got: string[] = []
    const statuses: string[] = []
    conn.on({ onRoomClosed: () => got.push('closed'), onStatus: (s) => statuses.push(s) })
    socket.open()
    socket.recv(JSON.stringify({ type: 'room-closed' }))
    expect(got).toEqual(['closed'])
    expect(statuses).toContain('closed')
  })

  it('stop 后不再重连', () => {
    const sockets: FakeSocket[] = []
    const { conn } = make({ createSocket: () => { const s = new FakeSocket(); sockets.push(s); return s } })
    conn.stop()
    expect(sockets.length).toBe(1)
    sockets[0].close()
    return new Promise<void>((resolve) => {
      setTimeout(() => { expect(sockets.length).toBe(1); resolve() }, 30)
    })
  })

  it('socket 未 open（CONNECTING）时 sendPeer 不抛异常', () => {
    const { conn } = make()
    // 未调用 socket.open()：sendPeer 应被连接状态守卫拦截，不得触发 FakeSocket 的 InvalidStateError
    expect(() => conn.sendPeer({ type: 'hello', role: 'guest' })).not.toThrow()
  })

  it('断线退避窗口内 sendPeer 静默丢弃（不向已关闭 socket 发送）', () => {
    const { socket, conn } = make()
    socket.open()
    socket.close() // 触发重连，退避窗口内 this.socket 应为 null
    expect(() => conn.sendPeer({ type: 'hello', role: 'guest' })).not.toThrow()
  })

  it('room-not-found / room-full 置 error 状态并通知 onStatus', () => {
    for (const type of ['room-not-found', 'room-full'] as const) {
      const { socket, conn } = make()
      const statuses: string[] = []
      conn.on({ onStatus: (s) => statuses.push(s) })
      socket.open()
      socket.recv(JSON.stringify({ type }))
      expect(statuses).toContain('error')
    }
  })
})
