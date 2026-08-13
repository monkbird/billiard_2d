# 局域网联机实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 双人对战支持局域网联机（内置 Node ws 服务器中继、主机权威 + 每杆同步、guest 断线 30s 内自动重连）。

**Architecture:** 新增 `server.mjs`（Node + ws 房间中继）与客户端 `src/game/net/`（协议 + WebSocket 封装）；host 跑权威物理与规则，每杆停稳结算后广播 `state`；guest 本地乐观模拟、以 host `state` 为准；`App.tsx` 以现有 AI 回合的"远端输入"模式接入。

**Tech Stack:** Node 18+、ws ^8、Vite、React 19、TypeScript、Vitest。

**Spec:** `docs/superpowers/specs/2026-08-13-lan-multiplayer-design.md`

## Global Constraints

- 消息协议严格按 spec：连接层 `create-room/join-room/relay`、服务端 `room-created/room-joined/room-full/room-not-found/peer/peer-left/room-closed/pong`、对局层 `hello/shot/place-cue/state/restart/leave`；非法消息拒绝并 `console.warn`
- 房间码：4 位大写字母数字，排除 `0/O/1/I`
- 断线保留：guest 断线后房间保留 `roomKeepMs`（生产 30_000，测试注入小值）；host 断线立即销毁
- 重连：guest 带 token 重连恢复；重连成功后 guest 发 `hello`，host 收到 `hello` 必须重发当前 `state`
- 服务器只中继不解析对局层消息
- `GameMode` 扩展只加 `'online'`，不改动 `applyShot` 规则逻辑
- 每步提交；测试用 TDD（先 RED 后 GREEN）

---

### Task 1: 依赖 + GameMode 扩展 + 房间码生成

**Files:**
- Modify: `package.json`
- Modify: `src/game/rules/eightball.ts`（`GameMode`）
- Create: `src/game/net/protocol.ts`（仅房间码部分）

**Interfaces:**
- Produces: `generateRoomCode(): string`（4 位，排除 0/O/1/I）

- [ ] **Step 1: 安装依赖并加 script**

```bash
npm install ws
```

`package.json` scripts 加 `"server": "node server.mjs"`（dependencies 已含 ws）。

- [ ] **Step 2: 扩展 GameMode**

`src/game/rules/eightball.ts`：
```ts
export type GameMode = 'pvp' | 'ai' | 'online'
```

- [ ] **Step 3: 写房间码失败测试**

Create `src/game/net/protocol.test.ts`:
```ts
import { describe, expect, it } from 'vitest'
import { generateRoomCode } from './protocol'

describe('generateRoomCode', () => {
  it('生成 4 位且排除易混淆字符 0/O/1/I', () => {
    for (let i = 0; i < 50; i++) {
      const code = generateRoomCode()
      expect(code).toMatch(/^[2-9A-HJ-NP-Z]{4}$/)
    }
  })
})
```

- [ ] **Step 4: 运行确认失败**

Run: `npx vitest run src/game/net/protocol.test.ts`
Expected: FAIL（模块不存在）

- [ ] **Step 5: 实现**

Create `src/game/net/protocol.ts`:
```ts
const CODE_CHARS = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ'
export function generateRoomCode(): string {
  let s = ''
  for (let i = 0; i < 4; i++) s += CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)]
  return s
}
```

- [ ] **Step 6: 运行确认通过**

Run: `npx vitest run src/game/net/protocol.test.ts`
Expected: PASS

- [ ] **Step 7: Commit**

```bash
git add package.json package-lock.json src/game/rules/eightball.ts src/game/net/protocol.ts src/game/net/protocol.test.ts
git commit -m "feat(net): add ws dep, online game mode, room code generator"
```

---

### Task 2: 消息协议编解码

**Files:**
- Modify: `src/game/net/protocol.ts`
- Test: `src/game/net/protocol.test.ts`

**Interfaces:**
- Produces:
```ts
export type PeerMsg =
  | { type: 'hello'; role: 'host' | 'guest' }
  | { type: 'shot'; dir: Vec2; power: number }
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
export function encode(msg: ClientMsg | ServerMsg | PeerMsg): string
export function decodeClient(raw: string): ClientMsg | null
export function decodeServer(raw: string): ServerMsg | null
export function decodePeer(raw: string): PeerMsg | null
```
- Consumes: Task 1 的 `generateRoomCode`；`Vec2` 来自 `src/game/physics/vec.ts`；`Ball` 来自 `src/game/types.ts`；`GameState` 来自 `src/game/rules/eightball.ts`

- [ ] **Step 1: 写失败测试**

Append to `src/game/net/protocol.test.ts`:
```ts
import { encode, decodeClient, decodeServer, decodePeer } from './protocol'
import type { Vec2 } from '../physics/vec'
import type { Ball } from '../types'
import type { GameState } from '../rules/eightball'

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

  it('非法 JSON 与未知 type 返回 null', () => {
    expect(decodePeer('not json')).toBeNull()
    expect(decodePeer('{"type":"bogus"}')).toBeNull()
    expect(decodeClient('{"type":"create-room"}')).toEqual({ type: 'create-room' })
    expect(decodeClient('{"type":"nope"}')).toBeNull()
  })
})
```

- [ ] **Step 2: 运行确认失败**

Run: `npx vitest run src/game/net/protocol.test.ts`
Expected: FAIL（encode/decode 未定义）

- [ ] **Step 3: 实现编解码**

Append to `src/game/net/protocol.ts`:
```ts
import type { Vec2 } from '../physics/vec'
import type { Ball } from '../types'
import type { GameState } from '../rules/eightball'

export type PeerMsg =
  | { type: 'hello'; role: 'host' | 'guest' }
  | { type: 'shot'; dir: Vec2; power: number }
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
```

- [ ] **Step 4: 运行确认通过**

Run: `npx vitest run src/game/net/protocol.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/game/net/protocol.ts src/game/net/protocol.test.ts
git commit -m "feat(net): message protocol encode/decode with type guards"
```

---

### Task 3: ws 服务器（server.mjs）

**Files:**
- Create: `server.mjs`（根目录）
- Test: `src/game/net/server.test.ts`

**Interfaces:**
- Produces:
```js
export async function startServer({ port = 0, roomKeepMs = 30000 } = {})
// → Promise<{ wss, rooms: Map<string, Room>, close(): Promise<void> }>
// Room = { host, guest, guestToken, expiresAt }
// 直接运行 `node server.mjs` 时监听 3001 并打印提示
```
- Consumes: Task 2 的 `decodeClient/encode`（服务器也走同一协议文件——`server.mjs` 中 `import` 自 `./src/game/net/protocol.ts`？Node 不能直接跑 TS。**方案：服务器用 JS 复刻一份最小解码**，或给 Node 加 ts 支持。选择：`server.mjs` 用原生 `JSON.parse` + 最小校验（服务器只关心连接层消息），对局层 payload 原样转发——符合 spec「服务器不解析对局层消息」）

- [ ] **Step 1: 写失败集成测试**

Create `src/game/net/server.test.ts`:
```ts
import { afterEach, describe, expect, it } from 'vitest'
import { WebSocket } from 'ws'
import { startServer } from '../../server.mjs'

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
})
```

- [ ] **Step 2: 运行确认失败**

Run: `npx vitest run src/game/net/server.test.ts`
Expected: FAIL（server.mjs 不存在）

- [ ] **Step 3: 实现服务器**

Create `server.mjs`:
```js
// 局域网联机中继服务器：房间管理 + 双向转发 + 心跳 + guest 断线保留。
// 运行：npm run server（监听 3001）；被测试 import 时通过 startServer() 控制端口。
import { WebSocketServer } from 'ws'
import { randomUUID } from 'node:crypto'

const CODE_CHARS = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ'

function makeRoomCode(rooms) {
  let code
  do {
    code = ''
    for (let i = 0; i < 4; i++) code += CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)]
  } while (rooms.has(code))
  return code
}

function send(ws, msg) {
  if (ws && ws.readyState === ws.OPEN) ws.send(JSON.stringify(msg))
}

export async function startServer({ port = 0, roomKeepMs = 30000 } = {}) {
  const wss = new WebSocketServer({ port })
  const rooms = new Map() // roomCode -> { host, guest, guestToken, expiresAt }

  wss.on('connection', (ws) => {
    ws.isAlive = true
    ws.on('pong', () => { ws.isAlive = true })
    ws.on('message', (raw) => {
      let msg
      try { msg = JSON.parse(raw.toString()) } catch { return }
      switch (msg.type) {
        case 'create-room': {
          const room = makeRoomCode(rooms)
          rooms.set(room, { host: ws, guest: null, guestToken: null, expiresAt: null })
          send(ws, { type: 'room-created', room })
          break
        }
        case 'join-room': {
          const r = rooms.get(msg.room)
          if (!r || (r.expiresAt && Date.now() > r.expiresAt)) {
            send(ws, { type: 'room-not-found' })
            break
          }
          if (r.guest && r.guest !== ws) {
            send(ws, { type: 'room-full' })
            break
          }
          if (r.guest === ws) break // 同一连接重复 join
          if (msg.token && msg.token === r.guestToken) {
            r.guest = ws
            r.expiresAt = null
            send(ws, { type: 'room-joined', room: msg.room, token: msg.token })
            send(r.host, { type: 'peer', payload: { type: 'hello', role: 'guest' } })
          } else if (r.guest) {
            send(ws, { type: 'room-full' })
          } else {
            const token = randomUUID()
            r.guest = ws
            r.guestToken = token
            r.expiresAt = null
            send(ws, { type: 'room-joined', room: msg.room, token })
          }
          break
        }
        case 'relay': {
          const r = rooms.get(msg.room)
          if (!r) break
          const target = ws === r.host ? r.guest : r.host
          if (target && target.readyState === target.OPEN) target.send(JSON.stringify({ type: 'peer', payload: msg.payload }))
          break
        }
        default:
          console.warn('[server] 未知消息类型:', msg.type)
      }
    })
    ws.on('close', () => {
      for (const [room, r] of rooms) {
        if (r.host === ws) {
          rooms.delete(room)
          send(r.guest, { type: 'room-closed' })
        } else if (r.guest === ws) {
          r.guest = null
          r.expiresAt = Date.now() + roomKeepMs
          send(r.host, { type: 'peer-left' })
        }
      }
    })
  })

  const heartbeat = setInterval(() => {
    for (const ws of wss.clients) {
      if (!ws.isAlive) { ws.terminate(); continue }
      ws.isAlive = false
      ws.ping()
    }
  }, 15000)
  heartbeat.unref?.()

  const reaper = setInterval(() => {
    const now = Date.now()
    for (const [room, r] of rooms) {
      if (r.expiresAt && now > r.expiresAt) {
        rooms.delete(room)
        send(r.host, { type: 'room-closed' })
      }
    }
  }, 1000)
  reaper.unref?.()

  return {
    wss,
    rooms,
    async close() {
      clearInterval(heartbeat)
      clearInterval(reaper)
      for (const ws of wss.clients) ws.close()
      await new Promise((resolve) => wss.close(resolve))
    }
  }
}

if (process.argv[1] && process.argv[1].endsWith('server.mjs')) {
  startServer({ port: Number(process.env.PORT || 3001) }).then(({ wss }) => {
    const addr = wss.address()
    console.log(`billiard_2d 联机服务器已启动 ws://0.0.0.0:${addr.port}（Ctrl+C 退出）`)
  })
}
```

- [ ] **Step 4: 运行确认通过**

Run: `npx vitest run src/game/net/server.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add server.mjs src/game/net/server.test.ts
git commit -m "feat(net): ws relay server with rooms, heartbeat and guest reconnection"
```

---

### Task 4: 客户端网络层 netConn.ts

**Files:**
- Create: `src/game/net/netConn.ts`
- Test: `src/game/net/netConn.test.ts`

**Interfaces:**
- Produces:
```ts
export interface SocketLike {
  send(d: string): void
  close(): void
  onopen: (() => void) | null
  onmessage: ((e: { data: string }) => void) | null
  onclose: (() => void) | null
  onerror: (() => void) | null
}
export type NetStatus = 'connecting' | 'waiting' | 'connected' | 'reconnecting' | 'closed' | 'error'
export interface NetConnEvents {
  onState(s: { balls: Ball[]; gameState: GameState }): void
  onPeer(m: PeerMsg): void      // shot/place-cue/restart/leave/hello 等非 state 消息
  onPeerLeft(): void
  onRoomClosed(): void
  onStatus(s: NetStatus): void
}
export class NetConn {
  constructor(opts: {
    url: string
    role: 'host' | 'guest'
    room: string
    token?: string
    createSocket?: (url: string) => SocketLike
    retryBaseMs?: number
    maxRetries?: number
  })
  start(): void
  sendPeer(m: PeerMsg): void
  stop(): void
  get roomCode(): string
}
```
- Consumes: Task 2 的 `decodeServer/decodePeer/encode/ClientMsg/ServerMsg/PeerMsg`、`Vec2`、`Ball`、`GameState`

- [ ] **Step 1: 写失败测试**

Create `src/game/net/netConn.test.ts`:
```ts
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
  send(d: string): void { this.sent.push(d) }
  close(): void { this.closed = true; this.onclose?.() }
  open(): void { this.onopen?.() }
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
    const { conn } = make({ createSocket: () => { const s = new FakeSocket(); sockets.push(s); return s } })
    sockets[0].open()
    sockets[0].close() // 触发重连
    expect(sockets.length).toBeGreaterThan(1)
    // 等待退避后第二个 socket 打开
    return new Promise<void>((resolve) => {
      setTimeout(() => {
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
})
```

- [ ] **Step 2: 运行确认失败**

Run: `npx vitest run src/game/net/netConn.test.ts`
Expected: FAIL（netConn 不存在）

- [ ] **Step 3: 实现**

Create `src/game/net/netConn.ts`:
```ts
// 客户端网络层：WebSocket 封装（连接/心跳由服务器兜底、guest 断线自动退避重连、对局层消息收发）
import { decodeServer, decodePeer, encode } from './protocol'
import type { ClientMsg, PeerMsg } from './protocol'
import type { Ball } from '../types'
import type { GameState } from '../rules/eightball'

export interface SocketLike {
  send(d: string): void
  close(): void
  onopen: (() => void) | null
  onmessage: ((e: { data: string }) => void) | null
  onclose: (() => void) | null
  onerror: (() => void) | null
}

export type NetStatus = 'connecting' | 'waiting' | 'connected' | 'reconnecting' | 'closed' | 'error'

export interface NetConnEvents {
  onState(s: { balls: Ball[]; gameState: GameState }): void
  onPeer(m: PeerMsg): void
  onPeerLeft(): void
  onRoomClosed(): void
  onStatus(s: NetStatus): void
}

export class NetConn {
  private socket: SocketLike | null = null
  private stopped = false
  private retries = 0
  private status: NetStatus = 'connecting'
  private readonly url: string
  private readonly role: 'host' | 'guest'
  private readonly room: string
  private readonly token?: string
  private readonly createSocket: (url: string) => SocketLike
  private readonly retryBaseMs: number
  private readonly maxRetries: number
  private roomCreated = ''

  constructor(opts: {
    url: string
    role: 'host' | 'guest'
    room: string
    token?: string
    createSocket?: (url: string) => SocketLike
    retryBaseMs?: number
    maxRetries?: number
  }) {
    this.url = opts.url
    this.role = opts.role
    this.room = opts.room
    this.token = opts.token
    this.createSocket = opts.createSocket ?? ((u) => new WebSocket(u) as unknown as SocketLike)
    this.retryBaseMs = opts.retryBaseMs ?? 1000
    this.maxRetries = opts.maxRetries ?? 10
  }

  get roomCode(): string { return this.roomCreated || this.room }

  start(): void {
    this.stopped = false
    this.retries = 0
    this.openSocket()
  }

  stop(): void {
    this.stopped = true
    this.socket?.close()
    this.socket = null
  }

  sendPeer(m: PeerMsg): void {
    const msg: ClientMsg = { type: 'relay', room: this.roomCode, payload: m }
    this.socket?.send(encode(msg))
  }

  private setStatus(s: NetStatus): void {
    if (this.status !== s) { this.status = s; this.events.onStatus?.(s) }
  }

  private events: NetConnEvents = {
    onState: () => {}, onPeer: () => {}, onPeerLeft: () => {}, onRoomClosed: () => {}, onStatus: () => {}
  }
  on(e: Partial<NetConnEvents>): void { Object.assign(this.events, e) }

  private openSocket(): void {
    if (this.stopped) return
    this.setStatus(this.retries > 0 ? 'reconnecting' : this.role === 'host' ? 'waiting' : 'connecting')
    const sock = this.createSocket(this.url)
    this.socket = sock
    sock.onopen = () => {
      this.retries = 0
      this.setStatus('connected')
      const msg: ClientMsg = this.role === 'host' ? { type: 'create-room' } : { type: 'join-room', room: this.room, token: this.token }
      sock.send(encode(msg))
    }
    sock.onmessage = (e) => this.handleMessage(e.data)
    sock.onclose = () => {
      if (this.stopped) return
      if (this.role === 'guest' && this.retries < this.maxRetries) {
        this.retries++
        const delay = this.retryBaseMs * Math.pow(2, this.retries - 1)
        setTimeout(() => this.openSocket(), delay)
      } else {
        this.setStatus('closed')
        this.events.onRoomClosed()
      }
    }
    sock.onerror = () => { /* onclose 会随后触发 */ }
  }

  private handleMessage(raw: string): void {
    const server = decodeServer(raw)
    if (!server) { console.warn('[net] 忽略非法消息:', raw); return }
    switch (server.type) {
      case 'room-created':
        this.roomCreated = server.room
        this.setStatus('connected')
        this.sendPeer({ type: 'hello', role: this.role })
        break
      case 'room-joined':
        this.setStatus('connected')
        this.sendPeer({ type: 'hello', role: this.role })
        break
      case 'peer': {
        const m = decodePeer(JSON.stringify(server.payload))
        if (!m) break
        if (m.type === 'state') this.events.onState(m)
        else this.events.onPeer(m)
        break
      }
      case 'peer-left': this.events.onPeerLeft(); break
      case 'room-closed': this.setStatus('closed'); this.events.onRoomClosed(); break
      default: break
    }
  }
}
```

- [ ] **Step 4: 运行确认通过**

Run: `npx vitest run src/game/net/netConn.test.ts`
Expected: PASS（注意测试中 state 分发断言需补监听：在第一个消息测试中先 `conn.on({ onState })` 再 recv——如实现与测试不符，微调测试挂监听的位置）

- [ ] **Step 5: Commit**

```bash
git add src/game/net/netConn.ts src/game/net/netConn.test.ts
git commit -m "feat(net): client WebSocket wrapper with retry and message routing"
```

---

### Task 5: 联机 UI（OnlineMenu + OnlineStatus + 样式）

**Files:**
- Create: `src/components/OnlineMenu.tsx`
- Create: `src/components/OnlineStatus.tsx`
- Modify: `src/components/Menu.tsx`（加「局域网联机」按钮）
- Modify: `src/styles.css`（联机样式）

**Interfaces:**
- Produces:
```tsx
// OnlineMenu
export default function OnlineMenu({ onClose, onHost, onJoin }: {
  onClose: () => void
  onHost: () => void
  onJoin: (room: string) => void
}): JSX.Element
// OnlineStatus（HUD 内嵌，status 为 NetConn 的 NetStatus 全量）
export default function OnlineStatus({ status, roomCode, peerLeft }: {
  status: NetStatus
  roomCode: string
  peerLeft: boolean
}): JSX.Element
```

- [ ] **Step 1: 实现 OnlineMenu**

Create `src/components/OnlineMenu.tsx`:
```tsx
import { useState } from 'react'

export default function OnlineMenu({ onClose, onHost, onJoin }: {
  onClose: () => void
  onHost: () => void
  onJoin: (room: string) => void
}) {
  const [room, setRoom] = useState('')
  return (
    <div className="stats-overlay" onClick={onClose}>
      <div className="stats-panel" onClick={(e) => e.stopPropagation()}>
        <div className="stats-head">
          <h2>局域网联机</h2>
          <button className="stats-close" onClick={onClose}>✕</button>
        </div>
        <div className="online-body">
          <button className="start-btn" onClick={onHost}>创建房间（我是主机）</button>
          <div className="online-join">
            <label>加入房间</label>
            <input
              value={room}
              onChange={(e) => setRoom(e.target.value.toUpperCase())}
              placeholder="输入 4 位房间码"
              maxLength={4}
            />
            <button className="start-btn" disabled={room.length !== 4} onClick={() => onJoin(room)}>
              加入
            </button>
          </div>
          <p className="menu-hint">提示：主机需先运行 <code>npm run server</code>；双方需在同一局域网</p>
        </div>
      </div>
    </div>
  )
}
```

- [ ] **Step 2: 实现 OnlineStatus**

Create `src/components/OnlineStatus.tsx`:
```tsx
import type { NetStatus } from '../game/net/netConn'

const LABEL: Record<NetStatus, string> = {
  connecting: '连接中…',
  waiting: '等待对方加入',
  connected: '已连接',
  reconnecting: '对方重连中…',
  closed: '连接已断开',
  error: '连接异常'
}

export default function OnlineStatus({ status, roomCode, peerLeft }: {
  status: NetStatus
  roomCode: string
  peerLeft: boolean
}) {
  return (
    <div className={`online-status ${status}`}>
      <span className="online-dot" />
      <span className="online-room">房间 {roomCode}</span>
      <span className="online-label">{peerLeft && status === 'connected' ? '对方断线，等待重连…' : LABEL[status]}</span>
    </div>
  )
}
```

- [ ] **Step 3: Menu 加按钮**

`src/components/Menu.tsx`：
```tsx
export default function Menu({ onStart, onStats, onOnline }: {
  onStart: (s: Settings) => void
  onStats: () => void
  onOnline: () => void
}) {
```
在「成就 · 战绩」按钮后加：
```tsx
<button className="stats-btn" onClick={onOnline}>局域网联机</button>
```

- [ ] **Step 4: 样式**

Append to `src/styles.css`:
```css
.online-body { display: flex; flex-direction: column; gap: 16px; padding: 8px 0; }
.online-join { display: flex; flex-direction: column; gap: 8px; }
.online-join input { font-size: 18px; letter-spacing: 6px; text-align: center; padding: 8px; text-transform: uppercase; }
.online-status { display: flex; align-items: center; gap: 8px; font-size: 13px; color: var(--text-dim, #9aa48f); }
.online-dot { width: 9px; height: 9px; border-radius: 50%; background: #777; }
.online-status.connected .online-dot { background: #4caf50; }
.online-status.reconnecting .online-dot, .online-status.waiting .online-dot { background: #f0c060; animation: blink 1s infinite; }
.online-status.closed .online-dot { background: #e05a5a; }
@keyframes blink { 50% { opacity: 0.3; } }
```

- [ ] **Step 5: 构建验证**

Run: `npm run build`
Expected: PASS（无 TS 错误）

- [ ] **Step 6: Commit**

```bash
git add src/components/OnlineMenu.tsx src/components/OnlineStatus.tsx src/components/Menu.tsx src/styles.css
git commit -m "feat(net): LAN lobby menu and connection status UI"
```

---

### Task 6: App.tsx 联机集成

**Files:**
- Modify: `src/components/GameCanvas.tsx`（加 `onFire` prop）
- Modify: `src/App.tsx`（online 分支）
- Modify: `src/components/HUD.tsx`（联机状态区 + 等待提示）

**Interfaces:**
- Consumes: Task 4 的 `NetConn`/`NetStatus`、Task 5 的 `OnlineMenu`/`OnlineStatus`
- Produces: `GameCanvas` 新 prop：
```tsx
onFire?: (dir: Vec2, power: number) => void  // fire() 中 shoot 之后调用（乐观模拟同步通知）
```

- [ ] **Step 1: GameCanvas 加 onFire**

`src/components/GameCanvas.tsx`：
```tsx
interface GameCanvasProps {
  // ...现有 props
  onFire?: (dir: Vec2, power: number) => void
}
```
组件签名解构加 `onFire`；`fire()` 中 `shoot(...)` 之后：
```ts
    cueAnimRef.current = { dir: aim.dir, power: aim.power, t0: performance.now(), pos: { ...sim.balls[0].pos } }
    shoot(sim, aim.dir, aim.power)
    onFire?.(aim.dir, aim.power)
```
effect 依赖数组加 `onFire`。

- [ ] **Step 2: App.tsx 联机状态与入口**

`src/App.tsx` 顶部：
```tsx
import { NetConn } from './game/net/netConn'
import type { NetStatus } from './game/net/netConn'
import type { PeerMsg } from './game/net/protocol'
import type { Vec2 } from './game/physics/vec'
import OnlineMenu from './components/OnlineMenu'
```
（`NetConn` 为具名导出，Task 4 已定；`WS_URL` 常量与 `online` 状态见下）

App state 区：
```tsx
  const [online, setOnline] = useState<{ net: NetConn; role: 'host' | 'guest'; status: NetStatus; peerLeft: boolean } | null>(null)
  const [onlineMenuOpen, setOnlineMenuOpen] = useState(false)
```

新建 `startOnline`：
```tsx
  const startOnline = useCallback((role: 'host' | 'guest', room = '') => {
    const net = new NetConn({ url: WS_URL, role, room })
    net.on({
      onState: (s) => {
        // host 权威状态覆盖本地
        simRef.current.balls = s.balls.map((b) => ({ ...b, pos: { ...b.pos }, vel: { ...b.vel } }))
        setGameState(s.gameState)
        setOnline((o) => o && { ...o, peerLeft: false })
      },
      onPeer: (m) => handlePeerMsg(m),
      onPeerLeft: () => setOnline((o) => o && { ...o, peerLeft: true }),
      onRoomClosed: () => {
        setOnline(null)
        setScreen('menu')
      },
      onStatus: (status) => setOnline((o) => o && { ...o, status })
    })
    net.start()
    setOnline({ net, role, status: 'connecting', peerLeft: false })
    setSettings((s) => ({ ...s, mode: 'online' }))
    setGameState(createGame('online'))
    simRef.current = createSimulation(rackBalls(table), table)
    setScreen('game')
  }, [])
```
`WS_URL` 常量（文件顶部，table 旁）：`const WS_URL = `ws://${location.hostname}:3001``（开发时 location.hostname 为 localhost/局域网 IP；生产部署由用户改端口）。

`handlePeerMsg`（**host 收到 hello 必须重发当前 state——重连恢复的关键**）：
```tsx
  const handlePeerMsg = useCallback((m: PeerMsg) => {
    if (m.type === 'shot') {
      // host 权威：远端击球输入直接驱动本地物理
      shoot(simRef.current, m.dir, m.power)
    } else if (m.type === 'place-cue') {
      placeCueBall(simRef.current, m.pos, 'free')
      setGameState((prev) => confirmCuePlaced(prev))
    } else if (m.type === 'hello') {
      // 对方（guest）连接/重连成功：重发权威状态恢复对局
      onlineRef.current?.net.sendPeer({
        type: 'state', balls: simRef.current.balls, gameState: gameStateRef.current
      })
    } else if (m.type === 'restart') {
      resetGame()
      // host 收到 restart 后广播初始 state 给对方
      onlineRef.current?.net.sendPeer({
        type: 'state', balls: simRef.current.balls, gameState: gameStateRef.current
      })
    } else if (m.type === 'leave') {
      setOnline(null)
      setScreen('menu')
    }
  }, [resetGame])
```
（注意：`hello` 会同时被 host 与 guest 收到（服务器在 join 成功时通知 host、room-created/joined 后客户端自报 hello）——guest 收到 hello 忽略（不是 host 不重发），host 收到才重发。`gameStateRef` 需在 `handlePeerMsg` 定义前存在——App 已有 `gameStateRef` ✓；`onlineRef` 见下方定义）

`onlineRef`（onShotResolved 与 handlePeerMsg 均需读取最新 online）：
```tsx
  const onlineRef = useRef(online)
  useEffect(() => { onlineRef.current = online }, [online])
```
注意：`place-cue` 处理中 `confirmCuePlaced` 只对 `free-ball` 阶段生效；host 收到后还需确保白球 inPlay（`placeCueBall` 内部置位 ✓）。

host 结算后广播 state（`onShotResolved` 尾部）：
```tsx
    if (online?.role === 'host' && online.net) {
      online.net.sendPeer({ type: 'state', balls: simRef.current.balls, gameState: next })
    }
```
（`online` 需经 ref 使用或在依赖里——`onShotResolved` 是 useCallback 空依赖，用 `onlineRef`：`const onlineRef = useRef(online); useEffect(() => { onlineRef.current = online }, [online])`）

game-over 时 host 同样广播（onShotResolved 已覆盖）✓。

guest 本机击球：`GameCanvas` 传：
```tsx
        onFire={(dir, power) => {
          if (onlineRef.current?.role === 'guest') onlineRef.current.net.sendPeer({ type: 'shot', dir, power })
        }}
```
guest 本机自由球摆放：`onCuePlaced` 改造为（guest 追加发 `place-cue`）：
```tsx
  const onCuePlaced = useCallback((pos: Vec2) => {
    setGameState((prev) => confirmCuePlaced(prev))
    if (onlineRef.current?.role === 'guest') onlineRef.current.net.sendPeer({ type: 'place-cue', pos })
  }, [])
```
（需在 App.tsx 顶部补 `import type { Vec2 } from './game/physics/vec'`）
（App 现有 `onCuePlaced` 已存在，改造之）

本机回合门控（online）：
```tsx
  const isHost = online?.role === 'host'
  const myTurn = online === null || (isHost ? gameState.currentPlayer === 0 : gameState.currentPlayer === 1)
  const inputEnabled =
    gameState.phase !== 'game-over' &&
    !gameState.needsRerack &&
    online?.status === 'connected' &&
    !online.peerLeft &&
    (settings.mode === 'pvp' ? myTurn : settings.mode === 'ai' ? gameState.currentPlayer === 0 : myTurn)
```
（online 模式下 `settings.mode === 'online'`：`myTurn` 判定；pvp 单机保留原语义）

AI 回合 useEffect 跳过 online：
```tsx
    if (settings.mode !== 'ai') return
```

HUD 传联机状态：
```tsx
        onlineStatus={online ? { status: online.status, roomCode: online.net.roomCode, peerLeft: online.peerLeft } : undefined}
```
且 game-over 覆盖层按钮行为：online 下「再来一局」→ host 直接 `resetGame` + 广播 restart 语义？简化：online 下重开按钮发 restart 由对方处理——host 点重开 = 本地 reset + 广播 restart（对方收到也 reset）。按钮回调：`onRestart` 改造：
```tsx
  const onRestartClick = () => {
    if (onlineRef.current?.role === 'guest') onlineRef.current.net.sendPeer({ type: 'restart' })
    else if (onlineRef.current?.role === 'host') {
      resetGame()
      onlineRef.current.net.sendPeer({ type: 'restart' })
    } else resetGame()
  }
```
（HUD onRestart 改传 onRestartClick）

返回菜单：
```tsx
  const onLeave = () => {
    onlineRef.current?.net.sendPeer({ type: 'leave' })
    onlineRef.current?.net.stop()
    setOnline(null)
    setScreen('menu')
  }
```

Menu 入口：
```tsx
  const panel = statsOpen && <StatsPanel onClose={() => setStatsOpen(false)} />
  const onlineMenu = onlineMenuOpen && (
    <OnlineMenu
      onClose={() => setOnlineMenuOpen(false)}
      onHost={() => { setOnlineMenuOpen(false); startOnline('host') }}
      onJoin={(room) => { setOnlineMenuOpen(false); startOnline('guest', room) }}
    />
  )
```
menu screen 渲染加 `{onlineMenu}`；`Menu` 传 `onOnline={() => setOnlineMenuOpen(true)}`。

- [ ] **Step 3: HUD 联机状态区**

`src/components/HUD.tsx`：
```tsx
import OnlineStatus from './OnlineStatus'
import type { NetStatus } from '../game/net/netConn'

export default function HUD({ gameState, settings, onRestart, onMenu, onStats, onlineStatus, isHost }: {
  gameState: GameState
  settings: Settings
  onRestart: () => void
  onMenu: () => void
  onStats: () => void
  onlineStatus?: { status: NetStatus; roomCode: string; peerLeft: boolean }
  isHost?: boolean
}) {
```
`hud-bar` 内「菜单」按钮后渲染：
```tsx
        {onlineStatus && (
          <OnlineStatus
            status={onlineStatus.status}
            roomCode={onlineStatus.roomCode}
            peerLeft={onlineStatus.peerLeft}
          />
        )}
```
玩家 2 标签（online 下）：`p2Label = isAI ? ... : onlineStatus ? '对方' : '玩家 2'`（需要 onlineStatus prop 参与）。

等待提示（message 区域）：online 下对方回合时：
```tsx
      <div className="message">
        {onlineStatus && gameState.currentPlayer === (isHost ? 1 : 0) && gameState.phase !== 'game-over'
          ? '等待对方击球…'
          : gameState.message}
      </div>
```
（`isHost` 需要传入——HUD props 加 `isHost?: boolean`）

- [ ] **Step 4: 构建与测试**

Run: `npm run build && npm test`
Expected: PASS（全量 166+ 测试保持绿）

- [ ] **Step 5: Commit**

```bash
git add src/components/GameCanvas.tsx src/App.tsx src/components/HUD.tsx
git commit -m "feat(net): integrate online mode into App (host authoritative, guest optimistic)"
```

---

### Task 7: 全量验证与说明

**Files:**
- Modify: `README.md`（联机使用说明）

- [ ] **Step 1: 更新 README**

`README.md` 加：
```markdown
## 局域网联机

1. 主机运行 `npm run server`（监听 3001 端口）
2. 主机浏览器打开游戏 → 菜单「局域网联机」→「创建房间」，记下房间码与主机 IP
3. 客机在同一局域网打开游戏 →「局域网联机」→ 输入房间码加入
4. 主机方为玩家 1，客机方为玩家 2；客机断线 30 秒内会自动重连

> 开发模式（npm run dev）默认连接 `ws://<当前域名>:3001`；若服务器端口不同，改 `src/App.tsx` 的 `WS_URL`。
```

- [ ] **Step 2: 全量测试 + 构建**

Run: `npm test && npm run build`
Expected: 全绿

- [ ] **Step 3: 手动联机验证（Playwright 或双浏览器）**

Run: `npm run server` 起服务；`npm run dev` 开两个浏览器标签页（`http://localhost:5173`）验证：
- 创建房间 → 加入 → 双方进入对局
- 双方轮流击球（客机击球后主机的球桌同步）
- 自由球摆放同步
- 客机刷新页面 → 自动重连恢复对局
- 主机刷新 → 客机提示房间已关闭

- [ ] **Step 4: Commit**

```bash
git add README.md
git commit -m "docs: LAN multiplayer usage instructions"
```
