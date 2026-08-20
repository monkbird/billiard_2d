import { useState } from 'react'
import { ACHIEVEMENTS, achievementGroup } from '../game/stats/achievements'
import type { AchievementDef } from '../game/stats/achievements'
import type { MatchRecord } from '../game/stats/match'
import { ruleHasScore } from '../game/stats/match'
import { loadStats } from '../game/stats/storage'
import { ALL_RULES } from '../game/settings'
import type { Rule } from '../game/rules/types'

const MODE_LABEL = { ai: '对战 AI', pvp: '双人对战' } as const
const DIFF_LABEL = { easy: '简单', medium: '中等', hard: '困难' } as const
const CATS: ('生涯' | '技巧' | '高分·AI')[] = ['生涯', '技巧', '高分·AI']
const RULE_LABEL: Record<Rule, string> = {
  eightball: '黑八', nineball: '九球', tenball: '十球', snooker: '斯诺克', straight: '14.1', onepocket: '一袋球'
}
// 筛选选项派生自 settings.ts 的 ALL_RULES（单一来源；"全部"选项保留在 JSX 中，UI 不变）
const RULE_FILTERS: Rule[] = ALL_RULES

export function recordLine(r: MatchRecord): string {
  const myIdx = r.onlineRole === 'guest' ? 1 : 0
  const win = r.winner === null ? '平局'
    : r.onlineRole !== undefined ? (r.winner === myIdx ? '本机胜' : '对手胜')
      : r.winner === 0 ? '玩家 1 胜' : r.mode === 'ai' ? 'AI 胜' : '玩家 2 胜'
  const fouls = r.fouls[0] + r.fouls[1] > 0 ? ` · 犯规 ${r.fouls[0] + r.fouls[1]}` : ''
  // 无分玩法（八球/九球/十球）不显示比分；有分玩法显示真实比分
  const score = ruleHasScore(r.rule) ? ` · ${r.scores[0]}:${r.scores[1]}` : ''
  return `${win}${score}${fouls} · ${r.shots} 杆`
}

export default function StatsPanel({ onClose }: { onClose: () => void }) {
  const [tab, setTab] = useState<'achievements' | 'records'>('achievements')
  // 折叠组展开状态：数值递增成就归档为组，点击组头展开/收起
  const [openGroups, setOpenGroups] = useState<Set<string>>(new Set())
  // 战绩玩法筛选：'all' = 全部玩法；否则按 record.rule 过滤
  const [ruleFilter, setRuleFilter] = useState<Rule | 'all'>('all')
  const stats = loadStats() // 每次打开重新读取，保证最新

  const toggleGroup = (g: string) => {
    setOpenGroups((prev) => {
      const next = new Set(prev)
      if (next.has(g)) next.delete(g)
      else next.add(g)
      return next
    })
  }

  const filteredRecords = ruleFilter === 'all' ? stats.records : stats.records.filter((r) => r.rule === ruleFilter)

  const achItem = (a: AchievementDef) => {
    const at = stats.achievements[a.id]
    return (
      <li key={a.id} className={`ach-item ${at ? 'unlocked' : 'locked'}`}>
        <span className="ach-icon">{at ? a.icon : '🔒'}</span>
        <div className="ach-info">
          <span className="ach-name">{a.name}</span>
          <span className="ach-desc">{a.desc}</span>
        </div>
        <span className="ach-time">{at ?? ''}</span>
      </li>
    )
  }

  return (
    <div className="stats-overlay" onClick={onClose}>
      <div className="stats-panel" onClick={(e) => e.stopPropagation()}>
        <div className="stats-head">
          <h2>成就 · 战绩</h2>
          <button className="stats-close" onClick={onClose}>✕</button>
        </div>
        <div className="stats-tabs">
          <button className={tab === 'achievements' ? 'active' : ''} onClick={() => setTab('achievements')}>
            成就（{Object.keys(stats.achievements).length}/{ACHIEVEMENTS.length}）
          </button>
          <button className={tab === 'records' ? 'active' : ''} onClick={() => setTab('records')}>战绩</button>
        </div>

        {tab === 'achievements' ? (
          <div className="stats-body">
            {CATS.map((cat) => {
              const items = ACHIEVEMENTS.filter((a) => a.cat === cat)
              const renderedGroups = new Set<string>()
              return (
                <div key={cat} className="ach-cat">
                  <h3>{cat}</h3>
                  {items.map((a) => {
                    const g = achievementGroup(a.id)
                    // 组块：整组聚合到第一个成员的位置，后续成员跳过
                    if (g && !renderedGroups.has(g)) {
                      renderedGroups.add(g)
                      const members = items.filter((x) => achievementGroup(x.id) === g)
                      const unlocked = members.filter((m) => stats.achievements[m.id]).length
                      const open = openGroups.has(g)
                      return (
                        <div key={g} className="ach-group">
                          <button className="ach-group-head" onClick={() => toggleGroup(g)}>
                            <span className="ach-group-name">{g}</span>
                            <span className="ach-group-count">{unlocked}/{members.length}</span>
                            <span className="ach-group-arrow">{open ? '▾' : '▸'}</span>
                          </button>
                          {open && <ul className="ach-list">{members.map((m) => achItem(m))}</ul>}
                        </div>
                      )
                    }
                    if (!g) return <ul key={a.id} className="ach-list">{achItem(a)}</ul>
                    return null
                  })}
                </div>
              )
            })}
          </div>
        ) : (
          <div className="stats-body">
            {stats.best ? (
              <div className="best-card">
                <span className="best-label">最高积分</span>
                <span className="best-score">{stats.best.score}</span>
                <span className="best-meta">
                  {stats.best.date} · {MODE_LABEL[stats.best.mode]}
                  {stats.best.difficulty ? ` · ${DIFF_LABEL[stats.best.difficulty]}` : ''}
                  {stats.best.winner === 0 ? ' · 获胜' : stats.best.winner === 1 ? ' · 落败' : ' · 平局'}
                </span>
              </div>
            ) : (
              <div className="best-card empty">
                {stats.totals.games > 0 ? '无比分玩法不统计最高积分' : '暂无对局记录，开始你的第一局！'}
              </div>
            )}
            <div className="totals-row">
              <span>总对局 <b>{stats.totals.games}</b></span>
              <span>胜场 <b>{stats.totals.wins}</b></span>
              <span>击败 AI <b>{stats.totals.aiWins}</b></span>
            </div>
            <div className="rec-head-row">
              <h3 className="rec-head">最近对局</h3>
              <select
                className="rec-filter"
                value={ruleFilter}
                onChange={(e) => setRuleFilter(e.target.value as Rule | 'all')}
                aria-label="按玩法筛选战绩"
              >
                <option value="all">全部</option>
                {RULE_FILTERS.map((r) => (
                  <option key={r} value={r}>{RULE_LABEL[r]}</option>
                ))}
              </select>
            </div>
            {filteredRecords.length === 0 ? (
              <p className="rec-empty">暂无记录</p>
            ) : (
              <ul className="rec-list">
                {filteredRecords.slice(0, 20).map((r, i) => (
                  <li key={i}>
                    <span className="rec-date">{r.date}</span>
                    <span className="rec-line">{recordLine(r)}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
