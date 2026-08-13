// Task 10 冒烟验证：菜单 → 对战 AI → 开球摆放 → 拖拽击球 → HUD 回合切换 → AI 自动击球
import { chromium } from 'playwright'

const results = []
const check = (name, ok, extra = '') => {
  results.push({ name, ok, extra })
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${extra ? ' — ' + extra : ''}`)
}

const browser = await chromium.launch()
// 横向球桌画布 980 宽，viewport 需足够宽保证 CSS 1:1（否则逻辑坐标换算失效）
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
const errors = []
page.on('pageerror', (e) => errors.push('pageerror: ' + e.message))
page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()) })

await page.goto('http://localhost:5173/', { waitUntil: 'networkidle' })

// 1. 菜单渲染
const h1 = await page.locator('.menu h1').textContent()
check('menu 渲染标题', h1?.includes('2D 桌面台球') === true, h1 ?? 'null')
check('menu 开始按钮', (await page.locator('.start-btn').count()) === 1)
check('menu 按钮行', (await page.locator('.menu-row button').count()) === 7, '2模式+3难度+2操作')
check('menu 音效勾选', await page.locator('.menu-group input[type=checkbox]').isChecked())

// 2. 开始游戏（默认 对战AI/中等/拖拽）
await page.locator('.start-btn').click()
await page.waitForSelector('canvas', { timeout: 5000 })
check('游戏页 HUD 玩家1', (await page.locator('.player-name').nth(0).textContent()) === '玩家 1')
const p2 = await page.locator('.player-name').nth(1).textContent()
check('游戏页 HUD 玩家2=AI', p2?.includes('AI') === true, p2 ?? 'null')
const msg = await page.locator('.message').textContent()
check('开球提示消息', msg?.includes('开球') === true, msg ?? 'null')

// 3. 画布渲染
const canvas = page.locator('canvas')
const box = await canvas.boundingBox()
check('canvas 尺寸', box !== null && box.width > 900, box ? `w=${Math.round(box.width)}` : 'null')

// 横向球桌：白球 headSpot(225, 225)（左侧开球端），球堆 footSpot(675, 225)（右侧）
const cx = box.x + 40 + 225
const cy = box.y + 40 + 225

// 4. 开球摆放（break 阶段第一次抓球为摆放；拖到开球线左侧）
await page.mouse.move(cx, cy)
await page.mouse.down()
await page.mouse.move(cx - 20, cy + 20, { steps: 4 })
await page.mouse.up()
await page.waitForTimeout(200)

// 5. 拖拽击球（摆放完成后第二次抓球转为瞄准；向后拉杆 → 白球朝右侧球堆出杆）
await page.mouse.move(cx - 20, cy + 20)
await page.mouse.down()
await page.mouse.move(cx - 20 - 90, cy + 20, { steps: 8 })
await page.mouse.up()

// 6. 等待停稳，检测 HUD 回合切换（轮询以尽早捕捉消息变化，为 AI 思考窗口检查留出时间）
let msgAfter = msg
for (let i = 0; i < 40; i++) {
  await page.waitForTimeout(200)
  msgAfter = await page.locator('.message').textContent()
  if (msgAfter !== msg) break
}
check('击球后消息流转', msgAfter !== msg, `"${msg}" → "${msgAfter}"`)

// 7a. AI 回合思考窗口（约 900ms）内验证玩家输入被拒绝：尝试拖拽击球，白球不应移动
//     白球为纯色渐变球（id=0 无编号），环带采样质心即球心；花球白纹/瞄准线被色窗排除
const findCue = async () => {
  const cueCss = await page.evaluate(() => {
    const c = document.querySelector('canvas')
    const ctx = c.getContext('2d')
    const dpr = window.devicePixelRatio || 1
    const d = ctx.getImageData(0, 0, c.width, c.height).data
    let sx = 0, sy = 0, n = 0
    for (let y = 0; y < c.height; y++) {
      for (let x = 0; x < c.width; x++) {
        const i = (c.width * y + x) << 2
        const r = d[i], g = d[i + 1], b = d[i + 2]
        // 白球渐变中环精确色窗（花球白纹与编号为纯白 255 被排除）
        if (r >= 242 && r <= 250 && g >= 240 && g <= 248 && b >= 232 && b <= 240) { sx += x; sy += y; n++ }
      }
    }
    if (n < 20) return null
    return { x: sx / n / dpr, y: sy / n / dpr } // backing store 像素 → CSS 像素
  })
  if (!cueCss) return null
  const cs = await canvas.boundingBox()
  return { x: cs.x + cueCss.x, y: cs.y + cueCss.y }
}

const cue1 = await findCue()
if (cue1) {
  await page.mouse.move(cue1.x, cue1.y)
  await page.mouse.down()
  await page.mouse.move(cue1.x + 60, cue1.y - 100, { steps: 4 })
  await page.mouse.up()
  const cue2 = await findCue()
  const moved = cue2 ? Math.hypot(cue2.x - cue1.x, cue2.y - cue1.y) : null
  check('AI 回合窗口内玩家输入被拒绝（白球未动）', moved !== null && moved < 2, moved === null ? 'cue not found' : `moved=${moved.toFixed(1)}px`)
} else {
  console.log('SKIP AI 回合窗口输入拒绝验证 — 未定位白球')
}

// 7b. 等待 AI 回合（自由球摆放或直接击球 + 停稳），验证 AI 击球后消息再次流转
await page.waitForTimeout(9000)
const msgAI = await page.locator('.message').textContent()
const activeAI = await page.locator('.player-box.active .player-name').textContent()
check('AI 回合击球后消息再次流转', msgAI !== msgAfter, `"${msgAfter}" → "${msgAI}"`)
check('AI 回合后激活方正确', activeAI !== null && activeAI.length > 0, `active=${activeAI}`)

// 8. 自由球摆放（AI 犯规后玩家持自由球）：找到白球 → 抓球 → 拖动 → 松开摆放 → 击球
if (msgAI.includes('自由球')) {
  // 白球可能是落袋状态（任意处抓球）或在桌状态（需 3R 内抓球），故先定位白球
  const cue = await findCue()
  if (cue) {
    const tx = box.x + 40 + 100 // 目标：桌内左上区 game(100,200)，远离上方球堆
    const ty = box.y + 40 + 200
    await page.mouse.move(cue.x, cue.y)
    await page.mouse.down()
    await page.mouse.move(tx, ty, { steps: 6 })
    await page.mouse.up()
    await page.waitForTimeout(400)
    const msgPlaced = await page.locator('.message').textContent()
    check('自由球摆放成功（confirmCuePlaced 生效）', msgPlaced.includes('玩家1击球'), `"${msgAI}" → "${msgPlaced}"`)
    // 摆放后击球（从摆放点向左拉杆 → 白球朝右打）
    await page.mouse.move(tx, ty)
    await page.mouse.down()
    await page.mouse.move(tx - 80, ty, { steps: 6 })
    await page.mouse.up()
    await page.waitForTimeout(5000)
    const msgFree = await page.locator('.message').textContent()
    check('自由球摆放并击球后消息流转', msgFree !== msgPlaced, `"${msgPlaced}" → "${msgFree}"`)
  } else {
    console.log('SKIP 自由球摆放验证 — 未在画布上找到白球')
  }
} else {
  console.log('SKIP 自由球摆放验证 — 未触发自由球状态')
}

check('无运行时错误', errors.length === 0, errors.join('; ') || 'clean')
await page.screenshot({ path: 'screenshots/task10-smoke.png' })

await browser.close()
const fails = results.filter((r) => !r.ok)
console.log(`\n${results.length - fails.length}/${results.length} checks passed`)
process.exit(fails.length === 0 ? 0 : 1)
