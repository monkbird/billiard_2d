export interface Room { host: unknown; guest: unknown; guestToken: string | null; expiresAt: number | null }
export function startServer(opts?: { port?: number; roomKeepMs?: number }): Promise<{
  wss: { address(): { port: number } }
  rooms: Map<string, Room>
  close(): Promise<void>
}>
