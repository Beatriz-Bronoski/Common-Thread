/**
 * Layout maths for the participant orbit. Pure functions, no React.
 * Positions are slots on an ellipse around the central control. They are arranged by the host and mean nothing about
 * where people really sit. A person keeps their slot until the host moves them; updates never reorder anyone.
 */
export interface Size { w: number; h: number }
export interface Slot { angle: number; x: number; y: number } // angle in radians, clockwise from 3 o'clock (screen coordinates)
export interface OrbitLayout { cx: number; cy: number; rx: number; ry: number; bubble: number; slots: Slot[] }
export type SlotMap = Record<string, number>

export const MAX_SLOTS = 10
export const START_ANGLE = (-125 * Math.PI) / 180 // upper left: where the host's bubble goes

export const bubbleSizeFor = (w: number) => (w < 520 ? 64 : w < 900 ? 80 : 92)

/** The footprint of the central control (the wide start button / recording bar) for a stage this wide. */
export const controlSize = (w: number): Size => ({ w: w < 520 ? Math.max(200, Math.min(w - 32, 340)) : Math.min(560, Math.round(w * 0.56)), h: 64 })

const wrap = (a: number) => { const t = Math.PI * 2; return ((a % t) + t) % t }
const angleDiff = (a: number, b: number) => { const d = Math.abs(wrap(a) - wrap(b)); return Math.min(d, Math.PI * 2 - d) }

export function buildOrbit(area: Size): OrbitLayout {
  const bubble = bubbleSizeFor(area.w)
  const pad = 8
  const cx = area.w / 2, cy = area.h / 2
  const rx = area.w / 2 - bubble / 2 - pad
  const ry = area.h / 2 - bubble / 2 - pad
  const layout: OrbitLayout = { cx, cy, rx, ry, bubble, slots: [] }
  if (rx < bubble || ry < bubble * 0.6) return layout // too small to arrange anything: everyone goes to the overflow list

  const ctl = controlSize(area.w)
  const clear = (x: number, y: number) => // the bubble must not touch the control (with a margin)
    Math.abs(x - cx) > ctl.w / 2 + bubble / 2 + 10 || Math.abs(y - cy) > ctl.h / 2 + bubble / 2 + 14
  const picked: Slot[] = []
  const minDist = bubble * 1.14
  for (let deg = 0; deg < 360; deg += 2) {
    const angle = START_ANGLE + (deg * Math.PI) / 180
    const x = cx + rx * Math.cos(angle), y = cy + ry * Math.sin(angle)
    if (!clear(x, y)) continue
    if (picked.every((s) => Math.hypot(s.x - x, s.y - y) >= minDist)) picked.push({ angle, x, y })
    if (picked.length >= MAX_SLOTS) break
  }
  layout.slots = picked
  return layout
}

/** Which slot is nearest to a point (used when a drag ends). Compares angles around the ellipse, so it works from anywhere. */
export function nearestSlot(layout: OrbitLayout, x: number, y: number): number {
  if (layout.slots.length === 0) return -1
  const a = Math.atan2((y - layout.cy) / layout.ry, (x - layout.cx) / layout.rx)
  let best = 0, bestD = Infinity
  layout.slots.forEach((s, i) => { const d = angleDiff(s.angle, a); if (d < bestD) { bestD = d; best = i } })
  return best
}

/** Where a dragged bubble is drawn: the pointer, projected onto the orbit so it slides around the ring. */
export function projectToOrbit(layout: OrbitLayout, x: number, y: number) {
  const a = Math.atan2((y - layout.cy) / layout.ry, (x - layout.cx) / layout.rx)
  return { x: layout.cx + layout.rx * Math.cos(a), y: layout.cy + layout.ry * Math.sin(a) }
}

const circ = (i: number, j: number, n: number) => { const d = Math.abs(i - j); return Math.min(d, n - d) }

/**
 * Keep everyone where they are. Newcomers take the free slot farthest from everyone else, so the ring fills evenly.
 * People who no longer fit (fewer slots on a smaller screen) and anyone beyond the last slot go to `overflow`, in arrival order.
 */
export function reconcile(current: SlotMap, ids: string[], slotCount: number): { slots: SlotMap; overflow: string[] } {
  const slots: SlotMap = {}
  const used = new Set<number>()
  for (const id of ids) {
    const s = current[id]
    if (s !== undefined && s < slotCount && !used.has(s)) { slots[id] = s; used.add(s) }
  }
  const overflow: string[] = []
  for (const id of ids) {
    if (slots[id] !== undefined) continue
    let best = -1, bestScore = -1
    for (let i = 0; i < slotCount; i++) {
      if (used.has(i)) continue
      const score = used.size === 0 ? 0 : Math.min(...[...used].map((u) => circ(i, u, slotCount)))
      if (score > bestScore) { bestScore = score; best = i }
    }
    if (best === -1) overflow.push(id)
    else { slots[id] = best; used.add(best) }
  }
  return { slots, overflow }
}

/** Move someone to a slot. If it is taken, the two swap. Someone from the overflow list swaps into the ring and the other goes to overflow. */
export function moveTo(slots: SlotMap, id: string, target: number): SlotMap {
  const next = { ...slots }
  const from = slots[id]
  const occupant = Object.keys(slots).find((k) => k !== id && slots[k] === target)
  next[id] = target
  if (occupant) { if (from === undefined) delete next[occupant]; else next[occupant] = from }
  return next
}

/** Keyboard: one slot clockwise (+1) or counter-clockwise (-1). */
export function stepSlot(slots: SlotMap, id: string, dir: 1 | -1, slotCount: number): SlotMap {
  if (slotCount === 0 || slots[id] === undefined) return slots
  return moveTo(slots, id, (slots[id] + dir + slotCount) % slotCount)
}
