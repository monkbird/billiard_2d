import { useState } from 'react'
import type { Difficulty } from '../game/ai/aiPlayer'

export interface Settings {
  mode: 'pvp' | 'ai'
  difficulty: Difficulty
  control: 'drag' | 'point'
  sound: boolean
}

const DIFF_LABEL: Record<Difficulty, string> = { easy: '简单', medium: '中等', hard: '困难' }

export default function Menu({ onStart }: { onStart: (s: Settings) => void }) {
  const [mode, setMode] = useState<'pvp' | 'ai'>('ai')
  const [difficulty, setDifficulty] = useState<Difficulty>('medium')
  const [control, setControl] = useState<'drag' | 'point'>('drag')
  const [sound, setSound] = useState(true)

  return (
    <div className="menu">
      <h1>🎱 2D 桌面台球</h1>
      <p className="menu-sub">八球规则 · 预瞄轨迹 · 多段反弹预测</p>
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
          <button className={control === 'point' ? 'active' : ''} onClick={() => setControl('point')}>指向式（鼠标指向+滚轮力度）</button>
        </div>
      </div>
      <div className="menu-group">
        <label>
          <input type="checkbox" checked={sound} onChange={(e) => setSound(e.target.checked)} /> 音效
        </label>
      </div>
      <button className="start-btn" onClick={() => onStart({ mode, difficulty, control, sound })}>开始游戏</button>
      <p className="menu-hint">规则：开球后首个进袋球定花色 · 打进己方球继续 · 犯规对方自由球 · 8 号最后打进获胜</p>
    </div>
  )
}
