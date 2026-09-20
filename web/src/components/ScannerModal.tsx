import jsQR from 'jsqr'
import { useEffect, useRef, useState } from 'react'
import { codeFromText } from '../lib/code'
import { Button } from './Button'
import { Dialog } from './Dialog'
import { Close } from './Icon'

/** Camera QR scanner. Falls back to a message when the camera is unavailable or blocked. */
export function ScannerModal({ onCode, onClose, demoCode }: { onCode: (code: string) => void; onClose: () => void; demoCode?: string }) {
  const video = useRef<HTMLVideoElement>(null)
  const [problem, setProblem] = useState<string | null>(null)

  useEffect(() => {
    let stream: MediaStream | null = null
    let raf = 0
    let stopped = false
    const canvas = document.createElement('canvas')
    async function start() {
      if (!navigator.mediaDevices?.getUserMedia) return setProblem("This browser can't open the camera.")
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } })
        if (stopped) return stream.getTracks().forEach((t) => t.stop())
        const v = video.current!
        v.srcObject = stream
        await v.play()
        const tick = () => {
          if (stopped) return
          if (v.videoWidth) {
            canvas.width = v.videoWidth
            canvas.height = v.videoHeight
            const ctx = canvas.getContext('2d', { willReadFrequently: true })!
            ctx.drawImage(v, 0, 0)
            const img = ctx.getImageData(0, 0, canvas.width, canvas.height)
            const hit = jsQR(img.data, img.width, img.height)
            const code = hit && codeFromText(hit.data)
            if (code) return onCode(code)
          }
          raf = setTimeout(tick, 150) as unknown as number
        }
        tick()
      } catch {
        setProblem('Camera access was blocked. Allow the camera, or type the code instead.')
      }
    }
    void start()
    return () => { stopped = true; clearTimeout(raf); stream?.getTracks().forEach((t) => t.stop()) }
  }, [onCode])

  return (
    <Dialog label="Scan the meeting code" onClose={onClose}>
      <div className="rise relative w-full max-w-sm rounded-[28px] bg-surface p-5">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-lg font-semibold">Scan the meeting code</h2>
          <button type="button" onClick={onClose} aria-label="Close" className="rounded-full p-2 text-quiet hover:bg-hover"><Close /></button>
        </div>
        <div className="relative aspect-square overflow-hidden rounded-2xl bg-track">
          {!problem && <video ref={video} playsInline muted className="h-full w-full object-cover" />}
          {problem && <p className="flex h-full items-center justify-center p-6 text-center text-[15px] text-quiet">{problem}</p>}
        </div>
        <p className="mt-3 text-sm text-quiet">Point your camera at the QR code on the host's screen.</p>
        {demoCode && <Button className="mt-3" wide onClick={() => onCode(demoCode)}>Use a demo code</Button>}
      </div>
    </Dialog>
  )
}
