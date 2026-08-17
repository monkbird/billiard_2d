// 斯诺克规则模块测试(计划 Task 17 全量用例 + R1 加固 + R8 ballStyle 延后用例)。
// R1:ShotOutcome.railAfterContact 必填——所有构造的杆均显式携带;
// 合法杆统一 railAfterContact: true(R1 pin 用例单独验证 railContact=true + railAfterContact=false 判犯规)。
// R5:计划测试 import 中的 PINK 未使用,删除。
// 全局蓝图出处:docs/superpowers/plans/2026-08-14-multi-game-modes.md「Task 17」
import { describe, expect, it } from 'vitest'
import {
  applyShot, ballStyle, createGame, legalTargets, spotTargetPos,
  BLACK, BROWN, GREEN, VALUE, YELLOW
} from './snooker'
import type { SnookerState } from './snooker'

const play = { ...createGame('ai'), phase: 'play' as const }

const REDS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15]

describe('斯诺克基础状态', () => {
  it('开球:红球阶段,legalTargets = 红球', () => {
    const g = createGame('ai')
    expect(g.phase).toBe('break')
    expect(g.redsLeft).toBe(15)
    expect(legalTargets(g)).toEqual(REDS)
  })
  it('彩球常量与分值(计划给定值)', () => {
    expect(YELLOW).toBe(16)
    expect(BLACK).toBe(21)
    expect(VALUE[YELLOW]).toBe(2)
    expect(VALUE[BLACK]).toBe(7)
  })
})

describe('红彩交替', () => {
  it('红球阶段打进红球:同人续击彩球(不换人,连杆)', () => {
    const n = applyShot(play, { firstContactId: 1, railContact: true, railAfterContact: true, pocketedIds: [1] })
    expect(n.redsLeft).toBe(14)
    expect(n.colorOn).toBe(BLACK) // 彩球阶段目标=黑球(2D 简化,见实现说明)
    expect(n.currentPlayer).toBe(0) // 续杆
  })
  it('红球后打彩球未进 → 换人,colorOn 重置为 null(新选手从红球打起)', () => {
    const g = { ...play, redsLeft: 14, colorOn: BLACK } as SnookerState
    const n = applyShot(g, { firstContactId: BLACK, railContact: true, railAfterContact: true, pocketedIds: [] })
    expect(n.currentPlayer).toBe(1)
    expect(n.colorOn).toBeNull() // 关键:换人时红球未清必须重置,否则新选手被强制先碰黑球罚 7
    expect(legalTargets(n)).toEqual(REDS)
  })
  it('彩球阶段彩球进 → 同人继续推进颜色顺序', () => {
    const g = { ...play, redsLeft: 0, colorOn: YELLOW, currentColorIdx: 0 } as SnookerState
    const n = applyShot(g, { firstContactId: YELLOW, railContact: true, railAfterContact: true, pocketedIds: [YELLOW] })
    expect(n.currentPlayer).toBe(0)
    expect(n.colorOn).toBe(GREEN)
  })
  it('红球阶段一杆进多颗红球:合法,每颗 1 分', () => {
    const n = applyShot(play, { firstContactId: 1, railContact: true, railAfterContact: true, pocketedIds: [1, 3] })
    expect(n.scores[0]).toBe(2)
    expect(n.redsLeft).toBe(13)
  })
  it('彩球进袋后复位(spotPending 标记)', () => {
    const g = { ...play, redsLeft: 14, colorOn: BLACK } as SnookerState
    const n = applyShot(g, { firstContactId: BLACK, railContact: true, railAfterContact: true, pocketedIds: [BLACK] })
    expect(n.spotPending).toContain(BLACK)
    expect(n.redsLeft).toBe(14) // 红球未清,彩球复位后回红球阶段
  })
  it('合法红球进袋记入 pocketed,legalTargets 随台面收缩(在台跟踪回归)', () => {
    const n = applyShot(play, { firstContactId: 1, railContact: true, railAfterContact: true, pocketedIds: [1] })
    expect(n.pocketed).toEqual([1])
    const targets = legalTargets(n)
    expect(targets).toHaveLength(14)
    expect(targets).not.toContain(1) // 已进袋红球不再是合法目标
  })
  it('彩球阶段进袋的彩球永久离台,记入 pocketed(不再复位)', () => {
    const g = { ...play, redsLeft: 0, colorOn: YELLOW, currentColorIdx: 0 } as SnookerState
    const n = applyShot(g, { firstContactId: YELLOW, railContact: true, railAfterContact: true, pocketedIds: [YELLOW] })
    expect(n.pocketed).toContain(YELLOW)
    expect(n.spotPending).not.toContain(YELLOW) // 彩球阶段不复位
  })
  it('红球清完后按分值顺序推进(入口进黄→绿)', () => {
    const g = { ...play, redsLeft: 0 } as SnookerState
    // colorOn=null 入口进黄球 → 推进到绿(R12 延伸:彩球阶段任何进球 idx+1,
    // 否则黄球已进袋却仍指黄球 → 每杆自动犯规死锁,序列无法推进到绿)
    expect(applyShot(g, { firstContactId: YELLOW, railContact: true, railAfterContact: true, pocketedIds: [YELLOW] }).colorOn).toBe(GREEN)
  })
  it('死锁回归:colorOn=null 入口进黄球推进到绿,序列不卡死', () => {
    // 真实路径:剩 1 红换人(colorOn=null)后,新选手犯规 in-off 打进最后一颗红
    // → redsLeft=0, colorOn=null, currentColorIdx=0;下一杆目标为黄球
    const g = { ...play, redsLeft: 0, colorOn: null, pocketed: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15] } as SnookerState
    const n = applyShot(g, { firstContactId: YELLOW, railContact: true, railAfterContact: true, pocketedIds: [YELLOW] })
    expect(n.colorOn).toBe(GREEN) // 修复前:仍指 YELLOW(已在袋)→ 此后每杆自动犯规
    expect(n.phase).toBe('play')
    const n2 = applyShot(n, { firstContactId: GREEN, railContact: true, railAfterContact: true, pocketedIds: [GREEN] })
    expect(n2.colorOn).toBe(BROWN) // 序列持续推进,可打到黑球终局
    expect(n2.phase).toBe('play')
  })
  it('死锁回归(真实犯规路径):in-off 打进最后一红 → 自由球当红球 → 黑球复位 → 顺序推进', () => {
    // 剩 1 红换人后,新选手犯规:白球与最后一颗红同进(in-off)
    const g = { ...play, redsLeft: 1, colorOn: null, pocketed: [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15] } as SnookerState
    const foul = applyShot(g, { firstContactId: 1, railContact: true, railAfterContact: true, pocketedIds: [0, 1] })
    expect(foul.redsLeft).toBe(0)
    expect(foul.colorOn).toBeNull() // 死锁态入口:redsLeft=0, colorOn=null, idx=0
    expect(foul.phase).toBe('free-ball') // in-off → 对方 D 区,自由球机会
    expect(foul.scores[1]).toBe(4)
    // 自由球当红球打:进袋 +1 分后复位,仍处于红球阶段语义(colorOn=BLACK 彩球杆待打)
    const fb = { ...foul, freeBall: YELLOW } as SnookerState
    const afterFb = applyShot(fb, { firstContactId: YELLOW, railContact: true, railAfterContact: true, pocketedIds: [YELLOW] })
    expect(afterFb.scores[1]).toBe(5)
    expect(afterFb.spotPending).toContain(YELLOW) // 自由球复位,不进 pocketed
    expect(afterFb.pocketed).toHaveLength(15) // 15 颗红仍在台面跟踪中
    expect(afterFb.colorOn).toBe(BLACK)
    // 最后一红后的黑球:复位后进入彩球顺序黄球
    const afterBlack = applyShot(afterFb, { firstContactId: BLACK, railContact: true, railAfterContact: true, pocketedIds: [BLACK] })
    expect(afterBlack.scores[1]).toBe(12)
    expect(afterBlack.spotPending).toContain(BLACK)
    expect(afterBlack.colorOn).toBe(YELLOW)
    expect(afterBlack.phase).toBe('play') // 游戏可继续,不死锁
    const n2 = applyShot(afterBlack, { firstContactId: YELLOW, railContact: true, railAfterContact: true, pocketedIds: [YELLOW] })
    expect(n2.colorOn).toBe(GREEN) // 序列持续推进
  })
  it('最后一颗红后的彩球杆:黑球复位,随后进入彩球顺序黄球(最后一红衔接回归)', () => {
    // 真实对局不变式:redsLeft = 15 - pocketed 中红球数——剩 1 红时 14 红已在 pocketed
    const g = { ...play, redsLeft: 1, pocketed: [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15] } as SnookerState
    const afterRed = applyShot(g, { firstContactId: 1, railContact: true, railAfterContact: true, pocketedIds: [1] })
    expect(afterRed.redsLeft).toBe(0)
    expect(afterRed.colorOn).toBe(BLACK)
    expect(afterRed.phase).toBe('play') // 未终局
    const n = applyShot(afterRed, { firstContactId: BLACK, railContact: true, railAfterContact: true, pocketedIds: [BLACK] })
    expect(n.scores[0]).toBe(8) // 1 分 + 黑球 7 分
    expect(n.spotPending).toContain(BLACK) // 最后一红后的黑球按红球阶段复位
    expect(n.colorOn).toBe(YELLOW) // 复位后进入彩球顺序黄球
    expect(n.phase).toBe('play') // 顺序继续,不提前终局
  })
})

describe('Split Pot 合法性', () => {
  it('红球阶段红球+彩球同杆进袋:严重犯规,彩球复位,不给分', () => {
    const n = applyShot(play, { firstContactId: 1, railContact: true, railAfterContact: true, pocketedIds: [1, BLACK] })
    expect(n.scores[1]).toBe(7) // 罚 7(最高相关球=黑)
    expect(n.scores[0]).toBe(0)
    expect(n.spotPending).toContain(BLACK)
  })
  it('彩球阶段多颗彩球同进:犯规,非目标彩球复位', () => {
    const g = { ...play, redsLeft: 0, colorOn: YELLOW, currentColorIdx: 0 } as SnookerState
    const n = applyShot(g, { firstContactId: YELLOW, railContact: true, railAfterContact: true, pocketedIds: [YELLOW, GREEN] })
    expect(n.scores[1]).toBeGreaterThanOrEqual(4)
    expect(n.spotPending).toContain(GREEN)
  })
})

describe('犯规与罚分', () => {
  it('犯规:罚 4 分起(未碰球),加给对方', () => {
    const n = applyShot(play, { firstContactId: null, railContact: false, railAfterContact: false, pocketedIds: [] })
    expect(n.scores[1]).toBe(4)
    expect(n.phase).toBe('play')
    expect(n.currentPlayer).toBe(1) // 白球原位,对方从原位击球(非 free-ball)
  })
  it('普通犯规白球留在原位(不是 free-ball 阶段)', () => {
    const n = applyShot(play, { firstContactId: null, railContact: false, railAfterContact: false, pocketedIds: [] })
    expect(n.phase).toBe('play') // 非 free-ball
  })
  it('in-off(白球进袋):free-ball 阶段,对方 D 区摆', () => {
    const n = applyShot(play, { firstContactId: 1, railContact: true, railAfterContact: true, pocketedIds: [0] })
    expect(n.phase).toBe('free-ball')
    expect(n.currentPlayer).toBe(1)
  })
  it('碰黑球犯规罚 7 分', () => {
    const n = applyShot(play, { firstContactId: BLACK, railContact: false, railAfterContact: false, pocketedIds: [] })
    expect(n.scores[1]).toBe(7)
  })
  it('红球阶段未先碰红球犯规(先碰彩球)', () => {
    const n = applyShot(play, { firstContactId: YELLOW, railContact: true, railAfterContact: true, pocketedIds: [] })
    expect(n.scores[1]).toBeGreaterThanOrEqual(4)
  })
  it('红球阶段犯规换人:colorOn 同样重置为 null', () => {
    const g = { ...play, redsLeft: 14, colorOn: BLACK } as SnookerState
    const n = applyShot(g, { firstContactId: YELLOW, railContact: true, railAfterContact: true, pocketedIds: [] })
    expect(n.currentPlayer).toBe(1)
    expect(n.colorOn).toBeNull()
  })
  it('无进球且触球后未碰库(R1 判据):railContact=true 同样犯规', () => {
    const n = applyShot(play, { firstContactId: 1, railContact: true, railAfterContact: false, pocketedIds: [] })
    expect(n.scores[1]).toBe(4)
    expect(n.currentPlayer).toBe(1)
  })
})

describe('free ball', () => {
  it('犯规结算自动指定最高分彩球(黑)当自由球(Task 18:计划规定,玩家可经 HUD 改选)', () => {
    const n = applyShot(play, { firstContactId: null, railContact: false, railAfterContact: false, pocketedIds: [] })
    expect(n.freeBall).toBe(BLACK)
    expect(n.phase).toBe('play') // 普通犯规同样给自由球资格(红球阶段)
  })
  it('自由球资格在合法杆结算后清空(一杆机会)', () => {
    const g = { ...play, freeBall: YELLOW, redsLeft: 2 } as SnookerState
    const n = applyShot(g, { firstContactId: 1, railContact: true, railAfterContact: true, pocketedIds: [1] })
    expect(n.freeBall).toBeNull()
  })
  it('free ball:指定彩球当红球打,进袋记 1 分后复位', () => {
    const g = { ...play, freeBall: YELLOW, redsLeft: 2 } as SnookerState
    const n = applyShot(g, { firstContactId: YELLOW, railContact: true, railAfterContact: true, pocketedIds: [YELLOW] })
    expect(n.scores[0]).toBe(1)
    expect(n.spotPending).toContain(YELLOW)
    expect(n.redsLeft).toBe(2)
  })
  it('free ball 时 legalTargets = 指定彩球 + 所有在台红球(借球/借力线路合法)', () => {
    const g = { ...play, freeBall: YELLOW, redsLeft: 3 } as SnookerState
    expect(legalTargets(g)).toEqual([16, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15])
  })
  it('free ball 首碰真红球同样合法(不强制碰指定彩球)', () => {
    const g = { ...play, freeBall: YELLOW, redsLeft: 3 } as SnookerState
    const n = applyShot(g, { firstContactId: 5, railContact: true, railAfterContact: true, pocketedIds: [5] })
    expect(n.scores[0]).toBe(1)
    expect(n.redsLeft).toBe(2)
    expect(n.phase).toBe('play') // 非犯规
  })
  it('彩球阶段 free ball:指定彩球当 colorOn 打,进袋记 colorOn 分值并复位,目标不变续杆', () => {
    // 红球已清(colorOn=黄、顺序未起步),自由球指定黄球——当黄球(目标)打:
    // 记 2 分(非红球语义的 1 分)、复位不进 pocketed、目标仍黄、球序不推进、当前玩家续杆
    const g = { ...play, redsLeft: 0, colorOn: YELLOW, currentColorIdx: 0, freeBall: YELLOW, pocketed: REDS } as SnookerState
    expect(legalTargets(g)).toEqual([YELLOW]) // 彩球阶段合法目标 = 指定自由球
    const n = applyShot(g, { firstContactId: YELLOW, railContact: true, railAfterContact: true, pocketedIds: [YELLOW] })
    expect(n.scores[0]).toBe(2) // colorOn(黄)分值,不是 1 分
    expect(n.spotPending).toContain(YELLOW) // 自由球复位
    expect(n.pocketed).not.toContain(YELLOW) // 复位球不永久离台
    expect(n.colorOn).toBe(YELLOW) // 目标保持 colorOn
    expect(n.currentColorIdx).toBe(0) // 自由球杆不消耗彩球顺序
    expect(n.currentPlayer).toBe(0) // 续杆
    expect(n.phase).toBe('play')
    expect(n.freeBall).toBeNull() // 一杆机会,结算后清空
  })
  it('彩球阶段 free ball 指定异球(黑当自由球):记 colorOn 分值、复位、不触发终局', () => {
    // colorOn=黄但自由球指定黑:首碰/进袋黑球合法,记黄的 2 分(黑值 7 不计),
    // 黑球复位不进 pocketed、不触发 game-over,目标仍黄,当前玩家续杆
    const g = { ...play, redsLeft: 0, colorOn: YELLOW, currentColorIdx: 0, freeBall: BLACK, pocketed: REDS } as SnookerState
    const n = applyShot(g, { firstContactId: BLACK, railContact: true, railAfterContact: true, pocketedIds: [BLACK] })
    expect(n.scores[0]).toBe(2) // 记 colorOn(黄)分值,黑球只当自由球
    expect(n.spotPending).toContain(BLACK)
    expect(n.pocketed).not.toContain(BLACK)
    expect(n.colorOn).toBe(YELLOW)
    expect(n.phase).toBe('play') // 非正式黑球杆,不触发终局判定
    expect(n.currentPlayer).toBe(0)
  })
})

describe('彩球复位优先级(spotTargetPos)', () => {
  it('自身点位空 → 返回自身点位', () => {
    const p = spotTargetPos(BLACK, {})
    expect(p).toEqual({ x: 818, y: 225 })
  })
  it('自身点位被白球(id 0)占用 → 找最高分空点位', () => {
    const p = spotTargetPos(BLACK, { 0: true })
    expect(p).toEqual({ x: 675, y: 225 }) // 粉球点位(最高分空位)
  })
  it('自身点位被彩球占 → 最高分空点位', () => {
    const p = spotTargetPos(BLACK, { 21: true })
    expect(p).toEqual({ x: 675, y: 225 })
  })
  it('全占 → 沿置球点向顶库纵向找空位,不超库边(评审修正 #11)', () => {
    const p = spotTargetPos(BLACK, { 16: true, 17: true, 18: true, 19: true, 20: true, 21: true, 0: true })
    expect(p.x).toBeGreaterThan(818) // 顶库方向
    expect(p.x).toBeLessThan(900 - 13) // 台面内,不穿模
  })
})

describe('终局与平局黑球', () => {
  it('黑球后比分领先直接获胜', () => {
    const g = { ...play, redsLeft: 0, colorOn: BLACK, scores: [50, 45], phase: 'play' as const } as SnookerState
    const n = applyShot(g, { firstContactId: BLACK, railContact: true, railAfterContact: true, pocketedIds: [BLACK] })
    expect(n.scores[0]).toBe(57)
    expect(n.phase).toBe('game-over')
    expect(n.winner).toBe(0)
  })
  it('平局:黑球进袋后同分 → 重摆黑球加赛,白球回 D 区开球(评审修正)', () => {
    const g = { ...play, redsLeft: 0, colorOn: BLACK, scores: [50, 57], phase: 'play' as const } as SnookerState
    const n = applyShot(g, { firstContactId: BLACK, railContact: true, railAfterContact: true, pocketedIds: [BLACK] })
    expect(n.scores[0]).toBe(57) // 57:57 平
    expect(n.replayBlack).toBe(true)
    expect(n.needsRerack).toBe(true)
    expect(n.phase).toBe('free-ball') // 加赛局:白球拿回 D 区摆放开球,保留开球博弈
    expect(n.currentPlayer).toBe(0) // 进黑球者获 D 区开球(简化:不掷硬币,轮给打进黑球方)
  })
})

describe('ballStyle(R8,Task 5 延后到本任务)', () => {
  it('红球 1-15 强制纯红无徽章(防落美式色表)', () => {
    expect(ballStyle(1)).toEqual({ base: [200, 32, 32], badge: false })
    expect(ballStyle(15)).toEqual({ base: [200, 32, 32], badge: false })
    expect(ballStyle(7).stripe).toBeUndefined()
  })
  it('彩球 16-21 按 SN_COLORS 纯色无徽章', () => {
    expect(ballStyle(16)).toEqual({ base: [245, 205, 30], badge: false }) // 黄 #f5cd1e
    expect(ballStyle(17)).toEqual({ base: [30, 158, 58], badge: false })  // 绿 #1e9e3a
    expect(ballStyle(21)).toEqual({ base: [26, 26, 26], badge: false })   // 黑 #1a1a1a
    expect(ballStyle(16).stripe).toBeUndefined()
  })
  it('白球无徽章', () => {
    expect(ballStyle(0).badge).toBe(false)
    expect(ballStyle(0).base).toEqual([246, 244, 236])
  })
})
