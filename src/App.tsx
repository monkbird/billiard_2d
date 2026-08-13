import { useMemo } from 'react'
import GameCanvas from './components/GameCanvas'
import { createSimulation } from './game/physics/engine'
import { createTable, rackBalls } from './game/table'

export default function App() {
  const sim = useMemo(() => {
    const table = createTable()
    return createSimulation(rackBalls(table), table)
  }, [])
  return (
    <div className="app">
      <GameCanvas sim={sim} />
    </div>
  )
}
