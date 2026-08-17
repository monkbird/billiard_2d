import { useEffect, useState } from 'react'
import type { Difficulty } from '../game/ai/aiPlayer'
import { loadSettings, saveSettings } from '../game/settings'
import type { Settings } from '../game/settings'
import { isRegisteredRule } from '../game/rules'
import type { Rule } from '../game/rules/types'

export type { Settings } from '../game/settings'

const DIFF_LABEL: Record<Difficulty, string> = { easy: '简单', medium: '中等', hard: '困难' }

// 玩法名映射：Menu 与 OnlineMenu 共用（OnlineMenu 创建房间时需选玩法）
export const RULES_LABEL: Record<Rule, string> = {
  eightball: '黑八',
  nineball: '九球',
  tenball: '十球',
  snooker: '斯诺克',
  straight: '14.1',
  onepocket: '一袋球'
}

// 玩法一句话提示：菜单底部提示随当前选中玩法切换（原静态八球文案，各玩法核心规则浓缩）
const RULE_HINT: Record<Rule, string> = {
  eightball: '开球后首个进袋球定花色 · 打进己方球继续 · 犯规对方自由球 · 8 号最后打进获胜',
  nineball: '顺序击打最小号 · 先打进 9 号获胜',
  tenball: '按序击球并声明袋口 · 错袋失机',
  snooker: '红彩交替 · 罚分给对方 · 彩球复位',
  straight: '任何球均可 · 叫球叫袋 · 150 分胜',
  onepocket: '只进自己认领的袋口 · 先 8 颗胜'
}

export default function Menu({ onStart, onStats, onOnline }: {
  onStart: (s: Settings) => void
  onStats: () => void
  onOnline: () => void
}) {
  // 初始值从上次保存的选择恢复；任一变化即写回，下次打开记住
  const [initial] = useState(loadSettings)
  const [mode, setMode] = useState<'pvp' | 'ai'>(initial.mode === 'online' ? 'ai' : initial.mode)
  const [difficulty, setDifficulty] = useState<Difficulty>(initial.difficulty)
  const [control, setControl] = useState<'drag' | 'point'>(initial.control)
  const [sound, setSound] = useState(initial.sound)
  const [rule, setRule] = useState<Rule>(initial.rule)
  useEffect(() => {
    saveSettings({ mode, difficulty, control, sound, rule })
  }, [mode, difficulty, control, sound, rule])

  return (
    <div className="menu">
      <h1><span className="title-en">2D</span> 桌面台球</h1>
      <p className="menu-sub">EIGHT BALL · 黑八俱乐部</p>
      <div className="menu-divider">◆</div>
      <div className="menu-group">
        <label>对战模式</label>
        <div className="menu-row">
          <button className={mode === 'pvp' ? 'active' : ''} onClick={() => setMode('pvp')}>双人对战</button>
          <button className={mode === 'ai' ? 'active' : ''} onClick={() => setMode('ai')}>对战 AI</button>
        </div>
      </div>
      <div className="menu-group">
        <label>玩法</label>
        <div className="menu-row">
          {/* 未登记玩法（Object.keys(RULES) 动态判定）禁用 + 开发中标注；规则登记后自动可点 */}
          {(Object.keys(RULES_LABEL) as Rule[]).map((r) => {
            const registered = isRegisteredRule(r)
            return (
              <button
                key={r}
                className={rule === r ? 'active' : ''}
                disabled={!registered}
                onClick={() => setRule(r)}
              >
                {RULES_LABEL[r]}{!registered && ' 开发中'}
              </button>
            )
          })}
        </div>
      </div>
      {mode === 'ai' && (
        <div className="menu-group">
          <label>AI 难度</label>
          <div className="menu-row">
            {(['easy', 'medium', 'hard'] as Difficulty[]).map((d) => (
              <button key={d} className={difficulty === d ? 'active' : ''} onClick={() => setDifficulty(d)}>
                {DIFF_LABEL[d]}
              </button>
            ))}
          </div>
        </div>
      )}
      <div className="menu-group">
        <label>操作方式</label>
        <div className="menu-row">
          <button className={control === 'drag' ? 'active' : ''} onClick={() => setControl('drag')}>拖拽式（向后拉杆）</button>
          <button className={control === 'point' ? 'active' : ''} onClick={() => setControl('point')}>指向式（指向+滚轮调力）</button>
        </div>
      </div>
      <div className="menu-group">
        <label>
          <input type="checkbox" checked={sound} onChange={(e) => setSound(e.target.checked)} /> 音效
        </label>
      </div>
      <button className="start-btn" onClick={() => onStart({ mode, difficulty, control, sound, rule })}>开始游戏</button>
      <div className="menu-stats-row">
        <button className="stats-btn" onClick={onStats}>成就 · 战绩</button>
        <button className="stats-btn" onClick={onOnline}>局域网联机</button>
      </div>
      <p className="menu-hint">规则：{RULE_HINT[rule]}</p>
    </div>
  )
}
