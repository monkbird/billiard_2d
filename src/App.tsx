import { useCallback, useEffect, useRef, useState } from 'react'
import GameCanvas from './components/GameCanvas'
import HUD from './components/HUD'
import Menu from './components/Menu'
import StatsPanel from './components/StatsPanel'
import type { Settings } from './components/Menu'
import { SoundFX } from './game/audio/sound'
import { createSimulation, placeCueBall, shoot } from './game/physics/engine'
import { createTable, rackBalls } from './game/table'
import { applyShot, confirmCuePlaced, countRemaining, createGame } from './game/rules/eightball'
import type { GameState, ShotOutcome } from './game/rules/eightball'
import { chooseAIShot, chooseBreakShot } from './game/ai/aiPlayer'
import type { Difficulty } from './game/ai/aiPlayer'
import { accumulateMatchStats, buildMatchRecord, emptyMatchStats } from './game/stats/match'
import type { MatchStats } from './game/stats/match'
import { applyRecord, loadStats, saveStats } from './game/stats/storage'

const table = createTable()

// AI 思考时间按难度递增：简单少想（易失误）、困难多想（走位/防守搜索量大，决策更准）
const AI_THINK_MS: Record<Difficulty, number> = { easy: 600, medium: 900, hard: 1400 }

export default function App() {
  const [screen, setScreen] = useState<'menu' | 'game'>('menu')
  const [settings, setSettings] = useState<Settings>({ mode: 'ai', difficulty: 'medium', control: 'drag', sound: true })
  const [gameState, setGameState] = useState<GameState>(() => createGame('ai'))
  const [statsOpen, setStatsOpen] = useState(false)
  // 初始 sim 仅占位：挂载时 screen='menu' 不会渲染到画布，startGame 时会重建
  const simRef = useRef(createSimulation(rackBalls(table), table))
  const soundRef = useRef(new SoundFX())
  // 本局统计与落库标记：局末（game-over）时写入 localStorage 并判定成就
  const statsRef = useRef<MatchStats>(emptyMatchStats())
  const recordedRef = useRef(false)
  // gameState 同步 ref：onShotResolved 需读取"applyShot 前的状态"做统计累计
  const gameStateRef = useRef(gameState)
  useEffect(() => {
    gameStateRef.current = gameState
  }, [gameState])

  useEffect(() => {
    soundRef.current.enabled = settings.sound
  }, [settings.sound])

  const resetGame = useCallback(() => {
    simRef.current = createSimulation(rackBalls(table), table)
    // 新 sim 的 shotActive=true 由引擎空闲自停处理（GameCanvas 首帧即停），无需手动复位
    statsRef.current = emptyMatchStats()
    recordedRef.current = false
    setGameState(createGame(settings.mode))
  }, [settings.mode])

  const startGame = (s: Settings) => {
    setSettings(s)
    setGameState(createGame(s.mode))
    simRef.current = createSimulation(rackBalls(table), table)
    statsRef.current = emptyMatchStats()
    recordedRef.current = false
    setScreen('game')
  }

  const onShotResolved = useCallback((outcome: ShotOutcome) => {
    // 副作用放在 updater 外：React StrictMode 下 updater 可能被执行两次，改 sim 的副作用不能进 updater
    if (outcome.pocketedIds.includes(0)) {
      simRef.current.balls[0].inPlay = false
    }
    const prev = gameStateRef.current
    const next = applyShot(prev, outcome)
    accumulateMatchStats(statsRef.current, prev, next, outcome)
    gameStateRef.current = next
    setGameState(next)
  }, [])

  // 局末落库：构建对局记录 → 追加历史/更新累计/判定成就 → 持久化
  useEffect(() => {
    if (gameState.phase !== 'game-over' || recordedRef.current) return
    recordedRef.current = true
    const record = buildMatchRecord(gameState, statsRef.current, settings)
    const { data } = applyRecord(loadStats(), record)
    saveStats(data)
  }, [gameState, settings])

  const onCuePlaced = useCallback(() => {
    setGameState((prev) => confirmCuePlaced(prev))
  }, [])

  // 重摆（开球 8 号进袋）
  useEffect(() => {
    if (gameState.needsRerack) {
      simRef.current = createSimulation(rackBalls(table), table)
      setGameState((s) => ({ ...s, needsRerack: false, message: '重摆完成，请重新开球' }))
    }
  }, [gameState.needsRerack])

  // AI 回合：击球与自由球摆放
  // 花色未定（groups[1] === null）时 AI 按 'solid' 搜索线路——打进全色球即定花色，逻辑自洽
  useEffect(() => {
    if (screen !== 'game' || settings.mode !== 'ai') return
    if (gameState.phase === 'game-over') return
    const isAITurn = gameState.currentPlayer === 1
    if (!isAITurn) return
    const sim = simRef.current
    if (sim.shotActive) return
    const cue = sim.balls[0]
    // 己方 7 球清完后改为瞄准 8 号：否则目标过滤（ballGroup(b.id) === group）找不到任何球，
    // AI 永远打安全球、对局永不结束
    const group = countRemaining(gameState, 1) === 0 ? 'eight' : gameState.groups[1] ?? 'solid'
    const timer = window.setTimeout(() => {
      // 防御性 re-check：思考窗口内若玩家已抢先击球（shotActive 为真）或对局已结束，
      // 放弃本次出杆，避免与玩家击球双击导致 events 被清空、进袋记录丢失
      if (sim.shotActive) return
      if (gameState.phase === 'game-over') return
      if (gameState.phase === 'free-ball') {
        // AI 自由球：摆在 headSpot，若被占则沿开球线方向找空位
        let placed = placeCueBall(sim, { ...table.headSpot }, 'free')
        if (!placed) {
          for (const dy of [40, -40, 80, -80, 120]) {
            if (placeCueBall(sim, { x: table.headSpot.x, y: table.headSpot.y + dy }, 'free')) { placed = true; break }
          }
        }
        // placeCueBall 成功时内部已置 inPlay=true；全部失败（实际不可达）保持白球离桌，
        // 仅防御告警，仍调 onCuePlaced 避免 AI 回合卡死（重叠由物理分离处理）
        if (!placed) console.warn('AI 自由球摆放全部失败，保持白球离桌')
        onCuePlaced()
      } else {
        // 开球走专门策略（炸散球堆 + 全力），常规击球走 AI 决策
        const shot = gameState.phase === 'break'
          ? chooseBreakShot(table)
          : chooseAIShot(cue.pos, sim.balls, table, group, settings.difficulty)
        shoot(sim, shot.dir, shot.power)
      }
    }, AI_THINK_MS[settings.difficulty])
    return () => clearTimeout(timer)
  }, [screen, settings.mode, settings.difficulty, gameState])

  // AI 模式下仅玩家 0（人类）在自己回合可输入：否则 AI 900ms 思考窗口内玩家可抢先击球，
  // 与 AI 定时器形成双击，shoot() 清空 events 导致进袋记录丢失（软锁）；PvP 两人同屏不限
  const inputEnabled =
    gameState.phase !== 'game-over' &&
    !gameState.needsRerack &&
    (settings.mode === 'pvp' || gameState.currentPlayer === 0)

  const panel = statsOpen && <StatsPanel onClose={() => setStatsOpen(false)} />
  if (screen === 'menu') {
    return (
      <div className="app">
        <Menu onStart={startGame} onStats={() => setStatsOpen(true)} />
        {panel}
      </div>
    )
  }
  return (
    <div className="app">
      <HUD
        gameState={gameState}
        settings={settings}
        onRestart={resetGame}
        onMenu={() => setScreen('menu')}
        onStats={() => setStatsOpen(true)}
      />
      <GameCanvas
        sim={simRef.current}
        controlMode={settings.control}
        enabled={inputEnabled}
        // 自由球（含白球在桌的非落袋犯规）与开球阶段都可摆放；否则非落袋犯规后玩家无法摆自由球
        cueInHand={!simRef.current.balls[0].inPlay || gameState.phase === 'break' || gameState.phase === 'free-ball'}
        cueConstraint={gameState.phase === 'break' ? 'behind-head-string' : 'free'}
        onShotResolved={onShotResolved}
        onCuePlaced={onCuePlaced}
        sound={soundRef.current}
      />
      {panel}
    </div>
  )
}
