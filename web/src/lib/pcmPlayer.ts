/** Plays the engine's translated speech: 24 kHz mono PCM16 chunks, scheduled back to back with a small cushion. */
export interface Player {
  push(pcm: ArrayBuffer): void
  setMuted(muted: boolean): void
  unlock(): void
  close(): void
}

const CUSHION_S = 0.15 // how far ahead audio is scheduled after a gap; absorbs network jitter
const MAX_LAG_S = 2 // if playback falls this far behind, skip ahead instead of speaking old sentences

export class PcmPlayer implements Player {
  private ctx: AudioContext
  private gain: GainNode
  private next = 0

  constructor() {
    const Ctx = (globalThis as any).AudioContext ?? (globalThis as any).webkitAudioContext
    this.ctx = new Ctx()
    this.gain = this.ctx.createGain()
    this.gain.connect(this.ctx.destination)
  }

  unlock() { void this.ctx.resume?.() }
  setMuted(muted: boolean) { this.gain.gain.value = muted ? 0 : 1 }
  close() { void this.ctx.close?.() }

  push(pcm: ArrayBuffer) {
    const n = pcm.byteLength >> 1
    if (n === 0) return
    const samples = new Int16Array(pcm, 0, n)
    const buf = this.ctx.createBuffer(1, n, 24000) // the browser resamples to the output device's rate
    const ch = buf.getChannelData(0)
    for (let i = 0; i < n; i++) ch[i] = samples[i] / 32768
    const src = this.ctx.createBufferSource()
    src.buffer = buf
    src.connect(this.gain)
    const now = this.ctx.currentTime
    if (this.next < now + 0.03) this.next = now + CUSHION_S
    if (this.next - now > MAX_LAG_S) this.next = now + CUSHION_S
    src.start(this.next)
    this.next += buf.duration
  }
}
