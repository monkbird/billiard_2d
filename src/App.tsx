import { useCallback, useEffect, useRef, useState } from 'react'
import GameCanvas from './components/GameCanvas'
import HUD from './components/HUD'
import TableBalls from './components/TableBalls'
import Menu from './components/Menu'
import OnlineMenu from './components/OnlineMenu'
import StatsPanel from './components/StatsPanel'
import type { Settings } from './components/Menu'
import { DEFAULT_SETTINGS } from './game/settings'
import { SoundFX } from './game/audio/sound'
import { createSimulation, placeBall, placeCueBall, shoot } from './game/physics/engine'
import { createTable } from './game/table'
import { RULES, isRegisteredRule } from './game/rules'
import type { RegisteredRule, RuleModule } from './game/rules'
import { SN_D_RADIUS } from './game/physics/constants'
import { rerackStraight, resolveBreakChoice } from './game/rules/straight'
import { pickPocket } from './game/rules/onepocket'
import { declarePushOut as declareNinePushOut, resolveChoice as resolveNineChoice } from './game/rules/nineball'
import { declarePushOut as declareTenPushOut, resolveChoice as resolveTenChoice } from './game/rules/tenball'
import { resolveBreakEightChoice } from './game/rules/eightball'
import { BLACK, SPOT_POS, VALUE, availableColorIds, computeSnookered, spotTargetPos } from './game/rules/snooker'
import type { SnookerState } from './game/rules/snooker'
import type { Ball } from './game/types'
import type { GameState } from './game/rules/types'
import type { Rule, ShotOutcome } from './game/rules/types'
import { chooseAIShot, chooseBreakShot } from './game/ai/aiPlayer'
import type { Difficulty } from './game/ai/aiPlayer'
import { accumulateMatchStats, buildMatchRecord, emptyMatchStats } from './game/stats/match'
import type { MatchStats } from './game/stats/match'
import { applyRecord, loadStats, saveStats } from './game/stats/storage'
import { NetConn } from './game/net/netConn'
import type { NetStatus } from './game/net/netConn'
import type { PeerMsg } from './game/net/protocol'
import type { Vec2 } from './game/physics/vec'
import { vDist, vLen } from './game/physics/vec'
import type { Simulation } from './game/physics/engine'

const table = createTable()

// 以指定点为中心向外正方形螺旋找最近空位（步长 = 球半径，上限 40 圈——900×450 台面
// 离任一点最远角约 34 圈，足够覆盖）。placeBall 失败不改动球状态，逐点探测安全；
// 台面最多 22 颗斯诺克球/15 颗美式球，必存在空位。
// 用途：一袋球拿球/开球进球复位 footSpot；斯诺克彩球复位 spotTargetPos 目标位
// 被红球等实际占用（spotTargetPos 只感知彩球点位+白球，无法感知红球位置）时兜底，
// 防止彩球（如黑球）进袋后因重叠无法摆回而永久消失
function placeNear(sim: Simulation, id: number, center: Vec2): boolean {
  if (placeBall(sim, id, { ...center })) return true
  const step = table.ballRadius
  for (let ring = 1; ring <= 40; ring++) {
    // 顺时针正方形螺旋四边：顶边左→右、右边上→下、底边右→左、左边下→上
    for (let k = -ring; k < ring; k++) {
      if (placeBall(sim, id, { x: center.x + k * step, y: center.y - ring * step })) return true
      if (placeBall(sim, id, { x: center.x + ring * step, y: center.y + k * step })) return true
      if (placeBall(sim, id, { x: center.x - k * step, y: center.y + ring * step })) return true
      if (placeBall(sim, id, { x: center.x - ring * step, y: center.y - k * step })) return true
    }
  }
  return false
}

// 一袋球拿球/开球进球复位到置球点：优先 footSpot，被占则螺旋兜底（复用 placeNear）
function placeAtFootSpot(sim: Simulation, id: number): boolean {
  return placeNear(sim, id, table.footSpot)
}

// 联机 WebSocket 地址：开发时 location.hostname 为 localhost/局域网 IP；生产部署由用户改端口。
// https 部署必须用 wss://，否则 WebSocket 被混合内容拦截（旧实现恒为 ws://）
const WS_URL = `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.hostname}:3001`

// AI 思考时间按难度递增：简单少想（易失误）、困难多想（走位/防守搜索量大，决策更准）
const AI_THINK_MS: Record<Difficulty, number> = { easy: 600, medium: 900, hard: 1400 }

// 双保险：settings.rule 未登记（存储异常/旧存档）时回退 eightball，
// 避免 RULES[rule] 为 undefined 导致创建对局崩溃；Menu 已按注册表禁用未登记玩法
function resolveRule(rule: Rule): RegisteredRule {
  if (isRegisteredRule(rule)) return rule
  console.warn(`未登记玩法 ${rule}，回退 eightball`)
  return 'eightball'
}

// 对局状态内 rule 恒为已登记（建局入口 resolveRule 兜底；applyShot/confirmCuePlaced
// 均保持同规则流转），由窄注册表索引返回该规则模块（结构同 GameCanvas 的
// RULES[rule as keyof typeof RULES] 纹理分发；未登记属防御分支，实际不会触发）
function ruleModule(rule: Rule): RuleModule<GameState> {
  return RULES[isRegisteredRule(rule) ? rule : 'eightball']
}

export default function App() {
  const [screen, setScreen] = useState<'menu' | 'game'>('menu')
  // 初始设置取自 settings.ts 的 DEFAULT_SETTINGS（单一来源，与 loadSettings 兜底同源）
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS)
  const rule = resolveRule(settings.rule)
  const [gameState, setGameState] = useState<GameState>(() => RULES[rule].createGame('ai'))
  const [statsOpen, setStatsOpen] = useState(false)
  const [online, setOnline] = useState<{ net: NetConn; role: 'host' | 'guest'; status: NetStatus; peerLeft: boolean } | null>(null)
  const [onlineMenuOpen, setOnlineMenuOpen] = useState(false)
  // 初始 sim 仅占位：挂载时 screen='menu' 不会渲染到画布，startGame 时会重建。
  // 惰性初始化：useRef 的初始值参数每次 render 都会被求值，直接传 createSimulation(...) 会白跑
  const simRef = useRef<Simulation | null>(null)
  if (simRef.current === null) simRef.current = createSimulation(RULES[rule].rackBalls(table), table)
  const soundRef = useRef(new SoundFX())
  // 本局统计与落库标记：局末（game-over）时写入 localStorage 并判定成就
  const statsRef = useRef<MatchStats>(emptyMatchStats())
  const recordedRef = useRef(false)
  // gameState 同步 ref：onShotResolved 需读取"applyShot 前的状态"做统计累计
  const gameStateRef = useRef(gameState)
  useEffect(() => {
    gameStateRef.current = gameState
  }, [gameState])
  // 本杆叫袋声明（十球/14.1）：onFire 击球瞬间从 UI 捕获写入，onShotResolved 读取后清空。
  // 评审修正：不用 setState 同步——React 异步批量调度下，物理 settle 回调可能读到旧 called，
  // 误判 Loss of turn；ref 写入与物理回调同帧，天然消除时序竞态
  const currentShotCallRef = useRef<{ ballId: number; pocket: number } | null>(null)
  // 斯诺克 miss 重摆的击球前球位快照：每次出杆前记录，miss 被要求重摆时恢复。
  // host 权威侧快照（所有击球都发生在 host 物理），guest 决策后通知 host 执行
  const preShotSnapshotRef = useRef<Ball[] | null>(null)
  const snapshotBalls = useCallback(() => {
    preShotSnapshotRef.current = simRef.current!.balls.map((b) => ({ ...b, pos: { ...b.pos }, vel: { ...b.vel } }))
  }, [])
  // online 最新值同步 ref：onShotResolved（空依赖）与 handlePeerMsg 均需读取最新 online
  const onlineRef = useRef(online)
  useEffect(() => {
    onlineRef.current = online
  }, [online])

  useEffect(() => {
    soundRef.current.enabled = settings.sound
  }, [settings.sound])

  const resetGame = useCallback(() => {
    simRef.current = createSimulation(RULES[rule].rackBalls(table), table)
    // 新 sim 的 shotActive=true 由引擎空闲自停处理（GameCanvas 首帧即停），无需手动复位
    statsRef.current = emptyMatchStats()
    recordedRef.current = false
    currentShotCallRef.current = null
    preShotSnapshotRef.current = null
    const initial = RULES[rule].createGame(settings.mode)
    gameStateRef.current = initial
    setGameState(initial)
  }, [settings.mode, rule])

  const startGame = (s: Settings) => {
    // 用新设置里的 rule 建局（新选的玩法可能与本 render 的 settings.rule 不同）
    const r = resolveRule(s.rule)
    setSettings(s)
    setGameState(RULES[r].createGame(s.mode))
    simRef.current = createSimulation(RULES[r].rackBalls(table), table)
    statsRef.current = emptyMatchStats()
    recordedRef.current = false
    currentShotCallRef.current = null
    preShotSnapshotRef.current = null
    setScreen('game')
  }

  // 对局层消息：host 权威（远端击球输入直接驱动本地物理 + 广播 state），guest 乐观（本地直接执行）
  const handlePeerMsg = useCallback((m: PeerMsg) => {
    if (m.type === 'shot') {
      // 只有 host 接受 guest 的击球输入；同时核验回合和阶段，避免延迟包/越权包
      // 在 host 回合或待处置阶段清空正在进行的一杆事件。
      const authoritative = onlineRef.current?.role === 'host'
      const current = gameStateRef.current
      if (!authoritative || current.currentPlayer !== 1 || current.phase === 'game-over' ||
          current.phase === 'pick-pocket' || current.phase === 'free-ball' || current.needsRerack ||
          ((current.rule === 'nineball' || current.rule === 'tenball') && current.choicePending) ||
          (current.rule === 'straight' && current.breakChoicePending) ||
          (current.rule === 'eightball' && current.breakChoicePending) ||
          (current.rule === 'snooker' && current.missPending) || vLen(m.dir) < 1e-9) return
      // host 权威：远端击球输入直接驱动本地物理
      // 守卫：本地 sim 尚有飞行中的球时拒绝注入——shoot 会清空 events，
      // 失步 guest 的击球会吞掉飞行中这杆的进袋记录、导致 host 结算缺袋
      if (simRef.current!.shotActive) return
      // 十球/14.1 叫袋：guest 击球消息携带 call，host 在 shoot 前写入 currentShotCallRef——
      // 物理 settle 回调 onShotResolved 从 ref 读取声明，与 React 异步批量调度解耦
      // （setState 同步会读到旧 called，误判 Loss of turn）
      if ((current.rule === 'tenball' || current.rule === 'straight') && current.phase === 'play' &&
          !(current.rule === 'tenball' && current.pushOutActive)) {
        const callable = current.rule === 'tenball'
          ? m.call !== null && m.call !== undefined && m.call.ballId >= 1 && m.call.ballId <= 10 && !current.pocketed.includes(m.call.ballId)
          : m.call !== null && m.call !== undefined && ruleModule(current.rule).legalTargets(current).includes(m.call.ballId)
        if (!m.call || m.call.pocket < 0 || m.call.pocket >= table.pockets.length || !callable) return
      }
      if (current.rule === 'eightball' && current.phase === 'play' &&
          (!m.call || !ruleModule(current.rule).legalTargets(current).includes(m.call.ballId) ||
            m.call.pocket < 0 || m.call.pocket >= table.pockets.length)) return
      if (current.rule === 'straight' && current.phase === 'break' && m.call &&
          !ruleModule(current.rule).legalTargets(current).includes(m.call.ballId)) return
      currentShotCallRef.current = m.call ?? null
      snapshotBalls()
      shoot(simRef.current!, m.dir, m.power, m.tip)
    } else if (m.type === 'pick-pocket') {
      // 一袋球选袋：guest 已本地乐观应用（onPickPocket 同步发送），host 权威侧同样应用，
      // 保证双方 gameState 一致（防失步/注入——仅 host 处理）
      if (onlineRef.current?.role !== 'host') return
      setGameState((prev) => prev.rule === 'onepocket' && prev.currentPlayer === 1
        ? pickPocket(prev as never, m.pocketIndex) as GameState : prev)
    } else if (m.type === 'free-ball') {
      // 斯诺克自由球指定（评审修订）：犯规被斯诺克后 freeBallPending 待玩家指定——
      // guest 指定后同步 host（host 权威结算 applyShot 必须用对 designation）
      if (onlineRef.current?.role !== 'host' || gameStateRef.current.currentPlayer !== 1) return
      setGameState((prev) => (prev.rule === 'snooker' && (prev.freeBallPending || prev.freeBall !== null) &&
        availableColorIds(prev).includes(m.ballId) && !(prev.redsLeft === 0 && prev.colorOn === m.ballId)
        ? { ...prev, freeBall: m.ballId, freeBallPending: false }
        : prev))
    } else if (m.type === 'color-on') {
      // 斯诺克红后彩球目标改选：guest 改选后同步 host（红球阶段 colorOn 非空即红后彩球杆）
      if (onlineRef.current?.role !== 'host' || gameStateRef.current.currentPlayer !== 1) return
      setGameState((prev) => (prev.rule === 'snooker' && prev.redsLeft > 0 && prev.colorOn !== null &&
        availableColorIds(prev).includes(m.ballId) ? { ...prev, colorOn: m.ballId } : prev))
    } else if (m.type === 'declare-push-out') {
      if (onlineRef.current?.role !== 'host' || gameStateRef.current.currentPlayer !== 1) return
      setGameState((prev) => prev.rule === 'nineball' ? declareNinePushOut(prev)
        : prev.rule === 'tenball' ? declareTenPushOut(prev) : prev)
    } else if (m.type === 'choice-accept' || m.type === 'choice-pass') {
      if (onlineRef.current?.role !== 'host' || gameStateRef.current.currentPlayer !== 1) return
      const passBack = m.type === 'choice-pass'
      setGameState((prev) => prev.rule === 'nineball' ? resolveNineChoice(prev, passBack)
        : prev.rule === 'tenball' ? resolveTenChoice(prev, passBack) : prev)
    } else if (m.type === 'break-accept' || m.type === 'break-replay') {
      if (onlineRef.current?.role !== 'host' || gameStateRef.current.currentPlayer !== 1 || gameStateRef.current.rule !== 'straight') return
      const replay = m.type === 'break-replay'
      if (replay && preShotSnapshotRef.current) {
        simRef.current!.balls = preShotSnapshotRef.current
        simRef.current!.shotActive = false
        simRef.current!.events = []
      }
      setGameState((prev) => prev.rule === 'straight' ? resolveBreakChoice(prev, replay) : prev)
    } else if (m.type === 'break-eight-spot' || m.type === 'break-eight-rerack') {
      if (onlineRef.current?.role !== 'host' || gameStateRef.current.currentPlayer !== 1 || gameStateRef.current.rule !== 'eightball') return
      setGameState((prev) => prev.rule === 'eightball' ? resolveBreakEightChoice(prev, m.type === 'break-eight-rerack') : prev)
    } else if (m.type === 'miss-rerack' || m.type === 'miss-accept') {
      // 斯诺克 miss 处置：guest 决策后 host 权威执行——重摆恢复击球前快照并换回犯规者，
      // 原位继续则仅清标记；执行后广播 state（ball 位置随全量广播同步）
      if (onlineRef.current?.role !== 'host' || gameStateRef.current.currentPlayer !== 1) return
      const rerack = m.type === 'miss-rerack'
      if (rerack && preShotSnapshotRef.current) {
        simRef.current!.balls = preShotSnapshotRef.current
        simRef.current!.shotActive = false
        simRef.current!.events = []
      }
      setGameState((prev) => prev.rule === 'snooker' && prev.missPending ? {
        ...prev,
        missPending: false,
        spotPending: rerack ? [] : prev.spotPending, // 重摆清空(快照已还原球位,防重复复位错位)
        currentPlayer: rerack ? prev.missFoulPlayer : prev.currentPlayer,
        message: rerack ? '重摆完成,犯规方重新击球' : '犯规已接受,继续击球'
      } : prev)
    } else if (m.type === 'place-cue') {
      if (onlineRef.current?.role !== 'host') return
      const current = gameStateRef.current
      if (current.currentPlayer !== 1 || (current.phase !== 'break' && current.phase !== 'free-ball')) return
      if ((current.rule === 'eightball' && current.breakChoicePending) ||
          (current.rule === 'straight' && current.breakChoicePending) ||
          ((current.rule === 'nineball' || current.rule === 'tenball') && current.choicePending) ||
          (current.rule === 'snooker' && current.missPending)) return
      const constraint = ruleModule(current.rule).placeCueConstraint(current)
      if (!placeCueBall(simRef.current!, m.pos, constraint)) return
      setGameState((prev) => ruleModule(prev.rule).confirmCuePlaced?.(prev) ?? prev)
    } else if (m.type === 'hello') {
      // 仅 host 处理 hello（服务器在 join 成功时只向 host 通知；guest 收到 host 的 hello 应忽略，
      // 否则会反向回发 state 造成对局状态被 guest 覆盖）
      if (onlineRef.current?.role !== 'host') return
      // 重连成功：复位 peerLeft 解除 host 输入锁（否则双方永久互等）
      setOnline((o) => o && { ...o, peerLeft: false })
      // 重发权威状态恢复对局
      onlineRef.current.net.sendPeer({
        type: 'state', balls: simRef.current!.balls, gameState: gameStateRef.current
      })
    } else if (m.type === 'restart') {
      // 以当前对局 rule 重建（不能用组件闭包 settings.rule 或 resetGame：net.on 回调在
      // startOnline 时注册一次，guest 的 rule 经服务器回传更新后闭包仍捕获旧值——
      // 两浏览器实测：host 重开，guest 按菜单默认八球重建，对局错规则。
      // gameStateRef 是 ref，恒为最新对局 rule）
      const rr = isRegisteredRule(gameStateRef.current.rule) ? gameStateRef.current.rule : 'eightball'
      simRef.current = createSimulation(RULES[rr].rackBalls(table), table)
      statsRef.current = emptyMatchStats()
      recordedRef.current = false
      currentShotCallRef.current = null
      preShotSnapshotRef.current = null
      setGameState(RULES[rr].createGame('online'))
      // setState 经 React 异步生效，gameStateRef 此刻仍是旧状态；
      // 显式构造同源初始 state，保证广播内容与本地重开一致
      gameStateRef.current = RULES[rr].createGame('online')
      // 只有 host 广播权威状态。guest 收到 host 的 restart 后若反向发送 state，
      // 虽然 host 会忽略，但会制造无意义竞态与额外流量。
      if (onlineRef.current?.role === 'host') {
        onlineRef.current.net.sendPeer({
          type: 'state', balls: simRef.current!.balls, gameState: gameStateRef.current
        })
      }
    } else if (m.type === 'leave') {
      // 对端退出：先停本端网络再退出，避免残留 socket/重连定时器
      onlineRef.current?.net.stop()
      setOnline(null)
      setScreen('menu')
    }
    // 闭包不再读取组件内 rule 变量（全部经 onlineRef/simRef/gameStateRef 取最新值），依赖仅 resetGame
  }, [resetGame])

  // 联机对局：host 权威 + guest 乐观
  const startOnline = useCallback((role: 'host' | 'guest', room = '', wsUrl?: string, selectedRule?: Rule) => {
    // Task 20 指令：NetConn 必须穿真实 rule，否则 create/join 按默认八球建房间（联机静默八球）
    const r = resolveRule(selectedRule ?? rule)
    const net = new NetConn({ url: wsUrl ?? WS_URL, role, room, rule: r })
    net.on({
      // 房间 rule 以服务器回传为准（创建方登记值）：guest 若在菜单选了与房间不同的玩法，
      // 立即以回传值重建对局与设置（restart/重开沿用），避免 host 广播前的错规则窗口
      onRule: (serverRule) => {
        if (role !== 'guest') return
        const rr = resolveRule(serverRule)
        setSettings((s) => ({ ...s, mode: 'online', rule: rr }))
        setGameState(RULES[rr].createGame('online'))
        simRef.current = createSimulation(RULES[rr].rackBalls(table), table)
      },
      onState: (s) => {
        // state 只能由 host 发给 guest；host 收到 guest 伪造的 state 必须忽略，保持权威模型。
        if (role !== 'guest') return
        // 自由球摆放锁定（评审修正 #21）：guest 在自己回合的自由球阶段拖动白球时，
        // 跳过 balls[0] 位置覆盖——host 旧广播会把拖动中的白球拉回进袋原点抖动；
        // 其余球照常同步。玩家 confirm 后 place-cue 由 host 权威置位，
        // 下一轮广播（阶段离开 free-ball）即携带权威位置，锁自动解除
        const guestPlacing = role === 'guest' && s.gameState.phase === 'free-ball' && s.gameState.currentPlayer === 1
        // host 权威状态覆盖本地
        const localCue = simRef.current!.balls.find((b) => b.id === 0)
        simRef.current!.balls = s.balls.map((b) => guestPlacing && b.id === 0 && localCue
          ? localCue
          : { ...b, pos: { ...b.pos }, vel: { ...b.vel } })
        // 复位本地 sim 运行状态：state 到达即对局已收敛。不清 shotActive 的话，guest 乐观模拟
        // 的半程 events 会在停稳后触发虚假 onShotResolved，对已含 host 结算的 gameState 二次 applyShot
        simRef.current!.shotActive = false
        simRef.current!.events = []
        setGameState(s.gameState)
        setOnline((o) => o && { ...o, peerLeft: false })
      },
      onPeer: (m) => handlePeerMsg(m),
      // 房间码就绪（room-created）：roomCode 是 NetConn 上的 getter，状态不变时
      // React 不重渲染，HUD 会一直显示空房间码——用新对象触发一次重渲染
      onRoomCreated: () => setOnline((o) => (o ? { ...o } : o)),
      onPeerLeft: () => setOnline((o) => o && { ...o, peerLeft: true }),
      onRoomClosed: () => {
        // 房间已销毁：停止网络连接（room-closed 后连接无意义；NetConn 内部也已 stop，
        // 此处为 App 层双保险，避免 setOnline(null) 后残留 socket/退避定时器）
        net.stop()
        setOnline(null)
        setScreen('menu')
      },
      onStatus: (status) => setOnline((o) => o && { ...o, status })
    })
    net.start()
    setOnline({ net, role, status: 'connecting', peerLeft: false })
    // settings.rule 同步为实际房间 rule（guest 后续由 onRule 覆盖为服务器回传值）：
    // resetGame/restart 广播按 settings.rule 重建，保证重开不丢玩法
    setSettings((s) => ({ ...s, mode: 'online', rule: r }))
    setGameState(RULES[r].createGame('online'))
    simRef.current = createSimulation(RULES[r].rackBalls(table), table)
    statsRef.current = emptyMatchStats()
    recordedRef.current = false
    currentShotCallRef.current = null
    preShotSnapshotRef.current = null
    setScreen('game')
  }, [handlePeerMsg, rule])

  const onShotResolved = useCallback((outcome: ShotOutcome) => {
    // 副作用放在 updater 外：React StrictMode 下 updater 可能被执行两次，改 sim 的副作用不能进 updater
    if (outcome.pocketedIds.includes(0)) {
      simRef.current!.balls[0].inPlay = false
    }
    // 本杆声明：取 ref 后立即清空（不依赖 gameStateRef.called——时序解耦见 currentShotCallRef 注释）
    const call = currentShotCallRef.current
    currentShotCallRef.current = null
    const prev = gameStateRef.current
    // 斯诺克被斯诺克判定（评审修订）：犯规后白球停稳，App 层用物理球位计算
    // "白球到所有合法目标的直线是否被挡"——规则层纯状态机无几何能力，经 outcome 传入
    const snookered = prev.rule === 'snooker'
      ? (() => {
          const s = prev as SnookerState
          const redsAfter = Math.max(0, s.redsLeft - outcome.pocketedIds.filter((id) => id >= 1 && id <= 15).length)
          // 自由球判定针对犯规后的下一位选手：红球尚在时 ball-on 必定回到红球；
          // 犯规打进最后一红则下一目标为黄球，不能沿用犯规者击球前的 colorOn。
          const incoming = {
            ...s,
            redsLeft: redsAfter,
            colorOn: redsAfter > 0 || (s.redsLeft > 0 && redsAfter === 0) ? null : s.colorOn,
            freeBall: null
          }
          return computeSnookered(simRef.current!.balls, incoming)
        })()
      : undefined
    const next = ruleModule(prev.rule).applyShot(prev, {
      ...outcome,
      snookered,
      called: prev.rule === 'eightball' || prev.rule === 'tenball' || prev.rule === 'straight' ? call ?? undefined : undefined
    })
    accumulateMatchStats(statsRef.current, prev, next, outcome)
    gameStateRef.current = next
    // 击球后清 UI 声明（续杆时玩家重新叫袋；game-over 保留声明字段无碍）。
    // 必须同步 gameStateRef.current：React 批处理会把两次 setGameState 合并成一次渲染，
    // 若 ref 仍是旧的 next（含 called），spotPending effect 的真守卫
    // "gameStateRef.current !== snapshot" 会永远拦截 → 十球/14.1 未按声明/犯规进袋球
    // 永不摆回（只在 HUD 显示进袋、桌面无球）。ref 与渲染 state 保持一致即可通过守卫
    if ((next.rule === 'eightball' || next.rule === 'tenball' || next.rule === 'straight') && next.phase !== 'game-over') {
      const cleared = { ...next, called: null }
      gameStateRef.current = cleared
      setGameState(cleared)
    } else {
      setGameState(next)
    }
  }, [])

  // 局末落库：构建对局记录 → 追加历史/更新累计/判定成就 → 持久化
  useEffect(() => {
    if (gameState.phase !== 'game-over' || recordedRef.current) return
    recordedRef.current = true
    // 联机对局对手同为人类：战绩按 pvp 口径计入（stats 层只识别 ai/pvp 两种模式）；
    // onlineRole 记录本机角色（guest 视角获胜解锁联机胜场成就）
    const record = buildMatchRecord(
      gameState,
      statsRef.current,
      // rule 显式以对局内 state.rule 为准（覆盖 settings.rule——guest 房间 rule 回传后
      // settings 可能滞后/被重开覆盖；state.rule 恒为已登记的真实玩法）
      { ...settings, mode: settings.mode === 'online' ? 'pvp' : settings.mode, rule: gameState.rule },
      undefined,
      settings.mode === 'online' ? onlineRef.current?.role : undefined
    )
    const { data } = applyRecord(loadStats(), record)
    saveStats(data)
  }, [gameState, settings])

  // 自由球摆放确认：本地流转阶段；guest 追加发送 place-cue 让 host 同步摆放
  const onCuePlaced = useCallback((pos: Vec2) => {
    setGameState((prev) => ruleModule(prev.rule).confirmCuePlaced?.(prev) ?? prev)
    if (onlineRef.current?.role === 'guest') onlineRef.current.net.sendPeer({ type: 'place-cue', pos })
  }, [])

  // 袋口声明回调（十球/14.1 先选球再选袋）：写入 gameState.called 驱动
  // 输入守卫与 HUD 显示；本杆结算携带走 currentShotCallRef（onFire 捕获），此处的 state 仅 UI 用
  const onCallShot = useCallback((call: { ballId: number; pocket: number } | null) => {
    setGameState((prev) => (prev.rule === 'eightball' || prev.rule === 'tenball' || prev.rule === 'straight') ? { ...prev, called: call } : prev)
  }, [])

  // 选袋回调（一袋球 pick-pocket 阶段 GameCanvas 袋口点击触发）：规则层 pickPocket 处理
  // 流转（非 foot 袋/同袋冲突/重复选择均已在规则层拒绝）。
  // 联机：guest 本地乐观应用后 sendPeer 同步 host（host 权威侧 handlePeerMsg 同样应用）
  const onPickPocket = useCallback((pocketIndex: number) => {
    setGameState((prev) => (prev.rule === 'onepocket' ? pickPocket(prev as never, pocketIndex) as GameState : prev))
    if (onlineRef.current?.role === 'guest') onlineRef.current.net.sendPeer({ type: 'pick-pocket', pocketIndex })
  }, [])

  // 自由球指定（斯诺克，评审修订）：犯规被斯诺克后 freeBallPending=true 待指定，
  // 玩家点击 HUD 色块 → 写入 freeBall 并清 pending。仅写本端 state；
  // 联机 guest 追加 sendPeer 通知 host（host 权威结算用对 designation）
  const onSetFreeBall = useCallback((id: number) => {
    setGameState((prev) => (prev.rule === 'snooker' && (prev.freeBallPending || prev.freeBall !== null) &&
      availableColorIds(prev).includes(id) && !(prev.redsLeft === 0 && prev.colorOn === id)
      ? { ...prev, freeBall: id, freeBallPending: false } : prev))
    if (onlineRef.current?.role === 'guest') onlineRef.current.net.sendPeer({ type: 'free-ball', ballId: id })
  }, [])

  // 红后彩球目标改选（斯诺克，评审修订）：进红后规则层默认选最高分在台彩球，
  // 玩家点击 HUD 色块改选（红球阶段 colorOn 非空即红后彩球杆）
  const onSetColorOn = useCallback((id: number) => {
    setGameState((prev) => (prev.rule === 'snooker' && prev.redsLeft > 0 && prev.colorOn !== null &&
      availableColorIds(prev).includes(id) ? { ...prev, colorOn: id } : prev))
    if (onlineRef.current?.role === 'guest') onlineRef.current.net.sendPeer({ type: 'color-on', ballId: id })
  }, [])

  const onDeclarePushOut = useCallback(() => {
    setGameState((prev) => prev.rule === 'nineball' ? declareNinePushOut(prev)
      : prev.rule === 'tenball' ? declareTenPushOut(prev) : prev)
    if (onlineRef.current?.role === 'guest') onlineRef.current.net.sendPeer({ type: 'declare-push-out' })
  }, [])

  const orderedChoice = useCallback((passBack: boolean) => {
    setGameState((prev) => prev.rule === 'nineball' ? resolveNineChoice(prev, passBack)
      : prev.rule === 'tenball' ? resolveTenChoice(prev, passBack) : prev)
    if (onlineRef.current?.role === 'guest') onlineRef.current.net.sendPeer({ type: passBack ? 'choice-pass' : 'choice-accept' })
  }, [])

  const straightBreakChoice = useCallback((replay: boolean) => {
    if (replay && preShotSnapshotRef.current) {
      simRef.current!.balls = preShotSnapshotRef.current
      simRef.current!.shotActive = false
      simRef.current!.events = []
    }
    setGameState((prev) => prev.rule === 'straight' ? resolveBreakChoice(prev, replay) : prev)
    if (onlineRef.current?.role === 'guest') onlineRef.current.net.sendPeer({ type: replay ? 'break-replay' : 'break-accept' })
  }, [])

  const eightBreakChoice = useCallback((rerack: boolean) => {
    setGameState((prev) => prev.rule === 'eightball' ? resolveBreakEightChoice(prev, rerack) : prev)
    if (onlineRef.current?.role === 'guest') onlineRef.current.net.sendPeer({ type: rerack ? 'break-eight-rerack' : 'break-eight-spot' })
  }, [])

  // miss 处置（斯诺克，评审修订）：对方犯规判 miss 后由受害者选择——
  // 重摆：恢复击球前球位快照并换回犯规者重新击球，同时清空 spotPending——
  // 快照已把犯规杆进袋的彩球放回击球前原位，残留 spotPending 会让复位 effect
  // 再次把它从原位挪到点位附近（重复复位错位）；原位继续：仅清标记，spotPending 保留正常复位。
  // 本地乐观执行 + guest 追加 sendPeer 通知 host 权威（host 同样执行后广播 state 覆盖）
  const missChoice = useCallback((rerack: boolean) => {
    if (rerack && preShotSnapshotRef.current) {
      simRef.current!.balls = preShotSnapshotRef.current
      simRef.current!.shotActive = false
      simRef.current!.events = []
    }
    setGameState((prev) => prev.rule === 'snooker' && prev.missPending ? {
      ...prev,
      missPending: false,
      spotPending: rerack ? [] : prev.spotPending,
      currentPlayer: rerack ? prev.missFoulPlayer : prev.currentPlayer,
      message: rerack ? '重摆完成,犯规方重新击球' : '犯规已接受,继续击球'
    } : prev)
    if (onlineRef.current?.role === 'guest') onlineRef.current.net.sendPeer({ type: rerack ? 'miss-rerack' : 'miss-accept' })
  }, [])

  // guest 本机击球 → 通知 host 重放（host 权威；guest 本地乐观模拟）。
  // call 为击球瞬间的 UI 声明（GameCanvas 传入）：写入 currentShotCallRef 与 React 时序解耦，
  // 并随 shot 消息发送给 host（host 权威结算侧消费，Task 21 接线）
  const onFire = useCallback((dir: Vec2, power: number, tip?: { x: number; y: number }, call?: { ballId: number; pocket: number } | null) => {
    // 每一杆都覆盖声明；不能仅在 call 非空时写入，否则中途重开/取消声明后会沿用上一杆。
    currentShotCallRef.current = call ?? null
    snapshotBalls()
    if (onlineRef.current?.role === 'guest') onlineRef.current.net.sendPeer({ type: 'shot', dir, power, tip, call })
  }, [])

  // 重摆：按 rule 分发的两条重建路径（评审修正 #24 真守卫：快照引用比较）。
  // 八球/九球/十球：整局重建（开球 8 号进袋等）；14.1：rerackStraight 单球重摆——
  // 14 颗摆回三角（顶点空出），破坏球留原位；双进清台特例破坏球复位 footSpot；
  // 白球占三角区 → 摆回开球线后（R11 顺序 + 失败重试空顶点，逻辑抽为纯函数并带回归测试）。
  // 重摆与自由球同帧发生（第 14 颗洗袋犯规）时两者都要兑现：
  // 本 effect 只重建球阵并清 needsRerack，phase 保持 free-ball 由摆放流程接管（D 区约束经
  // RULES.placeCueConstraint 分发，见下方 cueConstraint prop）
  // 斯诺克"重摆"= 加赛黑球单颗复位（replayBlack）：布局保留，不做整局重建——
  // 黑球物理复位由 spotPending effect 的 replayBlack 分支执行（host 权威）；
  // 此处仅清 needsRerack（guest 端同样需要，否则 inputEnabled 被 needsRerack 锁死）
  useEffect(() => {
    if (!gameState.needsRerack) return
    // 真守卫（评审修正 #24）：旧周期的 rerack 触发瞬间若玩家已重开对局，gameStateRef 已
    // 指向新对局的 state 对象——对象引用不等（重开/换玩法/联机开局均换新对象）即放弃重建，
    // 否则旧 effect 会把新对局的 sim 重建回开球位、并写回旧对局字段
    const snapshot = gameState
    if (gameStateRef.current !== snapshot) return
    if (gameState.rule === 'snooker') {
      setGameState((s) => ({ ...s, needsRerack: false }))
      return
    }
    const sim = simRef.current! // 挂载首帧即初始化，重摆触发时恒非空
    if (gameState.rule === 'straight') {
      if (gameState.fullRerack) simRef.current = createSimulation(RULES.straight.rackBalls(table), table)
      else rerackStraight(sim, table, gameState.breakBallId)
    } else {
      // 八球/十球开球重摆：整局重建（对局内 rule 恒为已登记，isRegisteredRule 兼作类型守卫）
      const r = gameState.rule
      simRef.current = createSimulation(RULES[isRegisteredRule(r) ? r : 'eightball'].rackBalls(table), table)
    }
    setGameState((s) => ({ ...s, needsRerack: false,
      ...(s.rule === 'straight' ? { fullRerack: false } : {}), message: '重摆完成,请重新击球' }))
  }, [gameState.needsRerack])

  // spotFromPocket 复位（一袋球犯规拿球，效果同 needsRerack effect）：
  // 规则层在犯规结算时只标记（犯规者自己袋内有球 → spotFromPocket=true），App 负责物理复位——
  // 从犯规者 pocketedBy 弹一颗球 placeBall 到 footSpot（被占则最近空位），
  // 并把该球 id 从 pocketed 与 pocketedBy 移除（球回台面，不再计入已进袋）。
  // 犯规结算后 currentPlayer 已是对方 → 犯规者 = 1 - currentPlayer
  // 单向权威（与 spotPending effect 对称）：guest 不执行复位，等 host 全量 balls 广播覆盖
  useEffect(() => {
    if (onlineRef.current?.role === 'guest') return
    if (gameState.rule !== 'onepocket' || !gameState.spotFromPocket) return
    // 真守卫（评审修正 #24）：旧周期复位不作用于重开后的新对局（同 needsRerack effect）
    const snapshot = gameState
    if (gameStateRef.current !== snapshot) return
    const sim = simRef.current!
    const foulPlayer = (1 - gameState.currentPlayer) as 0 | 1
    const list = gameState.pocketedBy[foulPlayer]
    const id = list[list.length - 1]
    if (id === undefined) {
      // 防御分支：标记为 true 但犯规者袋内无球（规则层不应产生此状态）→ 仅清标记防死循环
      setGameState((s) => (s.rule === 'onepocket' ? { ...s, spotFromPocket: false } : s))
      return
    }
    placeAtFootSpot(sim, id)
    setGameState((s) => (s.rule === 'onepocket' ? {
      ...s,
      spotFromPocket: false,
      pocketed: s.pocketed.filter((pid) => pid !== id),
      pocketedBy: [
        s.pocketedBy[0].filter((pid) => pid !== id),
        s.pocketedBy[1].filter((pid) => pid !== id)
      ] as [number[], number[]]
    } : s))
    // 依赖数组内无法用规则判别窄化（body 内已守卫），故在三元中取 onepocket 专属字段
  }, [gameState.rule === 'onepocket' ? gameState.spotFromPocket : undefined])

  // spotPending 复位：斯诺克彩球、一袋球中立袋/犯规杆进球、九球 9 号、十球 10 号，
  // 以及 14.1 未按声明或犯规杆进球。九/十球的普通目标球按规则保持落袋。
  // 与斯诺克加赛黑球（replayBlack）物理复位：
  // 规则层在结算时只标记（本杆进袋球写入 spotPending、平局黑球置 replayBlack），
  // App 负责物理复位——斯诺克按彩球分值降序 + spotTargetPos 优先权（评审修正 #13/#12），
  // 一袋球/十球/14.1 footSpot（被占则最近空位，placeAtFootSpot 螺旋搜索）。复位后清空列表。
  // 单向权威（评审修正 #20）：guest 不执行复位，等 host 全量 balls 广播覆盖。
  // 真守卫（评审修正 #24）：旧周期复位不作用于重开后的新对局（同 needsRerack effect）。
  // 依赖 [gameState]：每次状态变更都核对，守卫先返回，成本可忽略
  useEffect(() => {
    if (onlineRef.current?.role === 'guest') return
    if (gameState.rule !== 'snooker' && gameState.rule !== 'onepocket' &&
        gameState.rule !== 'tenball' && gameState.rule !== 'straight' &&
        gameState.rule !== 'nineball' && gameState.rule !== 'eightball') return
    if (gameState.rule === 'straight' && gameState.breakChoicePending) return
    if (gameState.rule === 'eightball' && gameState.breakChoicePending) return
    const snapshot = gameState
    if (gameStateRef.current !== snapshot) return
    const sim = simRef.current!
    // 加赛（replayBlack）：黑球摆回点位、清标记；needsRerack 由 rerack effect 的
    // 斯诺克分支一并清空（布局保留，不整局重建）；phase='free-ball' 保持——
    // 白球 D 区摆放经 RULES.placeCueConstraint 分发（'snooker-d'）；scores 保留（R12，不得清零）
    if (gameState.rule === 'snooker' && gameState.replayBlack) {
      placeBall(sim, BLACK, SPOT_POS[BLACK])
      setGameState((prev) => (prev.rule === 'snooker' ? { ...prev, replayBlack: false, needsRerack: false } : prev))
      return
    }
    if (gameState.spotPending.length === 0) return
    if (gameState.rule === 'snooker') {
      // 关键（评审修正 #12）：occupied 编码"在台几何"——含白球（id 0）与全部在台球；
      // 白球停在点位时，复位自动找下一顺位，否则 placeBall 重叠拒绝 → 彩球永久消失。
      // 待复位彩球此刻 inPlay=false（已进袋），不入 occupied——自身点位视为空（Task 17 报告 #2）
      const occupied: Record<number, boolean> = {}
      const rebuildOccupancy = () => {
        for (const key of Object.keys(SPOT_POS)) {
          const colorId = Number(key)
          const spot = SPOT_POS[colorId]
          occupied[colorId] = sim.balls.some((b) => b.inPlay && vDist(b.pos, spot) < b.radius + table.ballRadius)
        }
      }
      rebuildOccupancy()
      // 抢点竞态（评审修正 #13）：斯诺克按彩球分值降序复位（黑→粉→…→黄），
      // 否则低分彩球可能先占掉高分彩球点位把黑球挤走
      const pending = [...gameState.spotPending].sort((a, b) => (VALUE[b] ?? 0) - (VALUE[a] ?? 0))
      for (const id of pending) {
        const target = spotTargetPos(id, occupied)
        // 修复：spotTargetPos 只感知彩球点位+白球，无法感知红球位置——红球散开后
        // 可能停在目标点位，placeBall 重叠拒绝导致彩球（如黑球）无法摆回而永久消失。
        // placeNear 以目标位为中心螺旋兜底找最近空位，保证彩球一定回台
        if (placeNear(sim, id, target)) rebuildOccupancy()
      }
    } else {
      // 非斯诺克玩法统一放到置球点附近；列表只包含各玩法真正需要复位的球。
      for (const id of gameState.spotPending) placeAtFootSpot(sim, id)
    }
    setGameState((prev) => (prev.rule === 'snooker' || prev.rule === 'onepocket' ||
      prev.rule === 'tenball' || prev.rule === 'straight' || prev.rule === 'nineball' || prev.rule === 'eightball'
      ? { ...prev, spotPending: [] } : prev))
  }, [gameState])

  // Host 只广播完成所有物理副作用后的稳定快照。结算产生 spotPending/重摆标记时先等待
  // 上方 effects 完成球位复原并清标记，再发送最终 balls + gameState，避免 guest 永久失步。
  useEffect(() => {
    const o = onlineRef.current
    if (o?.role !== 'host' || o.status !== 'connected' || simRef.current!.shotActive) return
    const straightChoice = gameState.rule === 'straight' && gameState.breakChoicePending
    const physicalPending = gameState.needsRerack ||
      (gameState.rule === 'onepocket' && gameState.spotFromPocket) ||
      ((gameState.rule === 'snooker' || gameState.rule === 'onepocket' || gameState.rule === 'nineball' || gameState.rule === 'eightball' ||
        gameState.rule === 'tenball' || gameState.rule === 'straight') && gameState.spotPending.length > 0 && !straightChoice) ||
      (gameState.rule === 'snooker' && gameState.replayBlack)
    if (physicalPending) return
    o.net.sendPeer({ type: 'state', balls: simRef.current!.balls, gameState })
  }, [gameState, online?.status])

  // AI 回合：击球与自由球摆放
  // 花色未定（groups[1] === null）时 AI 按 'solid' 搜索线路——打进全色球即定花色，逻辑自洽
  useEffect(() => {
    if (screen !== 'game' || settings.mode !== 'ai') return
    if (gameState.phase === 'game-over') return
    // 一袋球只由开球方选袋；对手自动取得另一底袋。选袋阶段禁止 AI 误出杆。
    if (gameState.phase === 'pick-pocket') {
      return
    }
    const isAITurn = gameState.currentPlayer === 1
    if (!isAITurn) return
    // 斯诺克 miss 处置（评审修订）：AI 作为受害者一律要求重摆（犯规方从击球前球位重打）
    if (gameState.rule === 'snooker' && gameState.missPending && gameState.currentPlayer === 1) {
      missChoice(true)
      return
    }
    // 斯诺克自由球指定（评审修订）：AI 被斯诺克授自由球后自动指定最高分在台彩球，
    // 指定后 state 更新触发 effect 重跑，下一轮走正常击球（自由球杆）
    if (gameState.rule === 'snooker' && gameState.freeBallPending && gameState.currentPlayer === 1) {
      const snState = gameState as SnookerState
      const id = availableColorIds(snState).find((candidate) =>
        !(snState.redsLeft === 0 && snState.colorOn === candidate))
      if (id !== undefined) onSetFreeBall(id)
      return
    }
    if ((gameState.rule === 'nineball' || gameState.rule === 'tenball') && gameState.choicePending) {
      // AI 默认接受当前台面自己击球；选择动作会触发状态更新并重新进入决策 effect。
      orderedChoice(false)
      return
    }
    if (gameState.rule === 'straight' && gameState.breakChoicePending) {
      // AI 作为非开球方时要求犯规者重新开球。
      straightBreakChoice(true)
      return
    }
    if (gameState.rule === 'eightball' && gameState.breakChoicePending) {
      // AI 默认选择复位 8 号并接受当前台面。
      eightBreakChoice(false)
      return
    }
    const sim = simRef.current!
    if (sim.shotActive) return
    const cue = sim.balls[0]
    const timer = window.setTimeout(() => {
      // 防御性 re-check：思考窗口内若玩家已抢先击球（shotActive 为真）或对局已结束，
      // 放弃本次出杆，避免与玩家击球双击导致 events 被清空、进袋记录丢失
      if (sim.shotActive) return
      if (gameState.phase === 'game-over') return
      if (gameState.phase === 'free-ball') {
        // AI 自由球摆放：约束经规则模块分发（八球/九球/十球/一袋球 → 任意/开球线后，
        // 14.1 犯规 → 开球线后，斯诺克 → D 区半圆）。旧实现恒用 'free'——
        // 斯诺克 AI 可绕过 D 区约束摆在任意位置（Task 18 遗留缺口，本任务修复）
        const constraint = ruleModule(gameState.rule).placeCueConstraint(gameState)
        let placed = placeCueBall(sim, { ...table.headSpot }, constraint)
        if (!placed && constraint === 'snooker-d') {
          // D 区：headSpot 为圆心、半径 SN_D_RADIUS 的半圆（x <= headString 一侧），
          // 偏移网格候选（Brown 球点位恰在 headSpot 时 headSpot 被占，需偏移）
          for (const dx of [0, -20, -40]) {
            for (const dy of [-40, -20, 0, 20, 40]) {
              if (dx === 0 && dy === 0) continue
              if (Math.hypot(dx, dy) > SN_D_RADIUS - 1) continue
              if (placeCueBall(sim, { x: table.headSpot.x + dx, y: table.headSpot.y + dy }, constraint)) { placed = true; break }
            }
            if (placed) break
          }
        } else if (!placed) {
          for (const dy of [40, -40, 80, -80, 120]) {
            if (placeCueBall(sim, { x: table.headSpot.x, y: table.headSpot.y + dy }, constraint)) { placed = true; break }
          }
        }
        // placeCueBall 成功时内部已置 inPlay=true；全部失败（实际不可达）保持白球离桌，
        // 仅防御告警，仍调 onCuePlaced 避免 AI 回合卡死（重叠由物理分离处理）
        if (!placed) console.warn('AI 自由球摆放全部失败，保持白球离桌')
        onCuePlaced(cue.pos)
      } else {
        // 开球走专门策略（炸散球堆 + 全力），常规击球走规则驱动 AI 决策
        // （目标 = RULES[rule].legalTargets：各玩法自己的合法目标，不再用八球花色语义）
        const shot = gameState.phase === 'break'
          ? chooseBreakShot(table)
          : chooseAIShot(cue.pos, sim.balls, table, gameState, settings.difficulty)
        // 十球/14.1 叫袋：AI 的 call 在 shoot 前写 ref——onShotResolved 从 ref 读取，
        // 不写则 AI 恒命中 called===null 防御分支，无法合法续杆/获胜（Task 10 important 指令）
        currentShotCallRef.current = shot.call ?? null
        snapshotBalls()
        shoot(sim, shot.dir, shot.power)
        // HUD 同步显示 AI 的叫袋声明（结算后 onShotResolved 会清空）
        setGameState((prev) => (prev.rule === 'eightball' || prev.rule === 'tenball' || prev.rule === 'straight') ? { ...prev, called: shot.call ?? null } : prev)
      }
    }, AI_THINK_MS[settings.difficulty])
    return () => clearTimeout(timer)
  }, [screen, settings.mode, settings.difficulty, gameState, onPickPocket])

  // AI 模式下仅玩家 0（人类）在自己回合可输入：否则 AI 900ms 思考窗口内玩家可抢先击球，
  // 与 AI 定时器形成双击，shoot() 清空 events 导致进袋记录丢失（软锁）；PvP 两人同屏不限
  // online 模式：仅己方回合可输入，且要求连接正常、对方未断线（断线/重连窗口内本地不可输入）
  const isHost = online?.role === 'host'
  const myTurn = online === null || (isHost ? gameState.currentPlayer === 0 : gameState.currentPlayer === 1)
  const onlineOk = online === null || (online.status === 'connected' && !online.peerLeft)
  const inputEnabled =
    gameState.phase !== 'game-over' &&
    !gameState.needsRerack &&
    !((gameState.rule === 'nineball' || gameState.rule === 'tenball') && gameState.choicePending) &&
    !(gameState.rule === 'straight' && gameState.breakChoicePending) &&
    !(gameState.rule === 'eightball' && gameState.breakChoicePending) &&
    !(gameState.rule === 'snooker' && gameState.missPending) && // miss 待受害者决策,双方禁击球
    onlineOk &&
    (settings.mode === 'pvp' ? myTurn : settings.mode === 'ai' ? gameState.currentPlayer === 0 : myTurn)
  // 十球/14.1 未声明时的"禁击球"守卫在 GameCanvas.fire 里拦截（选球/选袋交互必须放行：
  // 14.1 先点球选目标、十球点袋声明，未声明前击球才被拒绝，HUD 提示"请先声明"）

  // 重开：guest 发 restart 由 host 权威重开并广播；host 本地重开 + 广播；单机直接重开
  const onRestartClick = () => {
    if (onlineRef.current?.role === 'guest') onlineRef.current.net.sendPeer({ type: 'restart' })
    else if (onlineRef.current?.role === 'host') {
      resetGame()
      onlineRef.current.net.sendPeer({ type: 'restart' })
      // host 发起重开同样广播权威初始 state（与 handlePeerMsg 的 restart 分支一致；
      // guest 端重建后以广播为准，双保险防旧广播/失步残留）
      gameStateRef.current = ruleModule(gameStateRef.current.rule).createGame('online')
      onlineRef.current.net.sendPeer({
        type: 'state', balls: simRef.current!.balls, gameState: gameStateRef.current
      })
    } else resetGame()
  }

  const onLeave = () => {
    // 先 sendPeer 再 stop：stop 会置 stopped 并关闭 socket，sendPeer 的连接守卫会把 leave 丢弃
    // （旧顺序下 leave 永远发不出去，对端只能干等 30s 保留窗口）。断线窗口内 leave 仍会丢，
    // 但本端退出后服务器经 socket close 清理房间并通知对端，行为一致
    onlineRef.current?.net.sendPeer({ type: 'leave' })
    onlineRef.current?.net.stop()
    setOnline(null)
    setScreen('menu')
  }

  const panel = statsOpen && <StatsPanel onClose={() => setStatsOpen(false)} />
  const onlineMenu = onlineMenuOpen && (
    <OnlineMenu
      onClose={() => setOnlineMenuOpen(false)}
      initialRule={settings.rule}
      onHost={(sel) => { setOnlineMenuOpen(false); startOnline('host', undefined, undefined, sel) }}
      onJoin={(room, wsUrl, sel) => { setOnlineMenuOpen(false); startOnline('guest', room, wsUrl, sel) }}
    />
  )
  if (screen === 'menu') {
    return (
      <div className="app">
        <Menu onStart={startGame} onStats={() => setStatsOpen(true)} onOnline={() => setOnlineMenuOpen(true)} />
        {panel}
        {onlineMenu}
      </div>
    )
  }
  return (
    <div className="app">
      <HUD
        gameState={gameState}
        settings={settings}
        onRestart={onRestartClick}
        onMenu={onLeave}
        onStats={() => setStatsOpen(true)}
        onSetFreeBall={onSetFreeBall}
        onSetColorOn={onSetColorOn}
        onMissAccept={() => missChoice(false)}
        onMissRerack={() => missChoice(true)}
        onDeclarePushOut={onDeclarePushOut}
        onChoiceAccept={() => orderedChoice(false)}
        onChoicePass={() => orderedChoice(true)}
        onBreakAccept={() => straightBreakChoice(false)}
        onBreakReplay={() => straightBreakChoice(true)}
        onEightSpot={() => eightBreakChoice(false)}
        onEightRerack={() => eightBreakChoice(true)}
        onlineStatus={online ? { status: online.status, roomCode: online.net.roomCode, peerLeft: online.peerLeft } : undefined}
        isHost={isHost}
      />
      <GameCanvas
        sim={simRef.current!}
        rule={gameState.rule}
        gameState={gameState}
        controlMode={settings.control}
        enabled={inputEnabled}
        // 自由球（含白球在桌的非落袋犯规）与开球阶段都可摆放；否则非落袋犯规后玩家无法摆自由球
        cueInHand={!simRef.current!.balls[0].inPlay || gameState.phase === 'break' || gameState.phase === 'free-ball'}
        // 摆放约束经 RULES.placeCueConstraint 分发：八球/九球/十球行为与旧硬编码一致
        // （break → 开球线后，free-ball/play → 任意位置）；14.1 的 free-ball 犯规为开球线后；
        // 斯诺克 break/free-ball 为 D 区（'snooker-d'，Task 16 引擎约束 + Task 18 接线）——
        // 硬编码三元无法表达，必须走规则模块分发
        cueConstraint={ruleModule(gameState.rule).placeCueConstraint(gameState)}
        onShotResolved={onShotResolved}
        onCuePlaced={onCuePlaced}
        onCallShot={onCallShot}
        onPickPocket={onPickPocket}
        onFire={onFire}
        sound={soundRef.current}
      />
      <TableBalls gameState={gameState} />
      {panel}
    </div>
  )
}
