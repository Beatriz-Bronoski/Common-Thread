import { useApp } from '../state/app'

/** Connection trouble first, then anything else the room should know (transcription interrupted, a failed action). */
export function NoticeBar() {
  const { meeting, actions } = useApp()
  const c = meeting.connection
  const text = c === 'reconnecting' ? 'Reconnecting to the meeting…' : c === 'lost' ? 'The connection was lost.' : meeting.notice
  if (!text) return null
  return (
    <div role="status" className="pointer-events-none fixed inset-x-0 top-14 z-40 flex justify-center px-4">
      <div className="rise pointer-events-auto flex max-w-md items-center gap-3 rounded-2xl border border-dashed border-ink/50 bg-surface px-4 py-2 text-[14px] shadow-md">
        {c === 'reconnecting' && <span className="spin h-4 w-4 shrink-0 rounded-full border-2 border-hair border-t-[var(--sky)]" aria-hidden />}
        <span className="min-w-0 break-words">{text}</span>
        {c === 'lost' && <button type="button" onClick={() => void actions.reconnect()} className="shrink-0 rounded-full border border-hair px-3 py-1 font-semibold hover:bg-hover">Try again</button>}
        {c === 'connected' && meeting.notice && <button type="button" onClick={actions.dismissNotice} aria-label="Dismiss" className="shrink-0 text-quiet hover:text-ink">✕</button>}
      </div>
    </div>
  )
}
