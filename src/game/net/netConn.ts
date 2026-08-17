// 客户端网络层：WebSocket 封装（连接/心跳由服务器兜底、guest 断线自动退避重连、对局层消息收发）
import { decodeServer, decodePeer, encode } from './protocol'
import type { ClientMsg, PeerMsg } from './protocol'
import type { Ball } from '../types'
import type { GameState, Rule } from '../rules/types'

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
  // room-joined 回传的房间 rule（服务器登记值=创建方决定）：guest 以回传值为准建局，
  // 避免"菜单选了 A、房间是 B"时静默错规则
  onRule(rule: Rule): void
  // 房间码就绪通知：room-created 到达时状态已是 connected（setStatus 不变不触发重渲染），
  // 不单独通知则 host 界面房间码永远为空（两浏览器联机实测复现）
  onRoomCreated(room: string): void
}

export class NetConn {
  private socket: SocketLike | null = null
  private connected = false // socket 是否已 OPEN（onopen 置 true，onclose/stop 置 false）
  private stopped = false
  private retries = 0
  private status: NetStatus = 'connecting'
  private readonly url: string
  private readonly role: 'host' | 'guest'
  private readonly room: string
  // 非 readonly：room-joined 回传的房间 rule 会覆盖构造值（服务器登记值=创建方决定）
  private rule: Rule
  // guest 凭 token 重连：首次 join 时服务器签发（room-joined），保存后重连回传，
  // 使 30s 保留窗口内只有原 guest 能取回槽位（无 token 的新连接被服务端拒绝）
  private token?: string
  private readonly createSocket: (url: string) => SocketLike
  private readonly retryBaseMs: number
  private readonly maxRetries: number
  private roomCreated = ''

  constructor(opts: {
    url: string
    role: 'host' | 'guest'
    room: string
    rule?: Rule
    token?: string
    createSocket?: (url: string) => SocketLike
    retryBaseMs?: number
    maxRetries?: number
  }) {
    this.url = opts.url
    this.role = opts.role
    this.room = opts.room
    // 联机协议要求 create/join 携带 rule；调用方未指定时默认八球（App 接入前的老行为）。
    // Task 21 指令：调用方必须穿真实 rule，否则联机静默八球——缺省路径告警兜底
    this.rule = opts.rule ?? 'eightball'
    if (opts.rule === undefined) console.warn('[net] 未指定 rule，联机将按八球创建房间（调用方应传入真实玩法）')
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
    this.connected = false
    this.socket?.close()
    this.socket = null
  }

  sendPeer(m: PeerMsg): void {
    // 无连接（CONNECTING 未 open/断线退避窗口/已停止）时静默丢弃：
    // 真实浏览器对非 OPEN socket 调用 send() 会抛 InvalidStateError，必须由连接状态守卫拦截
    if (!this.socket || !this.connected) return
    const msg: ClientMsg = { type: 'relay', room: this.roomCode, payload: m }
    this.socket.send(encode(msg))
  }

  private setStatus(s: NetStatus): void {
    if (this.status !== s) { this.status = s; this.events.onStatus?.(s) }
  }

  private events: NetConnEvents = {
    onState: () => {}, onPeer: () => {}, onPeerLeft: () => {}, onRoomClosed: () => {}, onStatus: () => {}, onRule: () => {}, onRoomCreated: () => {}
  }
  on(e: Partial<NetConnEvents>): void { Object.assign(this.events, e) }

  // 非法地址（如 'abc'）会令 new WebSocket() 同步抛异常——构造前校验，失败走 error 终态
  // （与 room-not-found 一致：置 error + 停止连接），避免裸异常崩溃
  private static isValidWsUrl(u: string): boolean {
    try {
      const p = new URL(u)
      return p.protocol === 'ws:' || p.protocol === 'wss:'
    } catch {
      return false
    }
  }

  private openSocket(): void {
    if (this.stopped) return
    if (!NetConn.isValidWsUrl(this.url)) {
      this.setStatus('error')
      this.stop()
      return
    }
    this.setStatus(this.retries > 0 ? 'reconnecting' : this.role === 'host' ? 'waiting' : 'connecting')
    const sock = this.createSocket(this.url)
    this.socket = sock
    sock.onopen = () => {
      this.connected = true
      this.retries = 0
      this.setStatus('connected')
      const msg: ClientMsg = this.role === 'host'
        ? { type: 'create-room', rule: this.rule }
        : { type: 'join-room', room: this.room, rule: this.rule, token: this.token }
      sock.send(encode(msg))
    }
    sock.onmessage = (e) => this.handleMessage(e.data)
    sock.onclose = () => {
      this.connected = false
      this.socket = null // 断线后立即失效，退避窗口内 sendPeer 静默丢弃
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
        // 状态已 connected 时 setStatus 不触发回调——房间码必须显式通知,
        // 否则 host 界面重渲染前一直显示空房间码
        this.events.onRoomCreated(server.room)
        this.setStatus('connected')
        this.sendPeer({ type: 'hello', role: this.role })
        break
      case 'room-joined':
        // 保存服务器签发的 token（room-joined 载荷校验保证为字符串），断线重连时回传
        this.token = server.token
        // 房间 rule 以服务器回传为准（创建方登记值）；覆盖构造默认值并通知调用方，
        // 重连时的 join-room 也随回传值走
        this.rule = server.rule
        this.events.onRule(server.rule)
        this.setStatus('connected')
        this.sendPeer({ type: 'hello', role: this.role })
        break
      case 'room-not-found':
      case 'room-full':
        // error 视为终态：停止连接不再重试（stop 会 close socket，onclose 内 stopped 守卫已存在）
        this.setStatus('error')
        this.stop()
        break
      case 'peer': {
        const m = decodePeer(JSON.stringify(server.payload))
        if (!m) break
        if (m.type === 'state') this.events.onState(m)
        else this.events.onPeer(m)
        break
      }
      case 'peer-left': this.events.onPeerLeft(); break
      case 'room-closed':
        this.setStatus('closed')
        this.events.onRoomClosed()
        // 房间已销毁、连接无意义：停止连接避免 socket/退避定时器残留（否则重连循环会反复 join 已销毁的房间）
        this.stop()
        break
      default: break
    }
  }
}
