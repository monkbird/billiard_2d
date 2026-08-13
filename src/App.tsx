import { useMemo, useRef } from 'react'
import GameCanvas from './components/GameCanvas'
import { createSimulation } from './game/physics/engine'
import { createTable, rackBalls } from './game/table'
import type { ShotOutcome } from './game/rules/eightball'

export default function App() {
  const sim = useMemo(() => {
    const table = createTable()
    const s = createSimulation(rackBalls(table), table)
    // createSimulation 默认 shotActive=true，而摆好的球全静止：若不复位，loop 里
    // isSettled 恒真 → stepSimulation 永不执行 → shotActive 永不复位 → 输入被永久屏蔽
    s.shotActive = false
    return s
  }, [])
  const onShotResolved = useRef((o: ShotOutcome) => {
    console.log('shot resolved', o)
  })
  return (
    <div className="app">
      <GameCanvas sim={sim} controlMode="drag" enabled onShotResolved={onShotResolved.current} />
    </div>
  )
}
