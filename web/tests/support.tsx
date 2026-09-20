import { act, render } from '@testing-library/react'
import { vi } from 'vitest'
import App from '../src/App'
import { initialMeeting } from '../src/state/reducer'
import { AppProvider } from '../src/state/app'
import type { Capabilities, EmailResult, MeetingService } from '../src/services/types'
import type { MeetingEvent, MeetingState, Participant } from '../src/types'

export const P = (id: string, extra: Partial<Participant> = {}): Participant => ({
  id, name: null, label: id.toUpperCase(), language: 'en', isHost: false, isMe: false, listening: false, needsSignIn: false, talkMs: 0, ...extra })

export const state = (over: Partial<MeetingState> = {}): MeetingState => ({
  ...initialMeeting(), meetingId: 'm1', code: 'K7PX42', joinUrl: 'https://app.test/?join=K7PX42',
  participants: [P('host', { name: 'Yash', label: 'Host', isHost: true, isMe: true, listening: true })], ...over })

/** A service you drive by hand: call emit() to send the UI any event, and read the vi.fn()s to see what the UI asked for. */
export function makeService(over: Partial<MeetingService> = {}, caps: Partial<Capabilities> = {}, initial: Partial<MeetingState> = {}) {
  let cb: (e: MeetingEvent) => void = () => {}
  const fns = {
    startMeeting: vi.fn(async () => {}), endMeeting: vi.fn(async () => {}), removeParticipant: vi.fn(async () => {}),
    dismissPlanItem: vi.fn(async () => {}), emailReport: vi.fn(async (): Promise<EmailResult> => ({ scope: 'self', sent: 1, skipped: 0 })),
    signInWithGoogle: vi.fn(async () => ({ id: 'u', email: 'host@x.com', name: 'Yash' })),
    joinMeeting: vi.fn(async () => ({ meetingId: 'm1', phase: 'live' as const })),
  }
  const service: MeetingService = {
    capabilities: { audio: 'simulated', plan: 'demo', auth: 'demo', ...caps },
    createMeeting: async () => ({ meetingId: 'm1', code: 'K7PX42', joinUrl: 'https://app.test/?join=K7PX42' }),
    subscribe: (_id, onEvent) => { cb = onEvent; onEvent({ type: 'snapshot', state: state(initial) }); return () => {} },
    ...fns, ...over,
  }
  return { service, fns, emit: (e: MeetingEvent) => act(() => cb(e)) }
}

export const mountApp = (service: MeetingService, props: { endTransitionMs?: number; summaryTimeoutMs?: number } = {}) =>
  render(<AppProvider service={service} minLoadingMs={0} endTransitionMs={0} {...props}><App /></AppProvider>)

/** Lets timers and promises run for `ms` of fake time. */
export const tick = (ms = 0) => act(async () => { await vi.advanceTimersByTimeAsync(ms) })

export function reduceMotion(on: boolean) {
  const orig = window.matchMedia
  window.matchMedia = ((q: string) => ({ matches: on && q.includes('prefers-reduced-motion'), media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, onchange: null, dispatchEvent: () => false })) as any
  return () => { window.matchMedia = orig }
}
