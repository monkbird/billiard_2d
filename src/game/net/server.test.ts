import { afterEach, describe, expect, it } from 'vitest'
import { WebSocket } from 'ws'
import { startServer } from '../../../server.mjs'

let server: Awaited<ReturnType<typeof startServer>> | null = null
afterEach(async () => { if (server) { await server.close(); server = null } })

function client(url: string): Promise<WebSocket> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url)
    ws.on('open', () => resolve(ws))
    ws.on('error', reject)
  })
}
function once(ws: WebSocket, type: string): Promise<any> {
  return new Promise((resolve) => ws.on('message', (data) => {
    const m = JSON.parse(data.toString())
    if (m.type === type) resolve(m)
  }))
}
function send(ws: WebSocket, m: unknown): void { ws.send(JSON.stringify(m)) }

describe('ws 服务器', () => {
  it('创建房间返回 room-created 与合法房间码', async () => {
    server = await startServer({ port: 0 })
    const url = `ws://127.0.0.1:${server.wss.address().port}`
    const ws = await client(url)
    const got = once(ws, 'room-created')
    send(ws, { type: 'create-room' })
    const m = await got
    expect(m.room).toMatch(/^[2-9A-HJ-NP-Z]{4}$/)
    ws.close()
  })

  it('加入房间：成功带 token，满员拒绝，不存在报错', async () => {
    server = await startServer({ port: 0 })
    const url = `ws://127.0.0.1:${server.wss.address().port}`
    const host = await client(url)
    const created = once(host, 'room-created')
    send(host, { type: 'create-room' })
    const { room } = await created
    const guest = await client(url)
    const joined = once(guest, 'room-joined')
    send(guest, { type: 'join-room', room })
    const m = await joined
    expect(m.room).toBe(room)
    expect(typeof m.token).toBe('string')
    const third = await client(url)
    const full = once(third, 'room-full')
    send(third, { type: 'join-room', room })
    await full
    const bad = await client(url)
    const notFound = once(bad, 'room-not-found')
    send(bad, { type: 'join-room', room: 'ZZZZ' })
    await notFound
    host.close(); guest.close(); third.close(); bad.close()
  })

  it('relay 中继：guest 的 hello 转发到 host，host 的 state 转发到 guest', async () => {
    server = await startServer({ port: 0 })
    const url = `ws://127.0.0.1:${server.wss.address().port}`
    const host = await client(url)
    const created = once(host, 'room-created')
    send(host, { type: 'create-room' })
    const { room } = await created
    const guest = await client(url)
    const joined = once(guest, 'room-joined')
    send(guest, { type: 'join-room', room })
    await joined
    const hostGot = once(host, 'peer')
    send(guest, { type: 'relay', room, payload: { type: 'hello', role: 'guest' } })
    expect((await hostGot).payload).toEqual({ type: 'hello', role: 'guest' })
    const guestGot = once(guest, 'peer')
    send(host, { type: 'relay', room, payload: { type: 'state', balls: [], gameState: null } })
    expect((await guestGot).payload).toEqual({ type: 'state', balls: [], gameState: null })
    host.close(); guest.close()
  })

  it('guest 断线：host 收 peer-left；token 重连恢复中继', async () => {
    server = await startServer({ port: 0, roomKeepMs: 5000 })
    const url = `ws://127.0.0.1:${server.wss.address().port}`
    const host = await client(url)
    const created = once(host, 'room-created')
    send(host, { type: 'create-room' })
    const { room } = await created
    const guest = await client(url)
    const joined = once(guest, 'room-joined')
    send(guest, { type: 'join-room', room })
    const { token } = await joined
    const left = once(host, 'peer-left')
    guest.close()
    await left
    const re = await client(url)
    const rejoined = once(re, 'room-joined')
    send(re, { type: 'join-room', room, token })
    await rejoined
    const hostGot = once(host, 'peer')
    send(re, { type: 'relay', room, payload: { type: 'hello', role: 'guest' } })
    expect((await hostGot).payload.type).toBe('hello')
    host.close(); re.close()
  })

  it('guest 断线保留窗口内：无 token 的新连接被拒，原 token 可重连', async () => {
    server = await startServer({ port: 0, roomKeepMs: 5000 })
    const url = `ws://127.0.0.1:${server.wss.address().port}`
    const host = await client(url)
    const created = once(host, 'room-created')
    send(host, { type: 'create-room' })
    const { room } = await created
    const guest = await client(url)
    const joined = once(guest, 'room-joined')
    send(guest, { type: 'join-room', room })
    const { token } = await joined
    const left = once(host, 'peer-left')
    guest.close()
    await left
    // 陌生人无 token 抢占 → room-full（旧实现直接占位成功）
    const thief = await client(url)
    const full = once(thief, 'room-full')
    send(thief, { type: 'join-room', room })
    await full
    // 原 token 重连成功
    const re = await client(url)
    const rejoined = once(re, 'room-joined')
    send(re, { type: 'join-room', room, token })
    await rejoined
    host.close(); thief.close(); re.close()
  })

  it('guest 超时未重连：房间销毁，host 收 room-closed', async () => {
    server = await startServer({ port: 0, roomKeepMs: 100 })
    const url = `ws://127.0.0.1:${server.wss.address().port}`
    const host = await client(url)
    const created = once(host, 'room-created')
    send(host, { type: 'create-room' })
    const { room } = await created
    const guest = await client(url)
    const joined = once(guest, 'room-joined')
    send(guest, { type: 'join-room', room })
    await joined
    const closed = once(host, 'room-closed')
    guest.close()
    await closed
    host.close()
  })

  it('host 断线：房间销毁，guest 收 room-closed', async () => {
    server = await startServer({ port: 0 })
    const url = `ws://127.0.0.1:${server.wss.address().port}`
    const host = await client(url)
    const created = once(host, 'room-created')
    send(host, { type: 'create-room' })
    const { room } = await created
    const guest = await client(url)
    const joined = once(guest, 'room-joined')
    send(guest, { type: 'join-room', room })
    await joined
    const closed = once(guest, 'room-closed')
    host.close()
    await closed
    guest.close()
  })

  it('relay 非成员：非成员发 relay 不转发，成员间中继不受影响', async () => {
    server = await startServer({ port: 0 })
    const url = `ws://127.0.0.1:${server.wss.address().port}`
    const host = await client(url)
    const created = once(host, 'room-created')
    send(host, { type: 'create-room' })
    const { room } = await created
    const guest = await client(url)
    const joined = once(guest, 'room-joined')
    send(guest, { type: 'join-room', room })
    await joined
    const stranger = await client(url)
    const hostGot = once(host, 'peer')
    send(stranger, { type: 'relay', room, payload: { type: 'hello', role: 'hacker' } })
    const received = await Promise.race([
      hostGot,
      new Promise((resolve) => setTimeout(() => resolve(null), 300))
    ])
    expect(received).toBeNull()
    const hostGot2 = once(host, 'peer')
    send(guest, { type: 'relay', room, payload: { type: 'hello', role: 'guest' } })
    expect((await hostGot2).payload.type).toBe('hello')
    host.close(); guest.close(); stranger.close()
  })

  it('join-room host 自身：host 加入自己房间不占 guest 槽，真实 guest 仍可加入', async () => {
    server = await startServer({ port: 0 })
    const url = `ws://127.0.0.1:${server.wss.address().port}`
    const host = await client(url)
    const created = once(host, 'room-created')
    send(host, { type: 'create-room' })
    const { room } = await created
    send(host, { type: 'join-room', room })
    const guest = await client(url)
    const joined = once(guest, 'room-joined')
    send(guest, { type: 'join-room', room })
    const m = await joined
    expect(m.room).toBe(room)
    expect(typeof m.token).toBe('string')
    host.close(); guest.close()
  })
})
