import { useEffect, useRef, useState } from 'react'
import { mmss } from '../lib/format'
import { langName, langTag, type Lang } from '../lib/lang'
import { useStickyScroll } from '../lib/useStickyScroll'
import type { Participant, TranscriptLine } from '../types'
import { Dialog } from './Dialog'
import { Close } from './Icon'

interface ViewProps {
  lines: TranscriptLine[]
  participants: Participant[]
  partial: { participantId: string; text: string } | null
  viewerLang?: Lang
  showOriginal?: boolean
  highlightId?: string | null // a line someone asked to see ("View statement"): scrolled to and flashed once
  emptyText?: string
}

/** How a line reads for this viewer. Never shows an untranslated line as if it were a translation. */
export function lineView(l: TranscriptLine, viewerLang?: Lang) {
  if (!viewerLang || viewerLang === l.language) return { main: l.text, original: null as string | null, pending: false }
  const t = l.translations[viewerLang]
  return t ? { main: t, original: l.text, pending: false } : { main: l.text, original: null, pending: true }
}

export function TranscriptView({ lines, participants, partial, viewerLang, showOriginal = true, highlightId, emptyText }: ViewProps) {
  const scroller = useRef<HTMLDivElement>(null)
  const { atBottom, unread, jump } = useStickyScroll(scroller, lines.length, partial?.text)
  const [flash, setFlash] = useState<string | null>(null)
  const who = (id: string) => participants.find((p) => p.id === id)
  const name = (id: string) => (who(id)?.isHost ? 'Host' : who(id)?.name ?? who(id)?.label ?? 'Someone')

  useEffect(() => { // the reader asked for this line, so moving there is expected
    if (!highlightId) return
    const el = [...(scroller.current?.querySelectorAll<HTMLElement>('[data-line]') ?? [])].find((n) => n.dataset.line === highlightId)
    if (!el) return
    el.scrollIntoView?.({ block: 'center' })
    setFlash(highlightId)
    const t = setTimeout(() => setFlash(null), 2400)
    return () => clearTimeout(t)
  }, [highlightId])

  return (
    <div className="relative min-h-0 flex-1">
      <div ref={scroller} data-testid="transcript-scroller" className="h-full overflow-y-auto px-1 pb-3 pr-2">
        <ol role="log" aria-live="polite" aria-relevant="additions" className="space-y-5">
          {lines.length === 0 && !partial && <li className="text-quiet">{emptyText ?? 'Nothing said yet. Lines appear here as people speak.'}</li>}
          {lines.map((l) => {
            const v = lineView(l, viewerLang)
            return (
              <li key={l.id} data-line={l.id} className={`rounded-xl px-1 py-0.5 ${flash === l.id ? 'flash' : ''}`}>
                <p className="mb-1 flex flex-wrap items-center gap-x-2 text-[13px] text-quiet">
                  <span className="font-semibold text-ink">{name(l.participantId)}</span>
                  <span className="rounded-full border border-hair px-1.5 text-[11px] font-bold text-ink">{langTag(l.language)}</span>
                  <span className="tnum">{mmss(l.tMs)}</span>
                </p>
                <p className="break-words text-[17px] leading-relaxed text-ink">{v.main}</p>
                {v.pending && <p className="mt-0.5 text-[13px] text-quiet">Original — translation pending.</p>}
                {v.original && showOriginal && <p className="mt-0.5 break-words text-[14px] leading-snug text-quiet">{langName(l.language)}: {v.original}</p>}
              </li>
            )
          })}
        </ol>
        {partial && (
          <div aria-hidden className="mt-5 text-quiet">
            <p className="mb-1 text-[13px]"><span className="font-semibold text-ink">{name(partial.participantId)}</span> is speaking</p>
            <p className="break-words text-[17px] leading-relaxed">{partial.text}<span className="blink ml-0.5">|</span></p>
          </div>
        )}
      </div>
      {!atBottom && (
        <button type="button" onClick={jump}
          className="rise absolute bottom-3 left-1/2 -translate-x-1/2 rounded-full border border-hair bg-surface px-4 py-2 text-[14px] font-semibold shadow-md hover:bg-hover">
          Jump to live{unread > 0 ? ` · ${unread} new` : ''}
        </button>
      )}
    </div>
  )
}

export function TranscriptPanel({ open, onClose, title = 'Live transcript', ...rest }: ViewProps & { open: boolean; onClose: () => void; title?: string }) {
  if (!open) return null
  return (
    <Dialog label={title} onClose={onClose} align="sheet">
      <section className="rise absolute inset-x-0 bottom-0 flex max-h-[82dvh] min-h-[40dvh] flex-col rounded-t-[28px] bg-surface p-5 sm:inset-y-0 sm:left-0 sm:right-auto sm:max-h-none sm:w-[460px] sm:rounded-none sm:rounded-r-[28px] sm:p-6">
        <header className="mb-3 flex items-center justify-between">
          <h2 className="text-lg font-semibold">{title}</h2>
          <button type="button" onClick={onClose} aria-label="Close" className="rounded-full p-2 text-quiet hover:bg-hover"><Close /></button>
        </header>
        <TranscriptView {...rest} />
      </section>
    </Dialog>
  )
}
