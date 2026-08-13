import { describe, expect, it } from 'vitest'
import { NetConn } from './netConn'
import type { SocketLike } from './netConn'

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
  const conn = new NetConn({
    url: 'ws://x', role: 'guest', room: 'ABCD', token: 't',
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
    expect(join).toEqual({ type: 'join-room', room: 'ABCD', token: 't' })
  })

  it('host 创建房间后等待 room-created，再发 hello', () => {
    const { socket, conn } = make({ role: 'host' })
    socket.open()
    expect(JSON.parse(socket.sent[0])).toEqual({ type: 'create-room' })
    socket.recv(JSON.stringify({ type: 'room-created', room: 'EFGH' }))
    expect(conn.roomCode).toBe('EFGH')
    const hello = socket.sent[1]
    expect(JSON.parse(hello)).toEqual({ type: 'relay', room: 'EFGH', payload: { type: 'hello', role: 'host' } })
  })

  it('收到 peer state 触发 onState；其他 peer 消息走 onPeer', () => {
    const { socket, conn } = make()
    const states: unknown[] = []
    const peers: unknown[] = []
    conn.on({ onState: (s) => states.push(s), onPeer: (m) => peers.push(m) })
    socket.open()
    socket.recv(JSON.stringify({ type: 'peer', payload: { type: 'state', balls: [], gameState: null } }))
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

  it('断线自动重连：退避重试，重连后重新 join', () => {
    const sockets: FakeSocket[] = []
    make({ createSocket: () => { const s = new FakeSocket(); sockets.push(s); return s } })
    sockets[0].open()
    sockets[0].close() // 触发重连
    // 等待退避后第二个 socket 打开
    return new Promise<void>((resolve) => {
      setTimeout(() => {
        expect(sockets.length).toBeGreaterThan(1)
        sockets[1].open()
        const join = JSON.parse(sockets[1].sent[0])
        expect(join.type).toBe('join-room')
        resolve()
      }, 30)
    })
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
