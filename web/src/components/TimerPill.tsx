import { useNow } from '../hooks'
import { mmss } from '../lib/format'

export function TimerPill({ startedAt, limitMs }: { startedAt: number | null; limitMs: number }) {
  const now = useNow(250)
  const elapsed = startedAt ? Math.min(limitMs, now - startedAt) : 0
  const nearEnd = limitMs - elapsed <= 5 * 60 * 1000 && startedAt != null
  return (
    <div role="timer" aria-label={`Time ${mmss(elapsed)} of ${mmss(limitMs)}`}
      className={`flex h-12 items-center gap-2 whitespace-nowrap rounded-full border border-hair bg-surface px-4 text-[15px] sm:gap-3 sm:px-5 ${nearEnd ? 'border-ink font-medium text-ink' : 'text-ink'}`}>
      <span className="hidden text-quiet sm:inline">Time</span>
      <span className="tnum font-medium">{mmss(elapsed)}</span>
      <span className="tnum text-quiet">/ {mmss(limitMs)}</span>{nearEnd && <span className="hidden text-[13px] sm:inline">Ending soon</span>}
      <span className="ml-1 hidden h-1.5 w-16 overflow-hidden rounded-full bg-track sm:block" aria-hidden>
        <span className="block h-full rounded-full bg-sky transition-[width]" style={{ width: `${(elapsed / limitMs) * 100}%` }} />
      </span>
    </div>
  )
}
