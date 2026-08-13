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
