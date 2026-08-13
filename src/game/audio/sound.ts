export class SoundFX {
  enabled = true
  private ctx: AudioContext | null = null

  private ensure(): AudioContext | null {
    if (!this.enabled) return null
    if (!this.ctx) {
      const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext
      this.ctx = new AC()
    }
    if (this.ctx.state === 'suspended') void this.ctx.resume()
    return this.ctx
  }

  click(): void {
    const ctx = this.ensure()
    if (!ctx) return
    const buf = ctx.createBuffer(1, Math.floor(ctx.sampleRate * 0.04), ctx.sampleRate)
    const data = buf.getChannelData(0)
    for (let i = 0; i < data.length; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / data.length)
    const src = ctx.createBufferSource()
    src.buffer = buf
    const filter = ctx.createBiquadFilter()
    filter.type = 'lowpass'
    filter.frequency.value = 2400
    const gain = ctx.createGain()
    gain.gain.value = 0.45
    src.connect(filter)
    filter.connect(gain)
    gain.connect(ctx.destination)
    src.start()
  }

  pocket(): void {
    const ctx = this.ensure()
    if (!ctx) return
    const osc = ctx.createOscillator()
    osc.type = 'sine'
    osc.frequency.setValueAtTime(180, ctx.currentTime)
    osc.frequency.exponentialRampToValueAtTime(70, ctx.currentTime + 0.18)
    const gain = ctx.createGain()
    // 注意：setValueAtTime/exponentialRampToValueAtTime 是 AudioParam（gain.gain）的方法，不是 GainNode 的方法
    gain.gain.setValueAtTime(0.6, ctx.currentTime)
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.22)
    osc.connect(gain)
    gain.connect(ctx.destination)
    osc.start()
    osc.stop(ctx.currentTime + 0.24)
  }
}
