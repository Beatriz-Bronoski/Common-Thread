import { useEffect, useRef, useState } from 'react'

/** Bars that follow the room level. Feeds from a 0..1 `level`; the real app derives it from the mic or the engine. */
export function Waveform({ level, active, bars = 32, height = 44, className = '' }: { level: number; active: boolean; bars?: number; height?: number; className?: string }) {
  const [hist, setHist] = useState<number[]>(() => Array(bars).fill(0.06))
  const latest = useRef(level)
  latest.current = level
  useEffect(() => {
    const id = setInterval(() => {
      setHist((h) => [...h.slice(1), active ? latest.current : 0.05])
    }, 85)
    return () => clearInterval(id)
  }, [active, bars])
  return (
    <div className={`flex items-center justify-end gap-[3px] overflow-hidden ${className}`} style={{ height }} aria-hidden>
      {hist.map((v, i) => (
        <span key={i} className="w-[3px] rounded-full bg-wave transition-[height] duration-100"
          style={{ height: Math.max(4, v * height), opacity: 0.35 + 0.65 * (i / bars) }} />
      ))}
    </div>
  )
}
