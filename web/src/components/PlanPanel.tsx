import { useId, useState } from 'react'
import type { PlanItem, PlanState, PlanStatus, TranscriptLine, Participant } from '../types'
import { Dialog } from './Dialog'
import { Chevron, Close } from './Icon'

const GROUPS: { status: PlanStatus; heading: string }[] = [
  { status: 'proposed', heading: 'Proposed' },
  { status: 'check', heading: 'Check together' },
  { status: 'confirmed', heading: 'Confirmed' },
]

interface Props {
  plan: PlanState
  lines: TranscriptLine[]
  participants: Participant[]
  onViewStatement: (lineId: string) => void
  onDismiss: (itemId: string) => void
  overlay?: boolean // open over the page (host stage) instead of pushing content down
  sheet?: boolean // small screens: open as a bottom sheet so captions and controls stay in view while it is closed
}

/**
 * A secondary, collapsible panel of what people said about times and availability.
 * It only shows what it is given, always with the statements behind it. It never changes an item by itself: a card
 * asks the group a question, and the plan moves only when new events (from the service) say people explicitly agreed.
 * A statement link appears only for a line that exists in the transcript, so nothing can point at thin air.
 */
export function PlanPanel({ plan, lines, participants, onViewStatement, onDismiss, overlay = false, sheet = false }: Props) {
  const [open, setOpen] = useState(false)
  const bodyId = useId()
  const lineOf = (id: string) => lines.find((l) => l.id === id)
  const speaker = (l: TranscriptLine) => { const p = participants.find((x) => x.id === l.participantId); return p?.isHost ? 'Host' : p?.name ?? p?.label ?? 'Someone' }
  const checking = plan.items.filter((i) => i.status === 'check').length
  const source = plan.source === 'demo' ? 'Demo data' : plan.source === 'ai' ? 'AI-suggested' : null

  // One row per statement, even when an item and its constraint cite the same line.
  const evidenceOf = (item: PlanItem) => {
    const all = [...item.evidence, ...(item.relatedConstraintIds ?? []).flatMap((cid) => plan.constraints.find((c) => c.id === cid)?.evidence ?? [])]
    return all.filter((e, i) => all.findIndex((x) => x.lineId === e.lineId) === i)
  }
  const evidence = (refs: PlanItem['evidence']) => refs.filter((e) => lineOf(e.lineId)).map((e) => {
    const l = lineOf(e.lineId)!
    return (
      <li key={e.lineId} className="flex flex-wrap items-baseline gap-x-2 text-[13px] text-quiet">
        <span className="min-w-0 break-words">{speaker(l)}{e.quote ? <>: “{e.quote}”</> : ''}</span>
        <button type="button" onClick={() => onViewStatement(e.lineId)} className="font-semibold text-ink underline underline-offset-4"
          aria-label={`View statement from ${speaker(l)}${e.quote ? `: ${e.quote}` : ''}`}>View statement</button>
      </li>
    )
  })

  return (
    <section aria-label="Shared plan" className={`relative ${overlay ? '' : 'w-full'}`}>
      <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} aria-controls={bodyId}
        className="flex h-10 max-w-full items-center gap-2 rounded-full border border-hair bg-surface px-4 text-[14px] font-semibold hover:bg-hover">
        <Chevron className={`shrink-0 text-quiet transition-transform ${open ? 'rotate-90' : ''}`} width={16} height={16} />
        Shared plan
        {source && <span className="rounded-full border border-dashed border-hair px-2 text-[11px] font-medium text-quiet" title="Scripted example data, not live AI analysis.">{source}</span>}
        {checking > 0 && <span className="flex items-center gap-1.5 text-[13px] font-medium"><span className="h-2 w-2 rounded-full bg-[var(--halo)]" aria-hidden />{checking} to check</span>}
      </button>

      {open && sheet && (
        <Dialog label="Shared plan" onClose={() => setOpen(false)} align="sheet">
          <div id={bodyId} className="rise absolute inset-x-0 bottom-0 max-h-[82dvh] overflow-y-auto rounded-t-[28px] bg-surface p-5">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-lg font-semibold">Shared plan</h2>
              <button type="button" onClick={() => setOpen(false)} aria-label="Close" className="rounded-full p-2 text-quiet hover:bg-hover"><Close /></button>
            </div>
          {source === 'Demo data' && <p className="mb-3 text-[12px] text-quiet">Scripted demo events. No AI analysis is running.</p>}
          {source === 'AI-suggested' && <p className="mb-3 text-[12px] text-quiet">Suggested from the conversation. Check each one against what was said.</p>}
          {plan.items.length === 0 && <p className="text-[14px] text-quiet">Times and availability people mention will appear here, with what was said.</p>}
          {GROUPS.map(({ status, heading }) => {
            const items = plan.items.filter((i) => i.status === status)
            if (!items.length) return null
            return (
              <div key={status} className="mb-3 last:mb-0">
                <h3 className="mb-1.5 text-[12px] font-semibold uppercase tracking-wide text-quiet">{heading}</h3>
                <ul className="space-y-2">
                  {items.map((item) => (
                    <li key={item.id} data-status={item.status} className={`rounded-2xl p-3 ${status === 'check' ? 'border border-dashed border-ink/50' : 'border border-hair'}`}>
                      <p className="break-words text-[15px] font-semibold">{status === 'confirmed' ? `${item.title} — confirmed` : item.title}</p>
                      {item.detail && <p className="mt-1 break-words text-[14px]">{item.detail}</p>}
                      {(item.relatedConstraintIds ?? []).map((cid) => plan.constraints.find((c) => c.id === cid)).filter(Boolean).map((c) => (
                        <p key={c!.id} className="mt-1 text-[13px] text-quiet">Constraint: {c!.text}</p>
                      ))}
                      <ul className="mt-2 space-y-1">
                        {evidence(evidenceOf(item))}
                      </ul>
                      {status === 'check' && (
                        <button type="button" onClick={() => onDismiss(item.id)} className="mt-2 rounded-full border border-hair px-3 py-1 text-[13px] font-medium hover:bg-hover">Dismiss</button>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            )
          })}
          </div>
        </Dialog>
      )}
      {open && !sheet && (
        <div id={bodyId} className={`rise z-30 rounded-3xl border border-hair bg-surface p-4 shadow-lg ${overlay ? 'absolute bottom-full left-0 mb-2 max-h-[52dvh] w-[min(400px,calc(100vw-2rem))] overflow-y-auto' : 'mt-2'}`}>
          {source === 'Demo data' && <p className="mb-3 text-[12px] text-quiet">Scripted demo events. No AI analysis is running.</p>}
          {source === 'AI-suggested' && <p className="mb-3 text-[12px] text-quiet">Suggested from the conversation. Check each one against what was said.</p>}
          {plan.items.length === 0 && <p className="text-[14px] text-quiet">Times and availability people mention will appear here, with what was said.</p>}
          {GROUPS.map(({ status, heading }) => {
            const items = plan.items.filter((i) => i.status === status)
            if (!items.length) return null
            return (
              <div key={status} className="mb-3 last:mb-0">
                <h3 className="mb-1.5 text-[12px] font-semibold uppercase tracking-wide text-quiet">{heading}</h3>
                <ul className="space-y-2">
                  {items.map((item) => (
                    <li key={item.id} data-status={item.status} className={`rounded-2xl p-3 ${status === 'check' ? 'border border-dashed border-ink/50' : 'border border-hair'}`}>
                      <p className="break-words text-[15px] font-semibold">{status === 'confirmed' ? `${item.title} — confirmed` : item.title}</p>
                      {item.detail && <p className="mt-1 break-words text-[14px]">{item.detail}</p>}
                      {(item.relatedConstraintIds ?? []).map((cid) => plan.constraints.find((c) => c.id === cid)).filter(Boolean).map((c) => (
                        <p key={c!.id} className="mt-1 text-[13px] text-quiet">Constraint: {c!.text}</p>
                      ))}
                      <ul className="mt-2 space-y-1">
                        {evidence(evidenceOf(item))}
                      </ul>
                      {status === 'check' && (
                        <button type="button" onClick={() => onDismiss(item.id)} className="mt-2 rounded-full border border-hair px-3 py-1 text-[13px] font-medium hover:bg-hover">Dismiss</button>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            )
          })}
        </div>
      )}
    </section>
  )
}
