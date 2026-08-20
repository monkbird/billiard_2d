import { useState } from 'react'
import { RULES, isRegisteredRule } from '../game/rules'
import { countRemaining } from '../game/rules/eightball'
import type { GameState, RuleModule } from '../game/rules'
import type { Settings } from './Menu'
import OnlineStatus from './OnlineStatus'
import RulesHelp from './RulesHelp'
import type { NetStatus } from '../game/net/netConn'

const GROUP_LABEL: Record<string, string> = { solid: '全色', stripe: '花色', eight: '8号' }

// 玩法名映射：HUD 分组标签的非八球兜底文案按规则名分发（Task 8 评审修正——替换硬编码'九球'字面量）
const RULE_LABEL: Partial<Record<GameState['rule'], string>> = {
  eightball: '黑八',
  nineball: '九球',
  tenball: '十球',
  straight: '14.1'
}

// 袋口下标 → 方位名：按 table.pockets 顺序 [左上, 右上, 左下, 右下, 上中, 下中]
export const POCKET_LABEL: Record<number, string> = { 0: '左上', 1: '右上', 2: '左下', 3: '右下', 4: '上中', 5: '下中' }

// 斯诺克彩球色名/色值（id 16-21 黄→黑，与 snooker.ts SN_COLORS 一致）：
// HUD 目标色显示 + 自由球选择器色块按钮
const SN_COLOR_SEQ = [16, 17, 18, 19, 20, 21] as const
const SN_COLOR_LABEL: Record<number, string> = { 16: '黄', 17: '绿', 18: '棕', 19: '蓝', 20: '粉', 21: '黑' }
const SN_COLOR_HEX: Record<number, string> = { 16: '#f5cd1e', 17: '#1e9e3a', 18: '#8b5a2b', 19: '#1e5fe0', 20: '#f078b8', 21: '#1a1a1a' }

// 比分显示按玩法分发（评审修正：八球 scores 契约保护）——八球/九球/十球为 Rack 胜负制
// （胜负由打进 8/9/10 号判定）,分数仅作展示:八球街机分(合法进球 +100、犯规 −50 等),
// 九/十球进 n 号 +n 累计;14.1 显示进度（当前分 / 150 目标）;
// 一袋球显示进度（当前分 / 8，允许负分）；斯诺克显示真实比分（罚分制）
export function formatScore(gameState: GameState): string {
  const [a, b] = gameState.scores
  switch (gameState.rule) {
    case 'eightball':
      return `${a} : ${b}` // 八球街机分(仅展示,Rack 胜负制)
    case 'nineball':
    case 'tenball':
      return `${a} : ${b}` // 九/十球进 n 号 +n 累计(仅展示,Rack 胜负制)
    case 'straight':
      return `${a} / ${gameState.target} : ${b} / ${gameState.target}`
    case 'onepocket':
      return `${a} / ${gameState.ballsToWin[0]} : ${b} / ${gameState.ballsToWin[1]}`
    case 'snooker':
      return `${a} : ${b}` // 斯诺克：真实比分（罚分制，非进度）
    default:
      return `${a} : ${b}` // 兜底
  }
}

export default function HUD({ gameState, settings, onRestart, onMenu, onStats, onSetFreeBall, onSetColorOn, onMissAccept, onMissRerack, onDeclarePushOut, onChoiceAccept, onChoicePass, onBreakAccept, onBreakReplay, onEightSpot, onEightRerack, onlineStatus, isHost }: {
  gameState: GameState
  settings: Settings
  onRestart: () => void
  onMenu: () => void
  onStats: () => void
  onSetFreeBall?: (id: number) => void  // 斯诺克自由球指定（犯规被斯诺克后待指定,色块按钮 → App 写 freeBall 并清 pending）
  onSetColorOn?: (id: number) => void  // 斯诺克红后彩球目标改选（进红后默认最高分,色块按钮 → App 写 colorOn）
  onMissAccept?: () => void  // 斯诺克 miss 原位继续（受害者选择）
  onMissRerack?: () => void  // 斯诺克 miss 重摆重打（受害者选择,犯规者重新击球）
  onDeclarePushOut?: () => void
  onChoiceAccept?: () => void
  onChoicePass?: () => void
  onBreakAccept?: () => void
  onBreakReplay?: () => void
  onEightSpot?: () => void
  onEightRerack?: () => void
  onlineStatus?: { status: NetStatus; roomCode: string; peerLeft: boolean }
  isHost?: boolean
}) {
  const [rulesOpen, setRulesOpen] = useState(false)
  const isAI = settings.mode === 'ai'
  const p1Label = '玩家 1'
  const p2Label = isAI
    ? `AI（${settings.difficulty === 'easy' ? '简单' : settings.difficulty === 'medium' ? '中等' : '困难'}）`
    : onlineStatus ? '对方' : '玩家 2'
  // 斯诺克目标色：colorOn 优先（进红后=黑、彩球阶段=当前彩球）；红球阶段 colorOn=null → 红；
  // 红球清完后按颜色顺序索引推导（与 snooker.ts currentTarget 同构）
  const snooker = gameState.rule === 'snooker' ? gameState : null
  const snookerTargetId = snooker
    ? snooker.colorOn ?? (snooker.redsLeft > 0 ? null : (SN_COLOR_SEQ[snooker.currentColorIdx] ?? null))
    : null
  const snookerTargetLabel = snookerTargetId === null ? '红' : SN_COLOR_LABEL[snookerTargetId]
  // 袋口归属图（一袋球）：六个袋口小圆点按台面方位排布（上排 0/4/1、下排 2/5/3），
  // 玩家 0 选中标红、玩家 1 标蓝、未选灰色
  const pocketCls = (i: number) =>
    gameState.rule === 'onepocket'
      ? gameState.pockets[0] === i ? 'pocket-dot p0' : gameState.pockets[1] === i ? 'pocket-dot p1' : 'pocket-dot'
      : 'pocket-dot'
  // 本端回合判定（叫袋提示仅当前击球者需要看）
  const myTurn = settings.mode === 'ai'
    ? gameState.currentPlayer === 0
    : onlineStatus ? (isHost ? gameState.currentPlayer === 0 : gameState.currentPlayer === 1) : true
  // 叫袋输入守卫提示（八球/十球/14.1）：play 阶段未声明目标袋且本端回合 → 禁击球，提示先点袋口
  const needCall = (gameState.rule === 'eightball' || gameState.rule === 'tenball' || gameState.rule === 'straight') && gameState.phase === 'play' &&
    !(gameState.rule === 'tenball' && (gameState.pushOutActive || gameState.choicePending)) &&
    !(gameState.rule === 'straight' && gameState.breakChoicePending) &&
    !(gameState.rule === 'eightball' && gameState.breakChoicePending) && gameState.called === null && myTurn
  const ordered = gameState.rule === 'nineball' || gameState.rule === 'tenball' ? gameState : null

  const playerBox = (i: 0 | 1, label: string) => {
    const active = gameState.currentPlayer === i && gameState.phase !== 'game-over'
    // 八球走花色语义（groups + 剩余球点阵）；非八球（九球等）无 groups，
    // 经 RULES 分发取下一目标球展示，比分即 scores（局内积分）
    const isEight = gameState.rule === 'eightball'
    const group = isEight ? gameState.groups[i] : null
    const nextTarget = !isEight && isRegisteredRule(gameState.rule)
      ? (RULES[gameState.rule] as RuleModule<GameState>).legalTargets(gameState)[0] ?? null
      : null
    // 十球/14.1：当前击球者显示声明（叫:3 号 → 右上袋）；未声明时兜底显示目标球/规则名
    const myCall = active && (gameState.rule === 'eightball' || gameState.rule === 'tenball' || gameState.rule === 'straight') && gameState.called !== null
      ? `叫:${gameState.called.ballId} 号 → ${POCKET_LABEL[gameState.called.pocket]}袋`
      : null
    return (
      <div key={i} className={`player-box ${active ? 'active' : ''}`}>
        <span className="player-name">{label}</span>
        <span className="player-group">
          {myCall ?? (group ? GROUP_LABEL[group] : isEight ? '未定'
            : gameState.rule === 'snooker' ? `目标:${snookerTargetLabel}`
            : nextTarget !== null ? `下一目标球:${nextTarget}`
            : RULE_LABEL[gameState.rule] ?? '—')}
        </span>
        <span className="player-balls">
          {isEight &&
            Array.from({ length: countRemaining(gameState, i) }).map((_, k) => (
              <i key={k} className={`ball-dot ${group === 'stripe' ? 'stripe' : ''}`} />
            ))}
        </span>
        {/* 八球/九球/十球为 Rack 胜负制,显示剩余球数 + 展示分(八球街机分/九十球进 n 号累计);
            14.1 显示进度（当前分 / 150）；一袋球显示进度（当前分 / 8）；斯诺克显示真实比分。
            剩余球数为中文+数字混排，走正文字体（展示字体数字基线偏低会错位） */}
        <span className={`player-score${gameState.rule === 'eightball' || gameState.rule === 'nineball' || gameState.rule === 'tenball' ? ' count' : ''}`}>
          {gameState.rule === 'straight' ? `${gameState.scores[i]} / ${gameState.target}`
            : gameState.rule === 'onepocket' ? `${gameState.scores[i]} / ${gameState.ballsToWin[i]}`
            : gameState.rule === 'snooker' ? gameState.scores[i]
            : gameState.rule === 'eightball' ? `余 ${countRemaining(gameState, i)} · ${gameState.scores[i]}分`
            : `余 ${Math.max(0, (gameState.rule === 'nineball' ? 9 : 10) - gameState.pocketed.length)} · ${gameState.scores[i]}分`}
        </span>
      </div>
    )
  }

  return (
    <div className="hud">
      <div className="hud-bar">
        <button className="hud-btn" onClick={onMenu}>菜单</button>
        <button className="hud-btn" title="玩法介绍" onClick={() => setRulesOpen(true)}>?</button>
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
      {gameState.rule === 'onepocket' && (
        <div className="pocket-diagram" aria-label="袋口归属">
          <div className="pocket-row">
            <i className={pocketCls(0)} />
            <i className={pocketCls(4)} />
            <i className={pocketCls(1)} />
          </div>
          <div className="pocket-row">
            <i className={pocketCls(2)} />
            <i className={pocketCls(5)} />
            <i className={pocketCls(3)} />
          </div>
        </div>
      )}
      {/* 斯诺克信息条：红球剩余 + 目标色 + 自由球选择器 + 红后彩球目标改选 + miss 处置 */}
      {snooker && (
        <div className="snooker-info" aria-label="斯诺克信息">
          <span>红球剩余 {snooker.redsLeft}</span>
          <span className="sn-target">目标:{snookerTargetLabel}</span>
          {/* 自由球指定：犯规被斯诺克后 freeBallPending 待指定，或已指定可改选；
              只显示可指定彩球（不在 pocketed 且不在待复位 spotPending） */}
          {(snooker.freeBallPending || snooker.freeBall !== null) && (
            <span className="free-ball-picker" aria-label="自由球选择">
              自由球:
              {SN_COLOR_SEQ.filter((id) => !snooker.pocketed.includes(id) && !snooker.spotPending.includes(id) &&
                !(snooker.redsLeft === 0 && snooker.colorOn === id)).map((id) => (
                <button
                  key={id}
                  type="button"
                  className={`free-ball-btn ${snooker.freeBall === id ? 'active' : ''}`}
                  style={{ background: SN_COLOR_HEX[id] }}
                  onClick={() => onSetFreeBall?.(id)}
                  aria-label={`指定${SN_COLOR_LABEL[id]}球当红球`}
                  title={`指定${SN_COLOR_LABEL[id]}球当红球`}
                />
              ))}
            </span>
          )}
          {/* 红后彩球目标改选：红球阶段 colorOn 非空（进红后/自由球当红球后）→ 默认最高分，可改选 */}
          {snooker.redsLeft > 0 && snooker.colorOn !== null && (
            <span className="free-ball-picker" aria-label="彩球目标选择">
              彩球:
              {SN_COLOR_SEQ.filter((id) => !snooker.pocketed.includes(id) && !snooker.spotPending.includes(id)).map((id) => (
                <button
                  key={id}
                  type="button"
                  className={`free-ball-btn ${snooker.colorOn === id ? 'active' : ''}`}
                  style={{ background: SN_COLOR_HEX[id] }}
                  onClick={() => onSetColorOn?.(id)}
                  aria-label={`选${SN_COLOR_LABEL[id]}球为目标`}
                  title={`选${SN_COLOR_LABEL[id]}球为目标`}
                />
              ))}
            </span>
          )}
          {/* miss 处置：对方犯规判 miss 后由受害者选择原位继续或重摆重打 */}
          {snooker.missPending && (
            <span className="miss-picker" aria-label="miss 处置">
              犯规(miss):
              <button type="button" className="miss-btn" onClick={onMissAccept}>原位继续</button>
              <button type="button" className="miss-btn" onClick={onMissRerack}>重摆重打</button>
            </span>
          )}
        </div>
      )}
      {ordered && myTurn && (ordered.pushOutAvailable || ordered.pushOutActive || ordered.choicePending) && (
        <div className="snooker-info" aria-label="顺序球选择">
          {ordered.pushOutAvailable && <button type="button" className="miss-btn" onClick={onDeclarePushOut}>声明推杆</button>}
          {ordered.pushOutActive && <span>已声明推杆：可不先碰最小号，也无需碰库</span>}
          {ordered.choicePending && (
            <span className="miss-picker">
              选择下一杆：
              <button type="button" className="miss-btn" onClick={onChoiceAccept}>自己击球</button>
              <button type="button" className="miss-btn" onClick={onChoicePass}>交还对方</button>
            </span>
          )}
        </div>
      )}
      {gameState.rule === 'straight' && gameState.breakChoicePending && myTurn && (
        <div className="snooker-info" aria-label="14.1 开球犯规处置">
          <span className="miss-picker">
            开球犯规：
            <button type="button" className="miss-btn" onClick={onBreakAccept}>接受台面</button>
            <button type="button" className="miss-btn" onClick={onBreakReplay}>要求重开</button>
          </span>
        </div>
      )}
      {gameState.rule === 'eightball' && gameState.breakChoicePending && myTurn && (
        <div className="snooker-info" aria-label="八球开球 8 号处置">
          <span className="miss-picker">
            开球进 8 号：
            <button type="button" className="miss-btn" onClick={onEightSpot}>复位 8 号继续</button>
            <button type="button" className="miss-btn" onClick={onEightRerack}>重新开球</button>
          </span>
        </div>
      )}
      <div className="message">
        {needCall
          ? gameState.rule === 'straight'
            ? '请先点击目标球，再点击袋口声明'
            : '请先点击目标球，再点击袋口声明'
          : onlineStatus && gameState.currentPlayer === (isHost ? 1 : 0) && gameState.phase !== 'game-over'
            ? '等待对方击球…'
            : gameState.message}
      </div>
      {gameState.phase === 'game-over' && (
        <div className="game-over-overlay">
          <div className="game-over-box">
            <h2>{gameState.winner === null ? '平局' : `玩家 ${gameState.winner + 1}${isAI && gameState.winner === 1 ? '（AI）' : ''} 获胜！`}</h2>
            {formatScore(gameState) && <p className="final-score">{formatScore(gameState)}</p>}
            <p>{gameState.message}</p>
            <button onClick={onRestart}>再来一局</button>
            <button onClick={onMenu}>返回菜单</button>
          </div>
        </div>
      )}
      {rulesOpen && <RulesHelp current={gameState.rule} onClose={() => setRulesOpen(false)} />}
    </div>
  )
}
