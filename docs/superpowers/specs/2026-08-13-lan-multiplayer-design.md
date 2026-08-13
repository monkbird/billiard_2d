# 局域网联机设计（billiard_2d）

日期：2026-08-13
状态：已确认（架构/服务器/协议 + UI/重连/测试两节均获用户批准）

## 目标

双人对战模式支持局域网联机：两台机器在同一局域网内，通过内置 Node WebSocket 服务器中继，完成完整八球对局（击球、自由球摆放、计分、重开、断线重连）。

## 架构总览

```
┌─────────────┐  WebSocket(ws)   ┌──────────────┐  转发   ┌─────────────┐
│  主机浏览器   │◄───────────────►│  server.mjs   │◄──────►│  客机浏览器   │
│ host = 玩家1 │   双向中继消息     │  房间管理/心跳  │        │ guest = 玩家2│
└─────────────┘                  └──────────────┘        └─────────────┘
    跑权威物理+规则                   Node + ws 库             只跑乐观本地模拟
```

**同步模型：主机权威 + 每杆同步。**
- host 跑全部权威物理与规则（现有单机流程不变）
- 每杆停稳结算后 host 广播 `state`（全部球位置 + GameState + 回合信息）
- guest 收到后整体替换本地 sim 状态
- guest 本地也跑物理做预瞄线（纯几何）与击球后乐观动画（无延迟手感），一切以 host 广播为准

**同步边界位置**：`App.tsx` 的 `onShotResolved` 之后（host 侧），即规则已流转、球已停稳。

## 服务器（server.mjs）

- 位置：项目根目录，独立 Node 脚本（`npm run server`），依赖 `ws`
- 房间表：`Map<roomCode, { host: ws, guest: ws, guestToken: string, expiresAt: number | null }>`，房间码 4 位字母数字（去易混淆字符 0/O/1/I）
- 纯中继：host↔guest 消息双向转发，服务器不解析业务消息
- 心跳：15s 服务端 ping，30s 无响应判离线
- 断线保留：guest 断线后房间保留 30s（expiresAt），guest 带原 token 重连即恢复；host 断线 → 房间立即销毁，通知 guest（room-closed）
- 房间满员拒绝新连接；非法操作（guest 连不存在/过期房间）返回错误消息

## 消息协议（src/game/net/protocol.ts，纯函数可单测）

```
连接层（client→server）：
  { type: 'create-room' }
  { type: 'join-room', room, token? }
  { type: 'relay', room, payload }        // payload 为对局层消息

连接层（server→client）：
  { type: 'room-created', room }
  { type: 'room-joined', room, token }
  { type: 'room-full' } / { type: 'room-not-found' }
  { type: 'peer', payload }               // 对端转发来的对局层消息
  { type: 'peer-left' }                   // 对端断开（进入重连等待）
  { type: 'room-closed' }                 // 房间销毁
  { type: 'pong' }

对局层（peer payload，双方互发）：
  { type: 'hello', role: 'host' | 'guest' }
  { type: 'shot', dir: {x,y}, power }     // 击球输入
  { type: 'place-cue', pos: {x,y} }       // 自由球摆放确认
  { type: 'state', balls: Ball[], gameState: GameState }   // host → guest 权威状态
  { type: 'restart' }                     // 请求重开（host 重置并广播初始 state）
  { type: 'leave' }                       // 主动离开
```

编码规则：JSON 字符串；`protocol.ts` 提供 `encode/decode` 与类型守卫（非法/未知消息拒绝并告警）。
连接存活由服务器层 ws ping/pong 兜底，对局层不再冗余心跳。

**重连恢复**：guest 重连成功后发 `hello{role:'guest'}`；host 收到 hello 即重发当前 `state`（无论是否处于结算间歇），guest 以之覆盖本地状态继续对局。

## 客户端网络层（src/game/net/netConn.ts）

- `NetConn` 类：封装 WebSocket 连接
  - `connect(room, token?)` / `createRoom()`，内部事件队列（`onState`、`onPeerLeft`、`onRoomClosed`、`onError`）
  - 自动重连：连接断开后按 1s/2s/4s 退避重试（guest 带 token）；host 断开不重连（房间已销毁）
  - `send(payload)`：对局层消息发送（自动包 relay）
- 单测策略：注入假 socket（记录发送、手动触发 onmessage/onclose），验证重连退避与消息组装

## App 集成（src/App.tsx）

- `GameMode` 增加 `'online'`（`types.ts`/`eightball.ts` 类型扩展，规则逻辑不受影响——`applyShot` 不消费 mode）
- 新增 online 分支，复用现有 AI 回合的"远端输入"模式：
  - 本机回合判定：`(isHost && currentPlayer === 0) || (!isHost && currentPlayer === 1)`
  - 本机击球：现有 GameCanvas 输入直接 `shoot`（乐观）→ 发送 `shot` → host 收到后在自己 sim 上执行并结算 → 广播 `state`
  - guest 收 `state`：整体替换 `simRef.current` 球状态 + `setGameState`
  - 自由球：摆放确认时 guest 发送 `place-cue`，host 收到后 `placeCueBall` + `confirmCuePlaced` 后广播
  - 回合等待：对方回合时输入禁用（复用现有 `inputEnabled` 门控），消息栏显示「等待对方击球…」
  - 重开/退出：任一方发起 `restart`/`leave`；host 收到 restart 重置并广播初始 state
- 断线状态：`peer-left` → HUD 显示重连等待横幅；`room-closed` → 弹窗返回菜单

## UI

- 主菜单新增「局域网联机」→ `OnlineMenu` 弹层：
  - 创建房间：显示 4 位房间码 + 本机 IP（RTCPeerConnection 候选探测，失败则提示看 ipconfig），等待对方加入
  - 加入房间：输入房间码 → 连接
  - 加入成功 → host 直接开始对局，guest 显示「等待主机开始」后自动进入
- HUD：玩家 2 标签改「对方」；顶部连接状态点（绿=已连接 / 黄=对方重连等待中 / 红=已断开）；对方回合消息「等待对方击球…」；断线横幅（「对方已断线，等待重连（N 秒）」→ 超时「对方已离开」）

## 测试策略

| 层 | 测试方式 |
|----|---------|
| `protocol.ts` | 纯函数单测：消息编解码、非法消息拒绝 |
| `server.mjs` | vitest 集成测试：起真实 ws 服务 + 双客户端，覆盖创建/加入/满员/中继/心跳断线/guest 重连恢复/房间超时销毁 |
| `netConn.ts` | 单测重连退避与消息组装（假 socket 注入） |
| App 集成 | 不写组件测试（项目惯例），`npm run verify` 人工流程验证 |

## 改动文件

**新增**：
- `server.mjs`（Node ws 服务器，~150 行）
- `src/game/net/protocol.ts`
- `src/game/net/netConn.ts`
- `src/game/net/net.test.ts`、`src/game/net/server.test.ts`
- `src/components/OnlineMenu.tsx`
- `src/components/OnlineStatus.tsx`

**修改**：
- `package.json`（`ws` 依赖、`server` script）
- `src/game/types.ts`、`src/game/rules/eightball.ts`（GameMode 加 'online'）
- `src/App.tsx`（online 分支）
- `src/components/HUD.tsx`、`src/components/Menu.tsx`、`src/styles.css`

## 明确的非目标（首版不做）

- 观战模式、聊天、语音
- 跨局域网（NAT 穿透）/公网联机
- 房间密码
- 非 8 球玩法
