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

  // 定位白球：像素质心（白球渐变中环落入色窗；花球白纹/编号/8 号白点为纯白 255 被排除，HUD 文字在画布外）
  const findCue = async () => {
    const cueCss = await page.evaluate(() => {
      const c = document.querySelector('canvas')
      const ctx = c.getContext('2d')
      const dpr = window.devicePixelRatio || 1
      const d = ctx.getImageData(0, 0, c.width, c.height).data
      const pts = []
      for (let y = 0; y < c.height; y++) {
        for (let x = 0; x < c.width; x++) {
          const i = (c.width * y + x) << 2
          const r = d[i], g = d[i + 1], b = d[i + 2]
          if (r >= 235 && r <= 252 && g >= 230 && g <= 252 && b >= 215 && b <= 250) pts.push([x, y])
        }
      }
      if (pts.length < 20) return null
      const sx = pts.reduce((s, p) => s + p[0], 0) / pts.length
      const sy = pts.reduce((s, p) => s + p[1], 0) / pts.length
      return { x: sx / dpr, y: sy / dpr } // backing store 像素 → CSS 像素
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

  // 3. 像素采样二：白球应渲染在 headSpot(450, 112.5)（画布坐标 box + 40 + 逻辑坐标）
  const box = await page.locator('canvas').boundingBox()
  const headX = box.x + 40 + 450
  const headY = box.y + 40 + 112.5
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
    // 摆放：抓到开球线后 (510, 192.5)（y>=112.5 合法、不压球堆）
    await page.mouse.move(headX, headY)
    await page.mouse.down()
    await page.mouse.move(headX + 60, headY + 80, { steps: 8 })
    await page.mouse.up()
    await sleep(300)
    // 拖拽击球：向白球右上拖 → 白球朝左下三角尖球 footSpot(450, 337.5) 打出
    await page.mouse.move(headX + 60, headY + 80)
    await page.mouse.down()
    await page.mouse.move(headX + 105, headY - 30, { steps: 12 })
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
    // 玩家继续击球：定位白球并向上拖拽 → 白球朝球堆方向打出（落空即犯规、回合交给 AI）
    console.log(`第 ${i} 轮：玩家继续击球（${msg}）`)
    const cue = await findCue()
    if (!cue) {
      console.log('WARN: 未定位白球，跳过补击')
      break
    }
    await page.mouse.move(cue.x, cue.y)
    await page.mouse.down()
    await page.mouse.move(cue.x, cue.y - 140, { steps: 10 })
    await page.mouse.up()
    await sleep(3500)
  }
  await sleep(2500) // AI 思考窗口（900ms）+ 出杆
  await page.screenshot({ path: shot('04-ai-turn.png') })
  console.log(`AI 回合后消息：${msg}`)
  console.log('PASS: 完整流程截图已生成')

  await browser.close()
} catch (err) {
  console.error('FAIL:', err.message)
  failed = true
} finally {
  server.kill()
}
process.exit(failed ? 1 : 0)
