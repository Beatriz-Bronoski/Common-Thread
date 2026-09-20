import { fireEvent, render, screen, within } from '@testing-library/react'
import { readdirSync, readFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PlanPanel } from '../src/components/PlanPanel'
import { createMockService } from '../src/services/mock'
import { initialMeeting, reduceMeeting } from '../src/state/reducer'
import type { MeetingEvent, PlanItem, PlanState, TranscriptLine } from '../src/types'
import { P, mountApp, tick } from './support'

beforeEach(() => { vi.useFakeTimers(); history.replaceState({}, '', '/'); (Element.prototype as any).scrollIntoView = vi.fn(); (Element.prototype as any).scrollTo = vi.fn() })
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks() })

const item = (over: Partial<PlanItem> = {}): PlanItem => ({ id: 'x', kind: 'time', title: 'Dinner at 6 PM', status: 'proposed', evidence: [], ...over })

describe('plan events (the typed boundary Muse Spark will use later)', () => {
  it('replaces an item by id as it moves from proposed to check to confirmed, and can remove it', () => {
    let s = initialMeeting()
    for (const status of ['proposed', 'check', 'confirmed'] as const) s = reduceMeeting(s, { type: 'plan.upsert', source: 'demo', item: item({ status }) })
    expect(s.plan.items).toHaveLength(1); expect(s.plan.items[0].status).toBe('confirmed'); expect(s.plan.source).toBe('demo')
    s = reduceMeeting(s, { type: 'plan.constraint', source: 'demo', constraint: { id: 'c', participantId: 'a', text: 'Ana can only arrive after 7 PM', evidence: [] } })
    expect(s.plan.constraints).toHaveLength(1)
    s = reduceMeeting(s, { type: 'plan.remove', id: 'x' })
    expect(s.plan.items).toEqual([])
  })
})

describe('the scripted dinner scenario (mock data)', () => {
  async function run() {
    const service = createMockService({ speed: 40, scenario: 'dinner', startDelayMs: 0 })
    const events: MeetingEvent[] = []
    await service.createMeeting({ id: 'u', email: 'y@x.com', name: 'Yash' })
    service.subscribe('m_demo', (e) => events.push(e))
    await service.startMeeting('m_demo', true)
    await vi.advanceTimersByTimeAsync(1500)
    const finals = events.filter((e): e is Extract<MeetingEvent, { type: 'transcript.final' }> => e.type === 'transcript.final').map((e) => e.line)
    const plan = events.filter((e) => e.type.startsWith('plan.'))
    return { events, finals, plan }
  }

  it('surfaces the 6 PM mismatch as a question, and confirms 7:30 only after everyone said yes out loud', async () => {
    const { events, finals, plan } = await run()
    const items = plan.filter((e): e is Extract<MeetingEvent, { type: 'plan.upsert' }> => e.type === 'plan.upsert').map((e) => e.item)
    expect(items.map((i) => i.status)).toEqual(['proposed', 'check', 'confirmed'])
    expect(items[1].detail).toBe('Does 6 PM work for everyone? Ana mentioned she can only arrive after 7.')
    expect(items[2].title).toBe('Dinner at 7:30')
    const confirmedAt = events.findIndex((e) => e.type === 'plan.upsert' && e.item.status === 'confirmed')
    const said = (id: string) => events.findIndex((e) => e.type === 'transcript.final' && e.line.id === id)
    for (const yes of ['d5', 'd6', 'd7']) expect(said(yes)).toBeLessThan(confirmedAt)              // nothing is confirmed before each person spoke
    const backers = new Set(items[2].evidence.map((e) => finals.find((l) => l.id === e.lineId)!.participantId))
    expect(backers).toEqual(new Set(['p1', 'p2', 'p3', 'host']))                                    // Ana, Ben and Maya each said it themselves
    expect(events.findIndex((e) => e.type === 'plan.upsert' && e.item.status === 'check')).toBeLessThan(said('d5')) // the check came first; the plan did not change on its own
  })

  it('never cites a line that does not exist, or quotes words nobody said', async () => {
    const { finals, plan } = await run()
    const refs = plan.flatMap((e) => e.type === 'plan.upsert' ? e.item.evidence : e.type === 'plan.constraint' ? e.constraint.evidence : [])
    expect(refs.length).toBeGreaterThan(5)
    for (const r of refs) {
      const line = finals.find((l) => l.id === r.lineId)
      expect(line, `line ${r.lineId}`).toBeTruthy()
      if (r.quote) expect(line!.text.toLowerCase()).toContain(r.quote.toLowerCase())
    }
  })
})

describe('shared plan panel', () => {
  const lines: TranscriptLine[] = [{ id: 'l1', participantId: 'a', text: 'Eu só consigo chegar depois das 19h.', language: 'pt', translations: {}, tMs: 1000 }]
  const plan: PlanState = { source: 'demo', constraints: [{ id: 'c1', participantId: 'a', text: 'Ana can only arrive after 7 PM', evidence: [{ lineId: 'l1', quote: 'depois das 19h' }] }],
    items: [item({ id: 'p', title: 'Lunch at noon', status: 'proposed', evidence: [{ lineId: 'ghost' }] }),
            item({ id: 'k', status: 'check', detail: 'Does 6 PM work for everyone?', evidence: [{ lineId: 'l1', quote: 'depois das 19h' }], relatedConstraintIds: ['c1'] }),
            item({ id: 'z', title: 'Dinner at 7:30', status: 'confirmed', evidence: [{ lineId: 'l1' }] })] }
  const people = [P('a', { name: 'Ana', language: 'pt' })]
  const mount = (over = {}) => {
    const props = { plan, lines, participants: people, onViewStatement: vi.fn(), onDismiss: vi.fn(), ...over }
    render(<PlanPanel {...props} />); return props
  }

  it('starts collapsed and small, and expands on request', () => {
    mount()
    const toggle = screen.getByRole('button', { name: /shared plan/i })
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryByText('Check together')).toBeNull()
    expect(toggle.textContent).toContain('1 to check')
    fireEvent.click(toggle)
    expect(toggle.getAttribute('aria-expanded')).toBe('true')
    fireEvent.click(toggle)
    expect(screen.queryByText('Check together')).toBeNull()
  })

  it('groups items as Proposed, Check together, Confirmed, and says plainly that it is demo data', () => {
    mount()
    fireEvent.click(screen.getByRole('button', { name: /shared plan/i }))
    const heads = screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent)
    expect(heads).toEqual(['Proposed', 'Check together', 'Confirmed'])
    expect(screen.getByText('Dinner at 7:30 — confirmed')).toBeTruthy()
    expect(screen.getByText('Demo data')).toBeTruthy()
    expect(screen.getByText(/no ai analysis is running/i)).toBeTruthy()
    expect(screen.getByText('Constraint: Ana can only arrive after 7 PM')).toBeTruthy()
  })

  it('links only to statements that exist, and dismisses only on request', () => {
    const props = mount()
    fireEvent.click(screen.getByRole('button', { name: /shared plan/i }))
    const proposed = screen.getByText('Lunch at noon').closest('li')!
    expect(within(proposed).queryByRole('button', { name: /view statement/i })).toBeNull()         // its only evidence points at a missing line
    fireEvent.click(screen.getAllByRole('button', { name: /view statement from ana/i })[0])   // the check card and the confirmed card both cite her
    expect(props.onViewStatement).toHaveBeenCalledWith('l1')
    expect(props.onDismiss).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }))
    expect(props.onDismiss).toHaveBeenCalledWith('k')
    expect(screen.getAllByRole('button', { name: 'Dismiss' })).toHaveLength(1)                     // only "check" cards offer it
  })

  it('labels AI-suggested plans differently from demo data', () => {
    mount({ plan: { ...plan, source: 'ai' } })
    fireEvent.click(screen.getByRole('button', { name: /shared plan/i }))
    expect(screen.getByText('AI-suggested')).toBeTruthy(); expect(screen.queryByText('Demo data')).toBeNull()
  })
})

describe('shared plan on the host stage', () => {
  const btn = (n: RegExp | string) => screen.getByRole('button', { name: n })
  async function host(opts = {}) {
    const service = createMockService({ speed: 40, scenario: 'dinner', startDelayMs: 0, summaryDelayMs: 4000, ...opts })
    mountApp(service)
    if (screen.queryByRole('button', { name: 'Yes' })) fireEvent.click(screen.getByRole('button', { name: 'Yes' }))
    fireEvent.click(btn(/sign in with google/i)); await tick(800)
    fireEvent.click(screen.getByLabelText(/recorded, transcribed and translated/i)); fireEvent.click(btn(/start meeting/i))
    return service
  }

  it('shows the mismatch card with its statements, then the confirmed plan only after the explicit yeses', async () => {
    await host()
    expect(btn(/shared plan/i).getAttribute('aria-expanded')).toBe('false')                       // secondary and collapsed
    await tick(450)
    expect(btn(/shared plan/i).textContent).toMatch(/1 to check/)
    fireEvent.click(btn(/shared plan/i))
    expect(screen.getByText('Does 6 PM work for everyone? Ana mentioned she can only arrive after 7.')).toBeTruthy()
    fireEvent.click(btn(/view statement from ana/i))
    const dlg = screen.getByRole('dialog', { name: 'Live transcript' })
    expect(dlg.querySelector('[data-line="d2"]')!.className).toMatch(/flash/)                     // the passage she said, highlighted
    fireEvent.keyDown(document, { key: 'Escape' })

    await tick(220)                                                                                // Maya and Ana have agreed, Ben has not spoken yet
    expect(screen.queryByText(/confirmed/i)).toBeNull()
    expect(screen.getByText('Check together')).toBeTruthy()
    await tick(500)
    expect(screen.getByText('Dinner at 7:30 — confirmed')).toBeTruthy()
    expect(screen.queryByText('Check together')).toBeNull()
  })

  it('dismisses a card through the service and leaves the rest alone', async () => {
    const service = await host()
    const dismiss = vi.spyOn(service, 'dismissPlanItem')
    await tick(450)
    fireEvent.click(btn(/shared plan/i))
    fireEvent.click(btn('Dismiss')); await tick(10)
    expect(dismiss).toHaveBeenCalledWith('m_demo', 'dinner-time')
    expect(screen.queryByText(/does 6 pm work/i)).toBeNull()
  })
})

describe('the scenario lives in data, not in components', () => {
  it('has no dinner, names or times in any UI file', () => {
    const files = ['components', 'screens', 'state'].flatMap((d) => {
      const dir = `${process.cwd()}/src/${d}/`
      return readdirSync(dir).filter((f) => /\.tsx?$/.test(f) && f !== 'DemoPanel.tsx').map((f) => [f, readFileSync(dir + f, 'utf8')] as const)
    })
    for (const [name, src] of files) expect(src, name).not.toMatch(/dinner|7:30|6 PM|\bAna\b|\bBen\b|\bMaya\b/i)
  })
})
