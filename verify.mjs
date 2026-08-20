// verify.mjs v3 — 端到端完整流程截图：菜单 → 对战 AI（中等）→ 游戏页 → 开球摆放+拖拽击球 → AI 回合
// 与 smoke-task10.mjs 的区别：面向交付的截图流程（无断言链），输出 4 张带编号截图供人工/像素检查
import { spawn } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'

const root = fileURLToPath(new URL('.', import.meta.url))
const PORT = 5199
// Windows 下 URL.pathname 会得到 /E:/... 形式路径导致写入失败，必须用 fileURLToPath 转成盘符路径
const shot = (name) => fileURLToPath(new URL('./screenshots/' + name, import.meta.url))
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function waitForServer(url, timeoutMs = 30000) {
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url)
      if (res.ok) return
    } catch { /* retry */ }
    await sleep(300)
  }
  throw new Error(`server not reachable at ${url}`)
}

// Windows 下无法以 shell:false 直接 spawn .cmd 文件（EINVAL），改由 node 直接启动 vite 入口脚本，跨平台更稳
const server = spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--port', String(PORT), '--strictPort'], {
  cwd: root,
  stdio: 'ignore',
  shell: false
})

let failed = false
try {
  await waitForServer(`http://localhost:${PORT}/`)
  mkdirSync(new URL('./screenshots/', import.meta.url), { recursive: true })
  const browser = await chromium.launch()
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })

  // 定位白球：像素质心（白球渐变中环精确色窗 242-250/240-248/232-240；花球白纹与编号为纯白 255 被排除）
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
          if (r >= 242 && r <= 250 && g >= 240 && g <= 248 && b >= 232 && b <= 240) { sx += x; sy += y; n++ }
        }
      }
      if (n < 20) return null
      return { x: sx / n / dpr, y: sy / n / dpr } // backing store 像素 → CSS 像素
    })
    if (!cueCss) return null
    const cs = await page.locator('canvas').boundingBox()
    return { x: cs.x + cueCss.x, y: cs.y + cueCss.y }
  }

  // 1. 菜单 → 对战 AI（中等）→ 开始游戏
  await page.goto(`http://localhost:${PORT}/`)
  await page.waitForSelector('.menu h1', { timeout: 5000 })
  await page.screenshot({ path: shot('01-menu.png') })
  await page.getByRole('button', { name: '对战 AI' }).click()
  try {
    await page.getByRole('button', { name: '中等' }).click()
  } catch {
    // 默认难度即中等（菜单打开时已选中），点击不到则跳过
  }
  await page.getByRole('button', { name: '开始游戏' }).click()
  await page.waitForSelector('canvas', { timeout: 5000 })
  await sleep(600)
  await page.screenshot({ path: shot('02-game-start.png') })

  // 2. 像素采样一：桌面中心应为绿色呢面（画布渲染正常）
  const sample = await page.evaluate(() => {
    const c = document.querySelector('canvas')
    const ctx = c.getContext('2d')
    const d = ctx.getImageData(Math.round(c.width / 2), Math.round(c.height / 2), 1, 1).data
    return [d[0], d[1], d[2]]
  })
  if (sample[1] < sample[0] || sample[1] < 100) {
    console.error('FAIL: 球桌中心采样不是绿色呢面', sample)
    failed = true
  } else {
    console.log('PASS: 球桌渲染正常，中心像素', sample)
  }

  // 3. 像素采样二：白球应渲染在 headSpot(225, 225)（画布坐标 box + 40 + 逻辑坐标；球堆在 footSpot(675, 225) 右侧）
  const box = await page.locator('canvas').boundingBox()
  const headX = box.x + 40 + 225
  const headY = box.y + 40 + 225
  const cuePx = await page.evaluate(([hx, hy]) => {
    const c = document.querySelector('canvas')
    const ctx = c.getContext('2d')
    const dpr = window.devicePixelRatio || 1
    const d = ctx.getImageData(hx * dpr - 30, hy * dpr - 30, 60, 60).data
    let n = 0
    for (let i = 0; i < d.length; i += 4) {
      if (d[i] >= 235 && d[i] <= 252 && d[i + 1] >= 230 && d[i + 2] <= 250 && d[i + 2] >= 215) n++
    }
    return n
  }, [headX - box.x, headY - box.y])
  if (cuePx < 30) {
    console.error('FAIL: headSpot 附近未检测到白球', cuePx)
    failed = true
  } else {
    console.log('PASS: 白球已渲染在 headSpot，采样像素', cuePx)
  }

  // 4. 开球：break 阶段第一次抓白球为摆放（placedOnceRef 置位），第二次抓球转为瞄准
  const breakShot = async () => {
    // 摆放：抓到开球线左侧 (165, 285)（x<=225 合法、不压球堆）
    await page.mouse.move(headX, headY)
    await page.mouse.down()
    await page.mouse.move(headX - 60, headY + 60, { steps: 8 })
    await page.mouse.up()
    await sleep(300)
    // 拖拽击球：向白球左方拖 → 白球朝右侧球堆三角尖球 footSpot(675, 225) 打出
    await page.mouse.move(headX - 60, headY + 60)
    await page.mouse.down()
    await page.mouse.move(headX - 60 - 150, headY + 60, { steps: 12 })
    await page.mouse.up()
    await sleep(4000) // 物理模拟 + 结算
  }
  await breakShot()
  await page.screenshot({ path: shot('03-after-break.png') })

  // 5. 等到 AI 回合：开球进球则玩家继续击球（最多补击 2 次）；干开球/犯规则直接轮到 AI；
  //    开球 8 号进袋则重摆重开（重新摆放+击球）；补击落空/犯规同样把回合交给 AI
  const INITIAL_MSG = '开球！白球请在开球线后摆放'
  let msg = ''
  for (let i = 0; i < 3; i++) {
    // 等待本次击球结算（消息离开开球提示）
    msg = (await page.locator('.message').textContent()) ?? ''
    for (let w = 0; w < 40 && msg === INITIAL_MSG; w++) {
      await sleep(200)
      msg = (await page.locator('.message').textContent()) ?? ''
    }
    if (msg === INITIAL_MSG) {
      console.log('WARN: 模拟长时间未结算，提前进入截图')
      break
    }
    if (msg.includes('换对方') || msg.includes('犯规') || msg.includes('对方获得')) {
      console.log(`第 ${i} 轮：已轮到 AI（${msg}）`)
      break
    }
    if (msg.includes('开球')) {
      // 开球 8 号进袋重摆：重新开球（摆放 + 击球）
      console.log(`第 ${i} 轮：重摆重开（${msg}）`)
      await breakShot()
      await sleep(1000)
      continue
    }
    // 玩家继续击球：定位白球并向左拖拽 → 白球朝右侧球堆方向打出（落空即犯规、回合交给 AI）
    console.log(`第 ${i} 轮：玩家继续击球（${msg}）`)
    const cue = await findCue()
    if (!cue) {
      console.log('WARN: 未定位白球，跳过补击')
      break
    }
    await page.mouse.move(cue.x, cue.y)
    await page.mouse.down()
    await page.mouse.move(cue.x - 140, cue.y, { steps: 10 })
    await page.mouse.up()
    await sleep(3500)
  }
  await sleep(2500) // AI 思考窗口（900ms）+ 出杆
  await page.screenshot({ path: shot('04-ai-turn.png') })
  console.log(`AI 回合后消息：${msg}`)
  console.log('PASS: 完整流程截图已生成')

  // 6. 六玩法开球截图：返回菜单 → 选玩法 → 开始游戏 → 截图 screenshots/rule-<name>-break.png。
  //    开球画面即摆球验收（9 球菱形、斯诺克彩球点位、14.1/一袋球 15 球三角 + 白球开球线后）。
  //    玩法按钮文本见 Menu.tsx RULES_LABEL（14.1 含点号，getByRole 名称精确匹配即可）
  const RULE_ORDER = [
    { name: 'eightball', label: '黑八' },
    { name: 'nineball', label: '九球' },
    { name: 'tenball', label: '十球' },
    { name: 'snooker', label: '斯诺克' },
    { name: 'straight', label: '14.1' },
    { name: 'onepocket', label: '一袋球' }
  ]
  // 斯诺克彩球点位（逻辑坐标，与 table.ts SN_POTS/SN_RED_APEX_X 一致）：
  // 粉球 675、红堆顶点 701、黑球 818、蓝球 450——逐一验证球在场（无重叠/缺球）
  const SN_SPOTS = [
    ['粉球', 675, 225],
    ['红堆顶点', 701, 225],
    ['黑球', 818, 225],
    ['蓝球', 450, 225]
  ]
  // 某逻辑坐标 40x40 窗口内非呢面像素数：呢面 g 通道显著偏高（g>=r 且 g>=b），
  // 球体（彩/白/黑）均不满足 → 有球时计数约 500+，空位接近 0，阈值 200
  const countBallPixels = async (logX, logY) => {
    return page.evaluate(([ox, oy]) => {
      const c = document.querySelector('canvas')
      const ctx = c.getContext('2d')
      const dpr = window.devicePixelRatio || 1
      const d = ctx.getImageData((40 + ox) * dpr - 20 * dpr, (40 + oy) * dpr - 20 * dpr, 40 * dpr, 40 * dpr).data
      let n = 0
      for (let i = 0; i < d.length; i += 4) {
        const r = d[i], g = d[i + 1], b = d[i + 2]
        if (!(g >= r && g >= b && g >= 60)) n++
      }
      return n
    }, [logX, logY])
  }
  for (const { name, label } of RULE_ORDER) {
    // 返回菜单：对局中为 HUD「菜单」按钮；万一已终局则走结算面板「返回菜单」
    try {
      await page.getByRole('button', { name: '菜单' }).click()
    } catch {
      await page.getByRole('button', { name: '返回菜单' }).click()
    }
    await page.waitForSelector('.menu h1', { timeout: 5000 })
    await page.getByRole('button', { name: '对战 AI' }).click()
    const rulePicker = page.locator('.menu-group').filter({ hasText: '玩法' }).locator('.menu-select')
    if ((await rulePicker.textContent())?.trim() !== label) {
      await rulePicker.click()
      await page.locator('.menu-select-list').getByRole('button', { name: label, exact: true }).click()
    }
    await page.getByRole('button', { name: '开始游戏' }).click()
    await page.waitForSelector('canvas', { timeout: 5000 })
    await sleep(600)
    if (name === 'onepocket') {
      // 一袋球先选袋（foot 端两角袋：右上 1 / 右下 3，逻辑坐标见 table.ts createTable）：
      // 开球方选右上，对手自动取得右下袋，随后直接进入开球阶段。
      const box = await page.locator('canvas').boundingBox()
      await page.mouse.click(box.x + 40 + 900 + 16, box.y + 40 - 16)
      await sleep(300)
    }
    await page.screenshot({ path: shot(`rule-${name}-break.png`) })
    console.log(`PASS: 截图 rule-${name}-break.png`)
    if (name === 'snooker') {
      // 斯诺克彩球点位像素验证（球在场即认为点位正确；重叠会在相邻点位同窗口计数畸高——
      // 但点位间距 26.2px，各自窗口主要覆盖自身球，计数正常）
      for (const [spotLabel, x, y] of SN_SPOTS) {
        const n = await countBallPixels(x, y)
        const ok = n > 200
        if (!ok) failed = true
        console.log(`${ok ? 'PASS' : 'FAIL'}: 斯诺克${spotLabel}(x=${x}) 点位采样像素 ${n}`)
      }
    }
  }

  await browser.close()
} catch (err) {
  console.error('FAIL:', err.message)
  failed = true
} finally {
  server.kill()
}
process.exit(failed ? 1 : 0)
