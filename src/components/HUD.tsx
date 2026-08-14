import { RULES, isRegisteredRule } from '../game/rules'
import { countRemaining } from '../game/rules/eightball'
import type { GameState, RuleModule } from '../game/rules'
import type { Settings } from './Menu'
import OnlineStatus from './OnlineStatus'
import type { NetStatus } from '../game/net/netConn'

const GROUP_LABEL: Record<string, string> = { solid: '全色', stripe: '花色', eight: '8号' }

export default function HUD({ gameState, settings, onRestart, onMenu, onStats, onlineStatus, isHost }: {
  gameState: GameState
  settings: Settings
  onRestart: () => void
  onMenu: () => void
  onStats: () => void
  onlineStatus?: { status: NetStatus; roomCode: string; peerLeft: boolean }
  isHost?: boolean
}) {
  const isAI = settings.mode === 'ai'
  const p1Label = '玩家 1'
  const p2Label = isAI
    ? `AI（${settings.difficulty === 'easy' ? '简单' : settings.difficulty === 'medium' ? '中等' : '困难'}）`
    : onlineStatus ? '对方' : '玩家 2'

  const playerBox = (i: 0 | 1, label: string) => {
    const active = gameState.currentPlayer === i && gameState.phase !== 'game-over'
    // 八球走花色语义（groups + 剩余球点阵）；非八球（九球等）无 groups，
    // 经 RULES 分发取下一目标球展示，比分即 scores（局内积分）
    const isEight = gameState.rule === 'eightball'
    const group = isEight ? gameState.groups[i] : null
    const nextTarget = !isEight && isRegisteredRule(gameState.rule)
      ? (RULES[gameState.rule] as RuleModule<GameState>).legalTargets(gameState)[0] ?? null
      : null
    return (
      <div key={i} className={`player-box ${active ? 'active' : ''}`}>
        <span className="player-name">{label}</span>
        <span className="player-group">
          {group ? GROUP_LABEL[group] : isEight ? '未定' : nextTarget !== null ? `下一目标球:${nextTarget}` : '九球'}
        </span>
        <span className="player-balls">
          {isEight &&
            Array.from({ length: countRemaining(gameState, i) }).map((_, k) => (
              <i key={k} className={`ball-dot ${group === 'stripe' ? 'stripe' : ''}`} />
            ))}
        </span>
        <span className="player-score">{gameState.scores[i]}</span>
      </div>
    )
  }

  return (
    <div className="hud">
      <div className="hud-bar">
        <button className="hud-btn" onClick={onMenu}>菜单</button>
        {onlineStatus && (
          <OnlineStatus
            status={onlineStatus.status}
            roomCode={onlineStatus.roomCode}
            peerLeft={onlineStatus.peerLeft}
          />
        )}
        <div className="players">
          {playerBox(0, p1Label)}
          <span className="vs">VS</span>
          {playerBox(1, p2Label)}
        </div>
        <button className="hud-btn" onClick={onStats}>成就</button>
        <button className="hud-btn" onClick={onRestart}>重开</button>
      </div>
      <div className="message">
        {onlineStatus && gameState.currentPlayer === (isHost ? 1 : 0) && gameState.phase !== 'game-over'
          ? '等待对方击球…'
          : gameState.message}
      </div>
      {gameState.phase === 'game-over' && (
        <div className="game-over-overlay">
          <div className="game-over-box">
            <h2>{gameState.winner === null ? '平局' : `玩家 ${gameState.winner + 1}${isAI && gameState.winner === 1 ? '（AI）' : ''} 获胜！`}</h2>
            <p className="final-score">{gameState.scores[0]} : {gameState.scores[1]}</p>
            <p>{gameState.message}</p>
            <button onClick={onRestart}>再来一局</button>
            <button onClick={onMenu}>返回菜单</button>
          </div>
        </div>
      )}
    </div>
  )
}
