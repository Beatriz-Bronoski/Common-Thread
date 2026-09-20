import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { buildOrbit, moveTo, nearestSlot, projectToOrbit, reconcile, stepSlot, type Size, type SlotMap } from '../lib/orbit'
import { langName } from '../lib/lang'
import type { Lang } from '../lib/lang'
import type { Participant } from '../types'
import { Bubble } from './Bubble'
import { Dialog } from './Dialog'
import { Close } from './Icon'

const nameOf = (p: Participant) => (p.isHost ? 'Host' : p.name ?? p.label)
const DRAG_THRESHOLD_PX = 5

interface Props {
  participants: Participant[]
  speakingId: string | null
  primaryLanguage: Lang
  area: Size // measured size of the stage (the parent measures it once and shares it with the central control)
  entrance: boolean // first appearance of the stage: bubbles arrive one after another
  onRemove?: (id: string) => void
}

export function OrbitField({ participants, speakingId, primaryLanguage, area, entrance, onRemove }: Props) {
  const layout = useMemo(() => buildOrbit(area), [area.w, area.h]) // eslint-disable-line react-hooks/exhaustive-deps
  const host = useRef<HTMLDivElement>(null)
  const [arranged, setArranged] = useState<SlotMap>({}) // who sits where: user-arranged, never inferred
  const [drag, setDrag] = useState<{ id: string; x: number; y: number } | null>(null)
  const [moving, setMoving] = useState<{ id: string; from: number | undefined } | null>(null)
  const [announce, setAnnounce] = useState('')
  const [overflowOpen, setOverflowOpen] = useState(false)
  const press = useRef<{ id: string; x: number; y: number; moved: boolean } | null>(null)
  const firstIds = useRef(new Set(participants.map((p) => p.id))) // only people present at the first render get the staggered entrance

  const ids = participants.map((p) => p.id).join('|')
  const { slots, overflow } = useMemo(() => reconcile(arranged, participants.map((p) => p.id), layout.slots.length), [arranged, ids, layout.slots.length]) // eslint-disable-line react-hooks/exhaustive-deps
  // Remember the reconciled positions, so a person who fits now keeps their place after the screen changes size and back.
  useEffect(() => { setArranged((prev) => (JSON.stringify(prev) === JSON.stringify({ ...prev, ...slots }) ? prev : { ...prev, ...slots })) }, [slots])

  const by = (id: string) => participants.find((p) => p.id === id)!
  const total = layout.slots.length
  const setSlots = useCallback((next: SlotMap) => setArranged(next), [])

  const localPoint = (e: { clientX: number; clientY: number }) => {
    const r = host.current!.getBoundingClientRect()
    return { x: e.clientX - r.left, y: e.clientY - r.top }
  }
  const onPointerDown = (e: React.PointerEvent, id: string) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return
    press.current = { id, x: e.clientX, y: e.clientY, moved: false }
    ;(e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId)
  }
  const onPointerMove = (e: React.PointerEvent) => {
    const pr = press.current
    if (!pr) return
    if (!pr.moved && Math.hypot(e.clientX - pr.x, e.clientY - pr.y) < DRAG_THRESHOLD_PX) return
    pr.moved = true
    const pt = localPoint(e)
    setDrag({ id: pr.id, ...projectToOrbit(layout, pt.x, pt.y) })
  }
  const onPointerUp = (e: React.PointerEvent) => {
    const pr = press.current
    press.current = null
    if (!pr?.moved) return setDrag(null)
    const pt = localPoint(e)
    const target = nearestSlot(layout, pt.x, pt.y)
    setDrag(null)
    if (target >= 0) {
      const next = moveTo(slots, pr.id, target)
      setSlots(next)
      const other = participants.find((p) => p.id !== pr.id && next[p.id] === slots[pr.id] && slots[pr.id] !== undefined && slots[p.id] === target)
      setAnnounce(`${nameOf(by(pr.id))} moved to position ${target + 1} of ${total}${other ? `. ${nameOf(other)} moved to position ${slots[pr.id] + 1}` : ''}.`)
    }
  }
  const onPointerCancel = () => { press.current = null; setDrag(null) }

  const onKeyDown = (e: React.KeyboardEvent, id: string) => {
    const p = by(id)
    if (moving?.id !== id) {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault()
        setMoving({ id, from: slots[id] })
        setAnnounce(`Moving ${nameOf(p)}. Use the arrow keys to choose a position, Enter to place, Escape to cancel.`)
      }
      return
    }
    if (['ArrowRight', 'ArrowDown', 'ArrowLeft', 'ArrowUp'].includes(e.key)) {
      e.preventDefault()
      const next = stepSlot(slots, id, e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : -1, total)
      setSlots(next)
      setAnnounce(`${nameOf(p)} at position ${next[id] + 1} of ${total}.`)
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault()
      setMoving(null)
      setAnnounce(`${nameOf(p)} placed at position ${(slots[id] ?? 0) + 1} of ${total}.`)
    } else if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      if (moving.from !== undefined) setSlots(moveTo(slots, id, moving.from))
      setMoving(null)
      setAnnounce('Move cancelled.')
    }
  }

  const speakingOverflow = overflow.map(by).find((p) => p.id === speakingId)
  return (
    <div ref={host} className="absolute inset-0 touch-pan-y select-none">
      <svg className="pointer-events-none absolute inset-0 h-full w-full" aria-hidden>
        <ellipse cx={layout.cx} cy={layout.cy} rx={Math.max(0, layout.rx)} ry={Math.max(0, layout.ry)} fill="none" stroke="var(--hair)" strokeWidth="1.5" strokeDasharray="2 7" strokeLinecap="round"
          className={entrance ? 'enter' : ''} style={{ ['--i' as string]: 1 }} />
      </svg>

      {participants.map((p, order) => {
        const slot = slots[p.id]
        if (slot === undefined) return null
        const dragging = drag?.id === p.id
        const pos = dragging ? drag! : layout.slots[slot]
        if (!pos) return null
        const isMoving = moving?.id === p.id
        const name = nameOf(p)
        const stagger = entrance && firstIds.current.has(p.id) ? Math.min(2 + order, 5) : undefined
        return (
          <div key={p.id} data-slot={slot} data-testid={`orbit-${p.id}`} className="absolute left-0 top-0"
            style={{ transform: `translate(${pos.x - layout.bubble / 2}px, ${pos.y - layout.bubble / 2}px)`, width: layout.bubble, height: layout.bubble,
                     transition: dragging ? 'none' : 'transform 320ms cubic-bezier(.3,.7,.2,1)', zIndex: dragging || isMoving ? 20 : 1 }}>
            <div className={stagger !== undefined ? 'enter' : 'pop'} style={stagger !== undefined ? { ['--i' as string]: stagger } : undefined}>
              <div role="button" tabIndex={0} data-testid={`orbit-surface-${p.id}`} aria-roledescription="movable participant" aria-pressed={isMoving}
                aria-describedby="orbit-hint" data-name={name}
                aria-label={`${name}, ${langName(p.language)}${speakingId === p.id ? ', speaking' : ''}${p.needsSignIn ? ', has not joined with the code' : ''}`}
                onPointerDown={(e) => onPointerDown(e, p.id)} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerCancel}
                onKeyDown={(e) => onKeyDown(e, p.id)}
                className={`rounded-full [touch-action:none] ${dragging ? 'cursor-grabbing' : 'cursor-grab'} ${isMoving ? 'outline outline-2 outline-offset-4 outline-[var(--sky)]' : ''}`}>
                <Bubble name={name} sub={p.isHost && p.name ? p.name : null} language={p.language} primaryLanguage={primaryLanguage} size={layout.bubble}
                  speaking={speakingId === p.id} needsSignIn={p.needsSignIn} />
              </div>
            </div>
            {onRemove && !p.isHost && (
              <button type="button" onClick={() => onRemove(p.id)} aria-label={`Remove ${name}`}
                className="absolute -left-1 -top-1 grid h-7 w-7 place-items-center rounded-full border border-hair bg-surface text-quiet shadow-sm hover:text-ink focus-visible:opacity-100 [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:hover:opacity-100 [@media(hover:hover)]:[div:hover>&]:opacity-100">
                <Close width={14} height={14} />
              </button>
            )}
          </div>
        )
      })}

      {overflow.length > 0 && (
        <button type="button" onClick={() => setOverflowOpen(true)} data-testid="orbit-overflow"
          className="absolute right-2 top-2 flex h-10 items-center gap-2 rounded-full border border-hair bg-surface px-4 text-[14px] font-medium shadow-sm hover:bg-hover">
          {speakingOverflow && <span className="h-2 w-2 rounded-full bg-[var(--halo)] blink" aria-hidden />}
          +{overflow.length} more
          <span className="sr-only"> people. Open the list.{speakingOverflow ? ` ${nameOf(speakingOverflow)} is speaking.` : ''}</span>
        </button>
      )}
      <p id="orbit-hint" className="sr-only">Drag to move this person around the circle, or press Enter, then use the arrow keys. The arrangement is only for your screen.</p>
      <p role="status" aria-live="polite" className="sr-only">{announce}</p>

      {overflowOpen && (
        <Dialog label="More people" onClose={() => setOverflowOpen(false)}>
          <div className="rise relative w-full max-w-sm rounded-[28px] bg-surface p-5">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-lg font-semibold">More people ({overflow.length})</h2>
              <button type="button" onClick={() => setOverflowOpen(false)} aria-label="Close" className="rounded-full p-2 text-quiet hover:bg-hover"><Close /></button>
            </div>
            <ul className="max-h-[50dvh] divide-y divide-hair overflow-y-auto">
              {overflow.map(by).map((p) => (
                <li key={p.id} className="flex items-center gap-3 py-2.5">
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-semibold">{nameOf(p)}</span>
                    <span className="text-[13px] text-quiet">{langName(p.language)}{speakingId === p.id ? ' · speaking now' : ''}{p.needsSignIn ? ' · has not joined with the code' : ''}</span>
                  </span>
                  {onRemove && !p.isHost && <button type="button" onClick={() => onRemove(p.id)} className="rounded-full border border-hair px-3 py-1 text-[13px] hover:bg-hover" aria-label={`Remove ${nameOf(p)}`}>Remove</button>}
                </li>
              ))}
            </ul>
          </div>
        </Dialog>
      )}
    </div>
  )
}
