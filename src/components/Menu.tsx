import { useEffect, useState } from 'react'
import type { Difficulty } from '../game/ai/aiPlayer'
import { loadSettings, saveSettings } from '../game/settings'
import type { Settings } from '../game/settings'

export type { Settings } from '../game/settings'

const DIFF_LABEL: Record<Difficulty, string> = { easy: '简单', medium: '中等', hard: '困难' }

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
  useEffect(() => {
    saveSettings({ mode, difficulty, control, sound })
  }, [mode, difficulty, control, sound])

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
      <button className="start-btn" onClick={() => onStart({ mode, difficulty, control, sound })}>开始游戏</button>
      <div className="menu-stats-row">
        <button className="stats-btn" onClick={onStats}>成就 · 战绩</button>
        <button className="stats-btn" onClick={onOnline}>局域网联机</button>
      </div>
      <p className="menu-hint">规则：开球后首个进袋球定花色 · 打进己方球继续 · 犯规对方自由球 · 8 号最后打进获胜</p>
    </div>
  )
}
