/** A soft two-note chime so a listener can check their headphones. Also unlocks audio playback (needs a tap). */
export function playTestTone(): boolean {
  const Ctx = (globalThis as any).AudioContext ?? (globalThis as any).webkitAudioContext
  if (!Ctx) return false
  const ctx = new Ctx()
  const now = ctx.currentTime
  ;[523.25, 783.99].forEach((freq, i) => {
    const osc = ctx.createOscillator()
    const gain = ctx.createGain()
    osc.frequency.value = freq
    gain.gain.setValueAtTime(0.0001, now + i * 0.22)
    gain.gain.exponentialRampToValueAtTime(0.18, now + i * 0.22 + 0.04)
    gain.gain.exponentialRampToValueAtTime(0.0001, now + i * 0.22 + 0.5)
    osc.connect(gain).connect(ctx.destination)
    osc.start(now + i * 0.22)
    osc.stop(now + i * 0.22 + 0.55)
  })
  setTimeout(() => ctx.close?.(), 1200)
  return true
}
