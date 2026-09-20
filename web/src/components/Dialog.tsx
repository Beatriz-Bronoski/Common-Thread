import { useEffect, useRef, type ReactNode } from 'react'

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), video, [tabindex]:not([tabindex="-1"])'

/**
 * A modal: focus moves in, Tab stays inside, Escape closes, and focus goes back to whatever opened it.
 * `align` picks a centered card, or a side sheet that becomes a bottom sheet on phones.
 */
export function Dialog({ label, onClose, children, align = 'center', initialFocus }: {
  label: string; onClose: () => void; children: ReactNode; align?: 'center' | 'sheet'; initialFocus?: () => HTMLElement | null
}) {
  const root = useRef<HTMLDivElement>(null)
  const closeRef = useRef(onClose)
  closeRef.current = onClose

  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null
    const el = root.current!
    const items = () => [...el.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((n) => !n.hasAttribute('inert') && n.getAttribute('aria-hidden') !== 'true')
    ;(initialFocus?.() ?? items()[0] ?? el).focus()
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.stopPropagation(); closeRef.current(); return }
      if (e.key !== 'Tab') return
      const list = items()
      if (list.length === 0) { e.preventDefault(); el.focus(); return }
      const first = list[0], last = list[list.length - 1]
      const active = document.activeElement
      if (e.shiftKey && (active === first || !el.contains(active))) { e.preventDefault(); last.focus() }
      else if (!e.shiftKey && (active === last || !el.contains(active))) { e.preventDefault(); first.focus() }
    }
    document.addEventListener('keydown', onKey, true)
    return () => {
      document.removeEventListener('keydown', onKey, true)
      if (opener && document.contains(opener)) opener.focus()
    }
  }, [initialFocus])

  return (
    <div ref={root} role="dialog" aria-modal="true" aria-label={label} tabIndex={-1}
      className={`fixed inset-0 z-50 outline-none ${align === 'center' ? 'grid place-items-center p-4' : ''}`}>
      <button type="button" tabIndex={-1} aria-hidden="true" onClick={onClose} className="absolute inset-0 cursor-default bg-scrim backdrop-blur-[2px]" />
      {children}
    </div>
  )
}
