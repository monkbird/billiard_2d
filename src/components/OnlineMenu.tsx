import { useState } from 'react'
import { RULES_LABEL } from './Menu'
import type { Rule } from '../game/rules/types'

export default function OnlineMenu({ onClose, onHost, onJoin, initialRule }: {
  onClose: () => void
  onHost: (rule: Rule) => void
  onJoin: (room: string, wsUrl: string, rule: Rule) => void
  initialRule: Rule
}) {
  const [room, setRoom] = useState('')
  // 创建房间的玩法：默认与主菜单设置一致；房间 rule 由创建方决定，加入方以服务器回传为准
  const [rule, setRule] = useState<Rule>(initialRule)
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
          <div className="menu-group">
            <label>玩法（创建方决定，加入方进入后自动同步）</label>
            <div className="menu-row">
              {(Object.keys(RULES_LABEL) as Rule[]).map((r) => (
                <button key={r} className={rule === r ? 'active' : ''} onClick={() => setRule(r)}>
                  {RULES_LABEL[r]}
                </button>
              ))}
            </div>
          </div>
          <button className="start-btn" onClick={() => onHost(rule)}>创建房间（我是主机）</button>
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
            <button className="start-btn" disabled={room.length !== 4} onClick={() => onJoin(room, wsUrl, rule)}>
              加入
            </button>
          </div>
          <p className="menu-hint">提示：主机需先运行 <code>npm run server</code>；双方需在同一局域网</p>
        </div>
      </div>
    </div>
  )
}
