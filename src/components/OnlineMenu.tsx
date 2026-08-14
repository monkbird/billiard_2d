import { useState } from 'react'

export default function OnlineMenu({ onClose, onHost, onJoin }: {
  onClose: () => void
  onHost: () => void
  onJoin: (room: string, wsUrl: string) => void
}) {
  const [room, setRoom] = useState('')
  // 服务器地址默认指向当前域名（本机即主机时可直接用）；客机需改为主机的局域网 IP。
  // https 部署用 wss://，否则 WebSocket 被混合内容拦截
  const [wsUrl, setWsUrl] = useState(() => `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.hostname}:3001`)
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
            <label>服务器地址</label>
            <input
              className="url-input"
              value={wsUrl}
              onChange={(e) => setWsUrl(e.target.value)}
              placeholder="ws://192.168.1.10:3001"
            />
            <button className="start-btn" disabled={room.length !== 4} onClick={() => onJoin(room, wsUrl)}>
              加入
            </button>
          </div>
          <p className="menu-hint">提示：主机需先运行 <code>npm run server</code>；双方需在同一局域网</p>
        </div>
      </div>
    </div>
  )
}
