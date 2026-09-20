/**
 * Microphone capture for the host: 24 kHz mono PCM16 in 80 ms frames, the format the engine expects.
 * The AudioWorklet does the downsampling itself (a box filter over each output sample), so it works whatever rate
 * the browser opens the microphone at (44.1 or 48 kHz).
 */
export const FRAME_SAMPLES = 1920 // 80 ms at 24 kHz

export const WORKLET_SOURCE = `
class Pcm24k extends AudioWorkletProcessor {
  constructor() {
    super()
    this.ratio = sampleRate / 24000
    this.pos = 0; this.acc = 0; this.n = 0
    this.out = new Int16Array(${FRAME_SAMPLES}); this.k = 0
  }
  process(inputs) {
    const ch = inputs[0] && inputs[0][0]
    if (!ch) return true
    for (let i = 0; i < ch.length; i++) {
      this.acc += ch[i]; this.n++; this.pos += 1
      if (this.pos >= this.ratio) {
        this.pos -= this.ratio
        const v = Math.max(-1, Math.min(1, this.acc / this.n))
        this.acc = 0; this.n = 0
        this.out[this.k++] = v < 0 ? v * 32768 : v * 32767
        if (this.k === ${FRAME_SAMPLES}) { this.port.postMessage(this.out.buffer.slice(0)); this.k = 0 }
      }
    }
    return true
  }
}
registerProcessor('pcm-24k', Pcm24k)
`

export interface Mic { stop(): void }

export async function startMic(onFrame: (pcm: ArrayBuffer) => void): Promise<Mic> {
  if (!navigator.mediaDevices?.getUserMedia) throw new DOMException('Microphone capture unavailable', 'NotSupportedError')
  const stream = await navigator.mediaDevices.getUserMedia({
    // Raw room sound helps speaker separation: no echo cancellation or noise suppression. Gain control keeps a far talker audible.
    audio: { channelCount: 1, echoCancellation: false, noiseSuppression: false, autoGainControl: true },
  })
  const Ctx = (window as any).AudioContext ?? (window as any).webkitAudioContext
  const ctx: AudioContext = new Ctx()
  const url = URL.createObjectURL(new Blob([WORKLET_SOURCE], { type: 'text/javascript' }))
  try {
    await ctx.resume()
    await ctx.audioWorklet.addModule(url)
  } catch (e) {
    stream.getTracks().forEach((t) => t.stop())
    void ctx.close()
    throw e
  } finally {
    URL.revokeObjectURL(url)
  }
  const source = ctx.createMediaStreamSource(stream)
  const node = new AudioWorkletNode(ctx, 'pcm-24k')
  node.port.onmessage = (e) => onFrame(e.data as ArrayBuffer)
  const mute = ctx.createGain() // keeps the graph running without playing the room back through the speakers
  mute.gain.value = 0
  source.connect(node).connect(mute).connect(ctx.destination)
  return {
    stop() {
      node.port.onmessage = null
      source.disconnect()
      stream.getTracks().forEach((t) => t.stop())
      void ctx.close()
    },
  }
}
