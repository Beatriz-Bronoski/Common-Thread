import { act, fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { TranscriptView, lineView } from '../src/components/TranscriptPanel'
import type { TranscriptLine } from '../src/types'
import { P } from './support'

const people = [P('host', { name: 'Yash', label: 'Host', isHost: true }), P('a', { name: 'Ana', language: 'pt' })]
const L = (id: string, over: Partial<TranscriptLine> = {}): TranscriptLine => ({ id, participantId: 'a', text: `Texto ${id}`, language: 'pt', translations: {}, tMs: 1000, ...over })

const scrollTo = vi.fn()
beforeEach(() => {
  scrollTo.mockClear()
  ;(Element.prototype as any).scrollTo = scrollTo
  ;(Element.prototype as any).scrollIntoView = vi.fn()
})
/** jsdom has no layout, so give the scroller the numbers a browser would. */
function metrics(el: HTMLElement, top: number) {
  Object.defineProperty(el, 'scrollHeight', { configurable: true, value: 1000 })
  Object.defineProperty(el, 'clientHeight', { configurable: true, value: 300 })
  el.scrollTop = top
  fireEvent.scroll(el)
}
const view = (lines: TranscriptLine[], extra = {}) => <TranscriptView lines={lines} participants={people} partial={null} viewerLang="en" {...extra} />

describe('transcript scrolling', () => {
  it('follows new lines while the reader is at the bottom', () => {
    const { rerender } = render(view([L('1')]))
    metrics(screen.getByTestId('transcript-scroller'), 700)                                       // 700 + 300 = 1000: at the bottom
    scrollTo.mockClear()
    rerender(view([L('1'), L('2')]))
    expect(scrollTo).toHaveBeenCalled()
    expect(screen.queryByRole('button', { name: /jump to live/i })).toBeNull()
  })

  it('does not move when the reader has scrolled up, counts what they missed, and jumps back on request', () => {
    const { rerender } = render(view([L('1')]))
    const box = screen.getByTestId('transcript-scroller')
    metrics(box, 100)                                                                             // reading earlier lines
    scrollTo.mockClear()
    rerender(view([L('1'), L('2')]))
    expect(scrollTo).not.toHaveBeenCalled()                                                       // no forced scrolling
    rerender(view([L('1'), L('2'), L('3')]))
    expect(scrollTo).not.toHaveBeenCalled()
    const jump = screen.getByRole('button', { name: /jump to live · 2 new/i })
    fireEvent.click(jump)
    expect(scrollTo).toHaveBeenCalledWith(expect.objectContaining({ top: 1000 }))
    expect(screen.queryByRole('button', { name: /jump to live/i })).toBeNull()
  })

  it('shows "Jump to live" as soon as the reader scrolls away, and hides it when they return to the bottom', () => {
    render(view([L('1'), L('2')]))
    const box = screen.getByTestId('transcript-scroller')
    metrics(box, 50); expect(screen.getByRole('button', { name: /jump to live/i })).toBeTruthy()
    metrics(box, 690); expect(screen.queryByRole('button', { name: /jump to live/i })).toBeNull()
  })

  it('scrolls to and flashes a line when asked to show a statement', () => {
    const { container } = render(view([L('1'), L('2'), L('3')], { highlightId: '2' }))
    expect(container.querySelector('[data-line="2"]')!.className).toMatch(/flash/)
    expect(container.querySelector('[data-line="1"]')!.className).not.toMatch(/flash/)
    expect((Element.prototype as any).scrollIntoView).toHaveBeenCalled()
  })
})

describe('translated and original text', () => {
  it('labels an untranslated line as the original, and never presents it as a translation', () => {
    render(view([L('1')]))
    expect(screen.getByText('Texto 1')).toBeTruthy()
    expect(screen.getByText('Original — translation pending.')).toBeTruthy()
  })
  it('shows the translation, with the original underneath only when wanted', () => {
    const line = L('1', { translations: { en: 'Text 1' } })
    const { rerender } = render(view([line]))
    expect(screen.getByText('Text 1')).toBeTruthy(); expect(screen.getByText('Portuguese: Texto 1')).toBeTruthy()
    expect(screen.queryByText(/translation pending/)).toBeNull()
    rerender(view([line], { showOriginal: false }))
    expect(screen.queryByText('Portuguese: Texto 1')).toBeNull()
  })
  it('shows lines in the viewer\'s own language as they are', () => {
    expect(lineView(L('1', { language: 'en', text: 'Hello' }), 'en')).toEqual({ main: 'Hello', original: null, pending: false })
  })
  it('keeps long names and long translations inside the column', () => {
    const long = 'x'.repeat(200)
    render(view([L('1', { translations: { en: long } })]))
    expect(screen.getByText(long).className).toMatch(/break-words/)
  })
  it('keeps speaker attribution, language tag and time on every line', () => {
    render(view([L('1', { tMs: 65_000 })]))
    expect(screen.getByText('Ana')).toBeTruthy(); expect(screen.getByText('PT')).toBeTruthy(); expect(screen.getByText('01:05')).toBeTruthy()
  })
})
