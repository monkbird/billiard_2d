const CODE_CHARS = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ'
export function generateRoomCode(): string {
  let s = ''
  for (let i = 0; i < 4; i++) s += CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)]
  return s
}
