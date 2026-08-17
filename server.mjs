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
  const rooms = new Map() // roomCode -> { host, guest, guestToken, expiresAt, rule }

  wss.on('connection', (ws) => {
    ws.isAlive = true
    ws.on('pong', () => { ws.isAlive = true })
    ws.on('message', (raw) => {
      let msg
      try { msg = JSON.parse(raw.toString()) } catch { return }
      switch (msg.type) {
        case 'create-room': {
          const room = makeRoomCode(rooms)
          // 房间规则随 create 登记，join 时回传给 guest（旧客户端不带 rule 则为 undefined，JSON 序列化时自然省略）
          rooms.set(room, { host: ws, guest: null, guestToken: null, expiresAt: null, rule: msg.rule })
          send(ws, { type: 'room-created', room })
          break
        }
        case 'join-room': {
          const r = rooms.get(msg.room)
          if (!r || (r.expiresAt && Date.now() > r.expiresAt)) {
            send(ws, { type: 'room-not-found' })
            break
          }
          if (ws === r.host) break // host 不能加入自己的房间
          if (r.guest && r.guest !== ws) {
            send(ws, { type: 'room-full' })
            break
          }
          if (r.guest === ws) break // 同一连接重复 join
          // 断线保留窗口内（guest 槽位空置但 guestToken 已签发）：只认原 token 重连，
          // 防止 30s 窗口内任何人凭房间码抢走 guest 槽位（旧实现无 token 也能直接占位）
          if (!r.guest && r.guestToken && msg.token !== r.guestToken) {
            send(ws, { type: 'room-full' })
            break
          }
          if (msg.token && msg.token === r.guestToken) {
            r.guest = ws
            r.expiresAt = null
            send(ws, { type: 'room-joined', room: msg.room, token: msg.token, rule: r.rule })
            send(r.host, { type: 'peer', payload: { type: 'hello', role: 'guest' } })
          } else {
            const token = randomUUID()
            r.guest = ws
            r.guestToken = token
            r.expiresAt = null
            send(ws, { type: 'room-joined', room: msg.room, token, rule: r.rule })
          }
          break
        }
        case 'relay': {
          const r = rooms.get(msg.room)
          if (!r) break
          if (ws !== r.host && ws !== r.guest) break // 非成员忽略，防止注入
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
    // 端口被占等监听错误由 ws 以异步 'error' 事件抛出：捕获后友好提示并退出，避免裸栈崩溃。
    // 启动横幅等 'listening' 再打印——EADDRINUSE 时 address() 为 null，过早读取会抛出误导性 TypeError
    wss.on('error', (err) => {
      console.error(`[server] 启动失败：${err.message}`)
      process.exit(1)
    })
    wss.on('listening', () => {
      const addr = wss.address()
      console.log(`billiard_2d 联机服务器已启动 ws://0.0.0.0:${addr.port}（Ctrl+C 退出）`)
    })
  }).catch((err) => {
    console.error(`[server] 启动失败：${err.message}`)
    process.exit(1)
  })
}
