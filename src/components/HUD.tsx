import { countRemaining } from '../game/rules/eightball'
import type { GameState } from '../game/rules/eightball'
import type { Settings } from './Menu'

const GROUP_LABEL: Record<string, string> = { solid: '全色', stripe: '花色', eight: '8号' }

export default function HUD({ gameState, settings, onRestart, onMenu }: {
  gameState: GameState
  settings: Settings
  onRestart: () => void
  onMenu: () => void
}) {
  const isAI = settings.mode === 'ai'
  const p1Label = '玩家 1'
  const p2Label = isAI ? `AI（${settings.difficulty === 'easy' ? '简单' : settings.difficulty === 'medium' ? '中等' : '困难'}）` : '玩家 2'

  const playerBox = (i: 0 | 1, label: string) => {
    const active = gameState.currentPlayer === i && gameState.phase !== 'game-over'
    const group = gameState.groups[i]
    return (
      <div key={i} className={`player-box ${active ? 'active' : ''}`}>
        <span className="player-name">{label}</span>
        <span className="player-group">{group ? GROUP_LABEL[group] : '未定'}</span>
        <span className="player-balls">
          {Array.from({ length: countRemaining(gameState, i) }).map((_, k) => (
            <i key={k} className={`ball-dot ${group === 'stripe' ? 'stripe' : ''}`} />
          ))}
        </span>
      </div>
    )
  }

  return (
    <div className="hud">
      <button className="hud-btn" onClick={onMenu}>菜单</button>
      <div className="players">
        {playerBox(0, p1Label)}
        <span className="vs">VS</span>
        {playerBox(1, p2Label)}
      </div>
      <button className="hud-btn" onClick={onRestart}>重开</button>
      <div className="message">{gameState.message}</div>
      {gameState.phase === 'game-over' && (
        <div className="game-over-overlay">
          <div className="game-over-box">
            <h2>{gameState.winner === null ? '平局' : `玩家 ${gameState.winner + 1}${isAI && gameState.winner === 1 ? '（AI）' : ''} 获胜！`}</h2>
            <p>{gameState.message}</p>
            <button onClick={onRestart}>再来一局</button>
            <button onClick={onMenu}>返回菜单</button>
          </div>
        </div>
      )}
    </div>
  )
}
