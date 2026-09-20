import { fireEvent, render, screen, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { OrbitField } from '../src/components/OrbitField'
import { buildOrbit } from '../src/lib/orbit'
import { P } from './support'

const AREA = { w: 900, h: 520 }
const people = [P('host', { name: 'Yash', label: 'Host', isHost: true }), P('a', { name: 'Ana', language: 'pt', talkMs: 240000 }), P('b', { name: 'Ben', talkMs: 1000 }), P('c', { name: 'Maya' })]
const mount = (over: Partial<Parameters<typeof OrbitField>[0]> = {}) => {
  const props = { participants: people, speakingId: null, primaryLanguage: 'en' as const, area: AREA, entrance: false, onRemove: vi.fn(), ...over }
  const view = render(<OrbitField {...props} />)
  return { ...view, props, rerender: (o: Partial<typeof props> = {}) => view.rerender(<OrbitField {...props} {...o} />) }
}
const slotOf = (id: string) => Number(screen.getByTestId(`orbit-${id}`).getAttribute('data-slot'))
const layout = buildOrbit(AREA)
const pointerAt = (el: Element, type: 'pointerDown' | 'pointerMove' | 'pointerUp', x: number, y: number) =>
  fireEvent[type](el, { clientX: x, clientY: y, pointerId: 1, pointerType: 'mouse', button: 0 })

describe('orbit field', () => {
  it('draws every bubble the same size, however much they talked, and marks the speaker with a halo instead of growing them', () => {
    const { container, rerender } = mount()
    const widths = () => people.map((p) => screen.getByTestId(`orbit-${p.id}`).style.width)
    expect(new Set(widths()).size).toBe(1)
    expect(container.querySelectorAll('.halo')).toHaveLength(0)
    rerender({ speakingId: 'a' })
    expect(container.querySelectorAll('.halo')).toHaveLength(1)
    expect(screen.getByTestId('orbit-surface-a').getAttribute('aria-label')).toMatch(/speaking/)
    expect(new Set(widths()).size).toBe(1)
  })

  it('keeps names upright: bubbles are only translated, never rotated', () => {
    mount()
    people.forEach((p) => expect(screen.getByTestId(`orbit-${p.id}`).style.transform).toMatch(/^translate\(/))
    expect(screen.getByTestId('orbit-b').outerHTML).not.toMatch(/rotate/)
  })

  it('keeps everyone in their place while captions and speakers update and people arrive', () => {
    const { rerender } = mount()
    const before = Object.fromEntries(people.map((p) => [p.id, slotOf(p.id)]))
    rerender({ speakingId: 'b' }); rerender({ speakingId: null }); rerender({ speakingId: 'c' })
    rerender({ participants: [...people, P('d', { name: 'Zoe' })] })
    people.forEach((p) => expect(slotOf(p.id)).toBe(before[p.id]))
    expect(Object.values(before).includes(slotOf('d'))).toBe(false)
  })

  it('can be repositioned from the keyboard: Enter to pick up, arrows to move, Enter to place, Escape to cancel', () => {
    mount()
    const ben = screen.getByTestId('orbit-surface-b')
    const start = slotOf('b')
    ben.focus()
    fireEvent.keyDown(ben, { key: 'Enter' })
    expect(screen.getByRole('status').textContent).toMatch(/moving ben/i)
    fireEvent.keyDown(ben, { key: 'ArrowRight' })
    expect(slotOf('b')).toBe((start + 1) % layout.slots.length)
    expect(screen.getByRole('status').textContent).toMatch(/ben at position/i)
    fireEvent.keyDown(ben, { key: 'Enter' })
    expect(screen.getByRole('status').textContent).toMatch(/placed/i)
    const placed = slotOf('b')
    fireEvent.keyDown(ben, { key: 'Enter' }); fireEvent.keyDown(ben, { key: 'ArrowLeft' }); fireEvent.keyDown(ben, { key: 'Escape' })
    expect(slotOf('b')).toBe(placed)
    expect(screen.getByRole('status').textContent).toMatch(/cancelled/i)
  })
  it('does nothing on arrow keys until a person is picked up', () => {
    mount()
    const before = slotOf('c')
    fireEvent.keyDown(screen.getByTestId('orbit-surface-c'), { key: 'ArrowRight' })
    expect(slotOf('c')).toBe(before)
  })

  it('moves a bubble when dragged to another slot, and does not move it on a plain click', () => {
    const { props } = mount()
    const from = slotOf('b')
    const free = layout.slots.findIndex((_, i) => !people.some((p) => slotOf(p.id) === i))
    const surface = screen.getByTestId('orbit-surface-b')
    pointerAt(surface, 'pointerDown', layout.slots[from].x, layout.slots[from].y); pointerAt(surface, 'pointerUp', layout.slots[from].x, layout.slots[from].y)
    expect(slotOf('b')).toBe(from)
    pointerAt(surface, 'pointerDown', layout.slots[from].x, layout.slots[from].y)
    pointerAt(surface, 'pointerMove', layout.slots[free].x - 30, layout.slots[free].y + 10)
    pointerAt(surface, 'pointerUp', layout.slots[free].x - 30, layout.slots[free].y + 10)
    expect(slotOf('b')).toBe(free)
    expect(props.onRemove).not.toHaveBeenCalled()                                               // dragging never removes anyone
  })
  it('swaps places when a bubble is dropped on someone else', () => {
    mount()
    const [sa, sc] = [slotOf('a'), slotOf('c')]
    const surface = screen.getByTestId('orbit-surface-a')
    pointerAt(surface, 'pointerDown', layout.slots[sa].x, layout.slots[sa].y)
    pointerAt(surface, 'pointerMove', layout.slots[sc].x, layout.slots[sc].y)
    pointerAt(surface, 'pointerUp', layout.slots[sc].x, layout.slots[sc].y)
    expect([slotOf('a'), slotOf('c')]).toEqual([sc, sa])
  })

  it('keeps removal on its own button, outside the draggable bubble', () => {
    const { props } = mount()
    const remove = screen.getByRole('button', { name: 'Remove Ana' })
    expect(within(screen.getByTestId('orbit-a')).getAllByRole('button')).toHaveLength(2)
    expect(screen.getByTestId('orbit-a').querySelector('[aria-roledescription] button')).toBeNull() // not nested inside the drag surface
    fireEvent.click(remove)
    expect(props.onRemove).toHaveBeenCalledWith('a')
    expect(screen.queryByRole('button', { name: 'Remove Yash' })).toBeNull()                    // the host cannot be removed
  })

  it('lists extra people in an overflow dialog instead of overlapping bubbles, and returns focus when it closes', () => {
    const many = [people[0], ...Array.from({ length: 13 }, (_, i) => P(`x${i}`, { name: `Guest ${i}` }))]
    mount({ participants: many, speakingId: 'x12' })
    const drawn = many.filter((p) => screen.queryByTestId(`orbit-${p.id}`)).length
    expect(drawn).toBe(layout.slots.length)
    const chip = screen.getByTestId('orbit-overflow')
    chip.focus()                                                                                 // a real click focuses the button first
    expect(chip.textContent).toContain(`+${many.length - drawn} more`)
    fireEvent.click(chip)
    const dlg = screen.getByRole('dialog', { name: /more people/i })
    expect(within(dlg).getByText('Guest 12').parentElement!.textContent).toMatch(/speaking now/)
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(document.activeElement).toBe(chip)
  })

  it('shows fewer bubbles on a small stage and moves the rest to overflow', () => {
    mount({ area: { w: 360, h: 420 } })
    expect(screen.queryByTestId('orbit-overflow')).toBeNull()                                    // four people still fit on a phone
    const many = Array.from({ length: 14 }, (_, i) => P(`m${i}`, { name: `M${i}` }))
    render(<OrbitField participants={many} speakingId={null} primaryLanguage="en" area={{ w: 360, h: 420 }} entrance={false} />)
    expect(screen.getAllByTestId('orbit-overflow').length).toBeGreaterThan(0)
  })
})
