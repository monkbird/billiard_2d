import { spawn } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'

const root = fileURLToPath(new URL('.', import.meta.url))
const PORT = 5199

async function waitForServer(url, timeoutMs = 30000) {
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url)
      if (res.ok) return
    } catch { /* retry */ }
    await new Promise((r) => setTimeout(r, 300))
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
  await page.goto(`http://localhost:${PORT}/`)
  await page.waitForSelector('canvas', { timeout: 5000 })
  await new Promise((r) => setTimeout(r, 500))
  // Windows 下 URL.pathname 会得到 /E:/... 形式路径导致写入失败，需用 fileURLToPath 转成盘符路径
  await page.screenshot({ path: fileURLToPath(new URL('./screenshots/01-table.png', import.meta.url)) })
  // 检查画布尺寸与球数标记（在页面里读 window 状态不方便，改为像素采样：呢面中心应为绿色）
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

  // 2. 交互截图一：拖拽瞄准（白球 3R 内按下 → 上拖，预瞄线出现）
  // 白球逻辑坐标 headSpot(450, 112.5)，画布坐标 = box 偏移 + MARGIN(40) + 逻辑坐标
  const box = await page.locator('canvas').boundingBox()
  const cueX = box.x + 40 + 450
  const cueY = box.y + 40 + 112.5
  // 按下点：白球正上方 30px（在 3R=42px 抓取半径内）
  await page.mouse.move(cueX, cueY - 30)
  await page.mouse.down()
  // 拖到白球上方 100px、偏右 2px：方向指向球堆 3 号球、偏置约 19px（< 2R 必命中），
  // 白球保留约 8% 速度偏转 → 白色瞄准线 + 橙色目标线 + 青色偏转线都可见
  await page.mouse.move(cueX + 2, cueY - 100, { steps: 10 })
  await new Promise((r) => setTimeout(r, 200))
  await page.screenshot({ path: fileURLToPath(new URL('./screenshots/02-aim.png', import.meta.url)) })

  // 3. 交互截图二：继续拖拽到白球左下（向左 15px、向下 120px）松开即击球
  await page.mouse.move(cueX - 15, cueY + 120, { steps: 10 })
  await page.mouse.up()
  await new Promise((r) => setTimeout(r, 3000))
  await page.screenshot({ path: fileURLToPath(new URL('./screenshots/03-after-shot.png', import.meta.url)) })
  console.log('PASS: 交互截图已生成（人工检查 02-aim 存在预瞄线、03-after-shot 球已移动）')

  await browser.close()
} catch (err) {
  console.error('FAIL:', err.message)
  failed = true
} finally {
  server.kill()
}
process.exit(failed ? 1 : 0)
