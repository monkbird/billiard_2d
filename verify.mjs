// 占位验证脚本（Task 1）：Task 8 将用 Playwright 截图验证脚本替换本文件。
// 现阶段执行类型检查与单元测试，作为脚手架自检。
import { execSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('.', import.meta.url))

function run(label, cmd) {
  console.log(`== ${label} ==`)
  execSync(cmd, { stdio: 'inherit', cwd: root })
}

run('类型检查 (tsc -b)', 'node node_modules/typescript/bin/tsc -b')
run('单元测试 (vitest run)', 'node node_modules/vitest/vitest.mjs run')
console.log('verify OK（占位版；Task 8 将替换为 Playwright 截图验证）')
