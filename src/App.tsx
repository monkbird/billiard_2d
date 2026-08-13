import { useCallback, useEffect, useRef, useState } from 'react'
import GameCanvas from './components/GameCanvas'
import HUD from './components/HUD'
import Menu from './components/Menu'
import type { Settings } from './components/Menu'
import { SoundFX } from './game/audio/sound'
import { createSimulation, placeCueBall, shoot } from './game/physics/engine'
import { createTable, rackBalls } from './game/table'
import { applyShot, confirmCuePlaced, createGame } from './game/rules/eightball'
import type { GameState, ShotOutcome } from './game/rules/eightball'
import { chooseAIShot } from './game/ai/aiPlayer'

const table = createTable()

export default function App() {
  const [screen, setScreen] = useState<'menu' | 'game'>('menu')
  const [settings, setSettings] = useState<Settings>({ mode: 'ai', difficulty: 'medium', control: 'drag', sound: true })
  const [gameState, setGameState] = useState<GameState>(() => createGame('ai'))
  // 初始 sim 仅占位：挂载时 screen='menu' 不会渲染到画布，startGame 时会重建
  const simRef = useRef(createSimulation(rackBalls(table), table))
  const soundRef = useRef(new SoundFX())

  useEffect(() => {
    soundRef.current.enabled = settings.sound
  }, [settings.sound])

  const resetGame = useCallback(() => {
    simRef.current = createSimulation(rackBalls(table), table)
    // createSimulation 默认 shotActive=true，而摆好的球全静止：若不复位，loop 里
    // isSettled 恒真 → stepSimulation 永不执行 → shotActive 永不复位 → 输入被永久屏蔽
    simRef.current.shotActive = false
    setGameState(createGame(settings.mode))
  }, [settings.mode])

  const startGame = (s: Settings) => {
    setSettings(s)
    setGameState(createGame(s.mode))
    simRef.current = createSimulation(rackBalls(table), table)
    simRef.current.shotActive = false // 同上：新 sim 必须复位 shotActive，否则开局即锁死输入
    setScreen('game')
  }

  const onShotResolved = useCallback((outcome: ShotOutcome) => {
    // 副作用放在 updater 外：React StrictMode 下 updater 可能被执行两次，改 sim 的副作用不能进 updater
    if (outcome.pocketedIds.includes(0)) {
      simRef.current.balls[0].inPlay = false
    }
    setGameState((prev) => applyShot(prev, outcome))
  }, [])

  const onCuePlaced = useCallback(() => {
    setGameState((prev) => confirmCuePlaced(prev))
  }, [])

  // 重摆（开球 8 号进袋）
  useEffect(() => {
    if (gameState.needsRerack) {
      simRef.current = createSimulation(rackBalls(table), table)
      simRef.current.shotActive = false // 同上：重摆后的新 sim 同样需要复位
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
    const group = gameState.groups[1] ?? 'solid'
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
        const shot = chooseAIShot(cue.pos, sim.balls, table, group, settings.difficulty)
        shoot(sim, shot.dir, shot.power)
      }
    }, 900)
    return () => clearTimeout(timer)
  }, [screen, settings.mode, settings.difficulty, gameState])

  // AI 模式下仅玩家 0（人类）在自己回合可输入：否则 AI 900ms 思考窗口内玩家可抢先击球，
  // 与 AI 定时器形成双击，shoot() 清空 events 导致进袋记录丢失（软锁）；PvP 两人同屏不限
  const inputEnabled =
    gameState.phase !== 'game-over' &&
    !gameState.needsRerack &&
    (settings.mode === 'pvp' || gameState.currentPlayer === 0)

  if (screen === 'menu') {
    return (
      <div className="app">
        <Menu onStart={startGame} />
      </div>
    )
  }
  return (
    <div className="app">
      <HUD gameState={gameState} settings={settings} onRestart={resetGame} onMenu={() => setScreen('menu')} />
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
    </div>
  )
}
