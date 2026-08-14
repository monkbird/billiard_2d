import { afterEach, describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS, loadSettings, saveSettings } from './settings'

const KEY = 'billiard2d.settings.v1'

function mockStorage(): Map<string, string> {
  const store = new Map<string, string>()
  ;(globalThis as { localStorage: unknown }).localStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v)
  }
  return store
}

describe('loadSettings / saveSettings', () => {
  afterEach(() => {
    delete (globalThis as { localStorage?: unknown }).localStorage
  })

  it('无存储时返回默认设置', () => {
    mockStorage()
    expect(loadSettings()).toEqual(DEFAULT_SETTINGS)
  })

  it('保存后能读回（round-trip）', () => {
    const store = mockStorage()
    saveSettings({ mode: 'pvp', difficulty: 'hard', control: 'point', sound: false, rule: 'eightball' })
    expect(loadSettings()).toEqual({ mode: 'pvp', difficulty: 'hard', control: 'point', sound: false, rule: 'eightball' })
    expect(store.get(KEY)).toBe(JSON.stringify({ mode: 'pvp', difficulty: 'hard', control: 'point', sound: false, rule: 'eightball' }))
  })

  it('损坏 JSON 回退默认', () => {
    mockStorage().set(KEY, '{broken json!!!')
    expect(loadSettings()).toEqual(DEFAULT_SETTINGS)
  })

  it('非法值字段逐个回退默认', () => {
    mockStorage().set(KEY, JSON.stringify({ mode: 'bogus', difficulty: 'hard', control: 'drag', sound: true }))
    expect(loadSettings()).toEqual({ ...DEFAULT_SETTINGS, difficulty: 'hard' })
  })

  it('localStorage 不可用时静默回退', () => {
    delete (globalThis as { localStorage?: unknown }).localStorage
    expect(loadSettings()).toEqual(DEFAULT_SETTINGS)
    saveSettings(DEFAULT_SETTINGS) // 不抛异常
  })

  it('rule 默认 eightball,持久化读写', () => {
    mockStorage()
    expect(DEFAULT_SETTINGS.rule).toBe('eightball')
    saveSettings({ ...DEFAULT_SETTINGS, rule: 'snooker' })
    expect(loadSettings().rule).toBe('snooker')
  })

  it('旧存档缺 rule 字段回退 eightball', () => {
    mockStorage().set(KEY, JSON.stringify({ mode: 'ai', difficulty: 'medium', control: 'drag', sound: true }))
    expect(loadSettings().rule).toBe('eightball')
  })
})
