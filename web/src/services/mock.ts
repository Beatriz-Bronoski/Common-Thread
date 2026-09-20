import { generateCode, normalizeCode } from '../lib/code'
import { firstName } from '../lib/format'
import { LIMIT_MS, initialMeeting, reduceMeeting } from '../state/reducer'
import type { ConnectionState, MeetingEvent, MeetingState, Participant, Summary } from '../types'
import { SCENARIOS, type Say, type Scenario } from './scenarios'
import { ServiceError, type AuthUser, type EmailResult, type MeetingService } from './types'

const wordsOf = (t: string) => t.split(/\s+/).filter(Boolean)

export const buildMockSummary = (s: MeetingState, scenario: Scenario['id'] = 'standup'): Summary => SCENARIOS[scenario].summary(s)

export interface MockOptions {
  speed?: number
  limitMs?: number
  summaryDelayMs?: number
  scenario?: Scenario['id']
  startDelayMs?: number // how long "connecting" takes (an honest pending state to look at)
  failStart?: number // make the first N start attempts fail (demo and tests)
  failEnd?: number
  failSummary?: number // the first N summaries fail, then succeed on retry
  failEmail?: boolean
}

/** Demo-only controls for the prototype panel and tests. Not part of MeetingService. */
export interface DemoControls {
  signAttendeeIn(): void
  setConnection(state: ConnectionState): void
  setScenario(id: Scenario['id']): void
  scenario(): Scenario['id']
  state(): MeetingState
}
export const demoOf = (s: MeetingService): DemoControls | undefined => (s as MeetingService & { demo?: DemoControls }).demo

export function createMockService(opts: MockOptions = {}): MeetingService {
  const speed = opts.speed ?? 1
  const limitMs = opts.limitMs ?? LIMIT_MS
  let scenario = SCENARIOS[opts.scenario ?? 'standup']
  const listeners = new Set<(e: MeetingEvent) => void>()
  let state: MeetingState = initialMeeting()
  let timers: ReturnType<typeof setTimeout>[] = []
  let ticker: ReturnType<typeof setInterval> | null = null
  let failStart = opts.failStart ?? 0
  let failEnd = opts.failEnd ?? 0
  let failSummary = opts.failSummary ?? 0

  const emit = (e: MeetingEvent) => { state = reduceMeeting(state, e); listeners.forEach((l) => l(e)) }
  const later = (ms: number, fn: () => void) => { timers.push(setTimeout(fn, ms / speed)) }
  const upsert = (p: Participant) => emit({ type: 'participant.upsert', participant: p })
  const person = (id: string) => state.participants.find((p) => p.id === id)

  function speak(step: Say) {
    if (!person(step.who) && step.who !== 'host') {
      const c = scenario.cast[step.who]
      upsert({ id: step.who, name: null, label: c.label, language: step.lang, isHost: false, isMe: false, listening: false,
               needsSignIn: step.lang !== state.primaryLanguage, talkMs: 0 })
    }
    const words = wordsOf(step.text)
    words.forEach((_, i) => later(200 * (i + 1), () =>
      emit({ type: 'transcript.partial', participantId: step.who, text: words.slice(0, i + 1).join(' ') })))
    later(200 * words.length + 150, () => {
      const p = person(step.who)
      if (step.name && p) upsert({ ...p, name: step.name })
      emit({ type: 'transcript.final', line: { id: step.id, participantId: step.who, text: step.text, language: step.lang,
        translations: step.tr ?? {}, tMs: Date.now() - (state.startedAt ?? Date.now()) } })
      step.plan?.forEach((p) => {
        if (p.afterMs) later(p.afterMs, () => emit(p.event)) // afterMs is script time; later() scales it like everything else
        else emit(p.event)
      })
    })
  }

  function begin(id: string) {
    emit({ type: 'meeting.phase', phase: 'live', startedAt: Date.now() })
    scenario.script.forEach((step) => later(step.at, () => speak(step)))
    later(scenario.signIn.at, () => { const p = person(scenario.signIn.who); if (p) upsert({ ...p, listening: true, needsSignIn: false }) })
    let t = 0
    ticker = setInterval(() => {
      t += 1
      const speaking = state.speakingId != null
      const lvl = speaking ? 0.35 + 0.55 * Math.abs(Math.sin(t * 0.9) * Math.cos(t * 0.37)) : 0.04 + 0.03 * Math.abs(Math.sin(t * 0.3))
      emit({ type: 'audio.level', level: Math.round(lvl * 100) / 100 })
    }, 90 / speed)
    timers.push(setTimeout(() => { void service.endMeeting(id) }, limitMs / speed))
  }

  function stopTimers() { timers.forEach(clearTimeout); timers = []; if (ticker) clearInterval(ticker); ticker = null }
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms / speed))
  const makeSummary = () => {
    if (failSummary > 0) { failSummary -= 1; emit({ type: 'summary.failed', message: "The summary couldn't be written this time." }); return }
    emit({ type: 'summary.ready', summary: scenario.summary(state) })
  }
  const hostPerson = (isMe: boolean): Participant => ({ id: 'host', name: 'Yash', label: 'Host', language: 'en', isHost: true, isMe, listening: true, needsSignIn: false, talkMs: 0 })

  const service: MeetingService = {
    capabilities: { audio: 'simulated', plan: 'demo', auth: 'demo' },
    async signInWithGoogle(): Promise<AuthUser> {
      await sleep(400)
      return { id: 'user_demo', email: 'yash@example.com', name: 'Yash' } // demo: no Google account is involved
    },
    async createMeeting(user) {
      const code = generateCode()
      const joinUrl = `${location.origin}${location.pathname}?join=${code}`
      state = { ...initialMeeting(), meetingId: 'm_demo', code, joinUrl, limitMs, participants: [{ ...hostPerson(true), name: user.name }] }
      return { meetingId: 'm_demo', code, joinUrl }
    },
    async joinMeeting({ code, email, language }) {
      await sleep(300)
      const c = normalizeCode(code)
      const isNew = state.code !== c
      if (isNew) {
        // Demo convenience: a code nobody created starts a demo meeting that is already in progress.
        stopTimers()
        state = { ...initialMeeting(), meetingId: 'm_demo', code: c, joinUrl: `${location.origin}${location.pathname}?join=${c}`, limitMs, participants: [hostPerson(false)] }
      }
      upsert({ id: 'me', name: firstName(email), label: 'You', language, isHost: false, isMe: true, listening: true, needsSignIn: false, talkMs: 0 })
      if (isNew) begin('m_demo')
      return { meetingId: 'm_demo', phase: state.phase }
    },
    subscribe(_id, onEvent) {
      listeners.add(onEvent)
      onEvent({ type: 'snapshot', state })
      return () => { listeners.delete(onEvent) }
    },
    async startMeeting(id, _consent) {
      if ((opts.startDelayMs ?? 700) > 0) await sleep(opts.startDelayMs ?? 700)
      if (failStart > 0) { failStart -= 1; throw new ServiceError("Couldn't start recording. Check your microphone and connection, then try again.") }
      if (state.phase === 'lobby') begin(id)
    },
    async endMeeting(_id) {
      if (failEnd > 0) { failEnd -= 1; throw new ServiceError("Couldn't end the meeting. Try again.") }
      if (state.phase === 'ended') return
      stopTimers()
      emit({ type: 'meeting.phase', phase: 'ended' })
      timers.push(setTimeout(makeSummary, (opts.summaryDelayMs ?? 1800) / speed))
    },
    async removeParticipant(_id, pid) { emit({ type: 'participant.remove', id: pid }) },
    async dismissPlanItem(_id, itemId) { emit({ type: 'plan.remove', id: itemId }) },
    async retrySummary() { emit({ type: 'summary.pending' }); timers.push(setTimeout(makeSummary, (opts.summaryDelayMs ?? 1800) / speed)) },
    async reconnect() { emit({ type: 'connection', state: 'reconnecting' }); await sleep(600); emit({ type: 'connection', state: 'connected' }) },
    async emailReport(): Promise<EmailResult> {
      await sleep(700)
      if (opts.failEmail) throw new ServiceError("The email service didn't respond. Nothing was sent.")
      const host = state.participants.some((p) => p.isMe && p.isHost)
      const n = state.participants.filter((p) => p.talkMs > 0 || p.isHost).length
      return { scope: host ? 'everyone' : 'self', sent: host ? n : 1, skipped: 0, simulated: true }
    },
    // No setListenMuted: the demo plays no translated audio, so a mute switch would change nothing. The UI says so.
  }
  const demo: DemoControls = {
    signAttendeeIn: () => { const p = person(scenario.signIn.who); if (p) upsert({ ...p, listening: true, needsSignIn: false }) },
    setConnection: (c) => emit({ type: 'connection', state: c }),
    setScenario: (id) => { if (state.phase === 'lobby') scenario = SCENARIOS[id] },
    scenario: () => scenario.id,
    state: () => state,
  }
  ;(service as MeetingService & { demo: DemoControls }).demo = demo
  return service
}
