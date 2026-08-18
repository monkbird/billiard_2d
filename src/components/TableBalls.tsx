import type { CSSProperties } from 'react'
import type { GameState } from '../game/rules/types'
import { RULES, isRegisteredRule } from '../game/rules'
import type { Rule } from '../game/rules/types'

// 各玩法球 id 全集（不含白球 0）：桌面上剩余球 = 全集 - 已永久离台（pocketed）
const RULE_BALL_IDS: Record<Rule, number[]> = {
  eightball: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
  nineball: [1, 2, 3, 4, 5, 6, 7, 8, 9],
  tenball: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10],
  snooker: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21],
  straight: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
  onepocket: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15]
}

// 剩余球列表：全集 - pocketed（斯诺克 spotPending 复位球不在 pocketed，天然保留在列表）
function remainingBalls(gameState: GameState): number[] {
  const ids = RULE_BALL_IDS[gameState.rule]
  return ids.filter((id) => !gameState.pocketed.includes(id))
}

// 球外观：经规则模块 ballStyle 分发（斯诺克红球纯红、彩球专用色），转成 CSS 颜色与花色标记
function ballAppearance(id: number, rule: Rule): { color: string; stripe: boolean; numbered: boolean } {
  const mod = RULES[isRegisteredRule(rule) ? rule : 'eightball']
  const style = mod.ballStyle(id)
  return {
    color: `rgb(${style.base[0]}, ${style.base[1]}, ${style.base[2]})`,
    stripe: style.stripe === true,
    numbered: style.badge !== false
  }
}

export default function TableBalls({ gameState }: { gameState: GameState }) {
  const balls = remainingBalls(gameState)
  return (
    <div className="table-balls" aria-label="台面剩余球">
      <span className="table-balls-label">剩余球</span>
      <div className="table-balls-row">
        {balls.length === 0 ? (
          <span className="table-balls-empty">台面无球</span>
        ) : (
          balls.map((id) => {
            const a = ballAppearance(id, gameState.rule)
            return (
              <span
                key={id}
                className={`table-ball${a.numbered ? ' numbered' : ''}${a.stripe ? ' stripe' : ''}`}
                style={{ '--ball-color': a.color } as CSSProperties}
                title={String(id)}
              >
                {a.numbered ? id : ''}
              </span>
            )
          })
        )}
      </div>
    </div>
  )
}