import { describe, expect, it } from 'vitest'
import { MAX_SLOTS, bubbleSizeFor, buildOrbit, controlSize, moveTo, nearestSlot, projectToOrbit, reconcile, stepSlot } from '../src/lib/orbit'

const clearOfControl = (area: { w: number; h: number }) => {
  const L = buildOrbit(area), c = controlSize(area.w)
  return L.slots.every((s) => Math.abs(s.x - L.cx) > c.w / 2 + L.bubble / 2 || Math.abs(s.y - L.cy) > c.h / 2 + L.bubble / 2)
}
const apart = (area: { w: number; h: number }) => {
  const L = buildOrbit(area)
  return L.slots.every((a, i) => L.slots.every((b, j) => i === j || Math.hypot(a.x - b.x, a.y - b.y) >= L.bubble))
}

describe('orbit layout', () => {
  it('fits several bubbles around the control on a desktop stage, none overlapping each other or the control', () => {
    const L = buildOrbit({ w: 1100, h: 560 })
    expect(L.slots.length).toBeGreaterThanOrEqual(6)
    expect(L.slots.length).toBeLessThanOrEqual(MAX_SLOTS)
    expect(clearOfControl({ w: 1100, h: 560 })).toBe(true)
    expect(apart({ w: 1100, h: 560 })).toBe(true)
    expect(L.slots[0].x).toBeLessThan(L.cx); expect(L.slots[0].y).toBeLessThan(L.cy) // the first slot (the host) is upper left
  })
  it('adapts to a phone: smaller bubbles, fewer slots, still no overlap', () => {
    const phone = { w: 360, h: 430 }
    expect(bubbleSizeFor(phone.w)).toBeLessThan(bubbleSizeFor(1100))
    expect(buildOrbit(phone).slots.length).toBeGreaterThanOrEqual(3)
    expect(buildOrbit(phone).slots.length).toBeLessThanOrEqual(buildOrbit({ w: 1100, h: 560 }).slots.length)
    expect(clearOfControl(phone)).toBe(true); expect(apart(phone)).toBe(true)
  })
  it('has no slots at all when there is no room, so everyone goes to the overflow list', () => {
    expect(buildOrbit({ w: 160, h: 100 }).slots).toHaveLength(0)
  })
  it('maps a point to the nearest slot, and projects a drag onto the ring', () => {
    const L = buildOrbit({ w: 1000, h: 560 })
    L.slots.forEach((s, i) => expect(nearestSlot(L, s.x, s.y)).toBe(i))
    const p = projectToOrbit(L, L.cx + 900, L.cy - 20)
    expect(((p.x - L.cx) / L.rx) ** 2 + ((p.y - L.cy) / L.ry) ** 2).toBeCloseTo(1, 5)
  })
})

describe('slot assignment', () => {
  it('spreads newcomers around the ring and never moves anyone who is already placed', () => {
    let r = reconcile({}, ['host'], 8)
    const first = r.slots.host
    r = reconcile(r.slots, ['host', 'a'], 8)
    expect(r.slots.host).toBe(first)
    expect(Math.min(Math.abs(r.slots.a - first), 8 - Math.abs(r.slots.a - first))).toBeGreaterThanOrEqual(3)   // far from the host, not next to them
    const before = { ...r.slots }
    r = reconcile(r.slots, ['host', 'a', 'b', 'c'], 8)
    expect(r.slots.host).toBe(before.host); expect(r.slots.a).toBe(before.a)
  })
  it('leaves everyone else where they are when someone leaves', () => {
    const a = reconcile({}, ['h', 'a', 'b', 'c'], 8).slots
    const b = reconcile(a, ['h', 'b', 'c'], 8).slots
    expect(b).toEqual({ h: a.h, b: a.b, c: a.c })
  })
  it('puts people beyond the last slot in the overflow list, in arrival order', () => {
    const ids = Array.from({ length: 12 }, (_, i) => `p${i}`)
    const r = reconcile({}, ids, 8)
    expect(Object.keys(r.slots)).toHaveLength(8)
    expect(r.overflow).toEqual(['p8', 'p9', 'p10', 'p11'])
    expect(new Set(Object.values(r.slots)).size).toBe(8)
  })
  it('moves only the people who no longer fit when the screen gets smaller', () => {
    const wide = reconcile({}, ['a', 'b', 'c', 'd', 'e', 'f'], 8).slots
    const narrow = reconcile(wide, ['a', 'b', 'c', 'd', 'e', 'f'], 4)
    Object.entries(wide).filter(([, s]) => s < 4).forEach(([id, s]) => expect(narrow.slots[id]).toBe(s))
    expect(Object.keys(narrow.slots).length + narrow.overflow.length).toBe(6)
  })
  it('swaps when dropped on someone, brings an overflow person in, and steps around the ring with the keyboard', () => {
    expect(moveTo({ a: 0, b: 3 }, 'a', 3)).toEqual({ a: 3, b: 0 })
    expect(moveTo({ a: 0, b: 3 }, 'a', 5)).toEqual({ a: 5, b: 3 })
    expect(moveTo({ a: 0 }, 'z', 0)).toEqual({ z: 0 })                                          // the overflow person takes the slot, "a" goes to overflow
    expect(stepSlot({ a: 7, b: 0 }, 'a', 1, 8)).toEqual({ a: 0, b: 7 })
    expect(stepSlot({ a: 0 }, 'a', -1, 8)).toEqual({ a: 7 })
  })
})
