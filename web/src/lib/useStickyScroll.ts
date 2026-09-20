import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'
import { prefersReducedMotion } from '../hooks'

const NEAR_BOTTOM_PX = 48

/**
 * Follows the newest content only while the reader is at the bottom. If they scrolled up to read, nothing moves;
 * `unread` counts what arrived meanwhile and `jump()` takes them back to live.
 */
export function useStickyScroll(ref: RefObject<HTMLElement | null>, count: number, tick: unknown) {
  const [atBottom, setAtBottom] = useState(true)
  const [unread, setUnread] = useState(0)
  const seen = useRef(count)
  const bottomNow = useRef(true)

  const measure = useCallback(() => {
    const el = ref.current
    if (!el) return true
    return el.scrollHeight - el.scrollTop - el.clientHeight <= NEAR_BOTTOM_PX
  }, [ref])

  const toBottom = useCallback((smooth: boolean) => {
    const el = ref.current
    if (!el) return
    el.scrollTo?.({ top: el.scrollHeight, behavior: smooth && !prefersReducedMotion() ? 'smooth' : 'auto' })
  }, [ref])

  useEffect(() => {
    const el = ref.current
    if (!el) return
    const on = () => { const b = measure(); bottomNow.current = b; setAtBottom(b); if (b) { setUnread(0); seen.current = count } }
    el.addEventListener('scroll', on, { passive: true })
    return () => el.removeEventListener('scroll', on)
  }, [ref, measure, count])

  useEffect(() => { // new content arrived
    if (bottomNow.current) { toBottom(true); seen.current = count; setUnread(0) }
    else setUnread(Math.max(0, count - seen.current))
  }, [count, tick, toBottom])

  const jump = useCallback(() => { toBottom(true); bottomNow.current = true; setAtBottom(true); setUnread(0); seen.current = count }, [toBottom, count])
  return { atBottom, unread, jump }
}
