// 菜单设置持久化：localStorage 读写（容错解析），记住玩家上次的选择。
// 与 stats/storage.ts 同款容错模式——任何失败回退默认
import type { Difficulty } from './ai/aiPlayer'
import type { Rule } from './rules/types'

export interface Settings {
  mode: 'pvp' | 'ai' | 'online'
  difficulty: Difficulty
  control: 'drag' | 'point'
  sound: boolean
  rule: Rule
}

export const DEFAULT_SETTINGS: Settings = { mode: 'ai', difficulty: 'medium', control: 'drag', sound: true, rule: 'eightball' }

const KEY = 'billiard2d.settings.v1'

const DIFFS: Difficulty[] = ['easy', 'medium', 'hard']
// 玩法白名单单一来源：match.ts 的 RULE_IDS、StatsPanel 的 RULE_FILTERS 均由此派生，防双列表漂移
export const ALL_RULES: Rule[] = ['eightball', 'nineball', 'tenball', 'snooker', 'straight', 'onepocket']

export function loadSettings(): Settings {
  try {
    const raw = localStorage.getItem(KEY)
    if (!raw) return DEFAULT_SETTINGS
    const p = JSON.parse(raw) as Partial<Settings>
    return {
      mode: p.mode === 'pvp' || p.mode === 'ai' || p.mode === 'online' ? p.mode : DEFAULT_SETTINGS.mode,
      difficulty: DIFFS.includes(p.difficulty as Difficulty) ? (p.difficulty as Difficulty) : DEFAULT_SETTINGS.difficulty,
      control: p.control === 'drag' || p.control === 'point' ? p.control : DEFAULT_SETTINGS.control,
      sound: typeof p.sound === 'boolean' ? p.sound : DEFAULT_SETTINGS.sound,
      // 旧存档无 rule 字段（undefined 不在 ALL_RULES 内）→ 回退 eightball
      rule: ALL_RULES.includes(p.rule as Rule) ? (p.rule as Rule) : DEFAULT_SETTINGS.rule
    }
  } catch {
    return DEFAULT_SETTINGS
  }
}

export function saveSettings(s: Settings): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(s))
  } catch {
    // 存储失败不影响游戏
  }
}
