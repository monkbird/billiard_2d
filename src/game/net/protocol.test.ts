import { describe, expect, it } from 'vitest'
import { generateRoomCode } from './protocol'

describe('generateRoomCode', () => {
  it('生成 4 位且排除易混淆字符 0/O/1/I', () => {
    for (let i = 0; i < 50; i++) {
      const code = generateRoomCode()
      expect(code).toMatch(/^[2-9A-HJ-NP-Z]{4}$/)
    }
  })
})
