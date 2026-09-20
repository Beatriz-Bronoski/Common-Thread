import { describe, expect, it, vi } from 'vitest'
import { codeFromText, formatCode, generateCode, isEmail, isValidCode, normalizeCode } from '../src/lib/code'
import { mmss } from '../src/lib/format'
import { buildReportMarkdown } from '../src/lib/report'
import { createMockService, buildMockSummary } from '../src/services/mock'
import { initialMeeting, reduceMeeting } from '../src/state/reducer'
import type { MeetingEvent, MeetingState, Participant } from '../src/types'

const P = (id: string, extra: Partial<Participant> = {}): Participant => ({
  id, name: null, label: id.toUpperCase(), language: 'en', isHost: false, isMe: false, listening: false, needsSignIn: false, talkMs: 0, ...extra })
const run = (events: MeetingEvent[], s: MeetingState = initialMeeting()) => events.reduce(reduceMeeting, s)

describe('reducer: captions and notices', () => {
  it('attaches a written translation to the right line and keeps the others', () => {
    const line = (id: string) => ({ id, participantId: 'p', text: id, language: 'es' as const, translations: {}, tMs: 0 })
    const s = run([{ type: 'transcript.final', line: line('a') }, { type: 'transcript.final', line: line('b') },
                   { type: 'transcript.translation', lineId: 'b', language: 'en', text: 'B in English' }])
    expect(s.lines.map((l) => l.translations)).toEqual([{}, { en: 'B in English' }])
  })
  it('shows a notice, and an error from the engine shows the same way; null clears it', () => {
    let s = run([{ type: 'notice', text: 'Transcription is interrupted.' }])
    expect(s.notice).toBe('Transcription is interrupted.')
    s = run([{ type: 'error', message: 'Confirm everyone agrees.' }], s)
    expect(s.notice).toBe('Confirm everyone agrees.')
    expect(run([{ type: 'notice', text: null }], s).notice).toBeNull()
  })
  it('a snapshot from the engine fills anything it does not send', () => {
    const { notice, ...partial } = initialMeeting()
    const s = run([{ type: 'snapshot', state: partial as MeetingState }])
    expect(s.notice).toBeNull()
  })
})

describe('meeting reducer', () => {
  it('adds and updates people without losing their talk time', () => {
    let s = run([{ type: 'participant.upsert', participant: P('p1') }])
    s = run([{ type: 'transcript.final', line: { id: 'l1', participantId: 'p1', text: 'one two three four five six', language: 'en', translations: {}, tMs: 1000 } }], s)
    const before = s.participants[0].talkMs
    expect(before).toBeGreaterThan(0)
    s = run([{ type: 'participant.upsert', participant: P('p1', { name: 'Lily' }) }], s)
    expect(s.participants).toHaveLength(1)
    expect(s.participants[0]).toMatchObject({ name: 'Lily', talkMs: before })
  })

  it('shows a partial line while someone speaks and replaces it with the final line', () => {
    let s = run([{ type: 'participant.upsert', participant: P('p1') }, { type: 'transcript.partial', participantId: 'p1', text: 'hey I' }])
    expect(s.partial?.text).toBe('hey I')
    expect(s.speakingId).toBe('p1')
    s = run([{ type: 'transcript.final', line: { id: 'l1', participantId: 'p1', text: 'hey I am here', language: 'en', translations: {}, tMs: 0 } }], s)
    expect(s.partial).toBeNull()
    expect(s.speakingId).toBeNull()
    expect(s.lines).toHaveLength(1)
  })

  it('removes a person along with anything tied to them speaking', () => {
    const s = run([{ type: 'participant.upsert', participant: P('p1') }, { type: 'transcript.partial', participantId: 'p1', text: 'hi' }, { type: 'participant.remove', id: 'p1' }])
    expect(s.participants).toHaveLength(0)
    expect(s.partial).toBeNull()
    expect(s.speakingId).toBeNull()
  })

  it('clears the live state when the meeting ends', () => {
    const s = run([{ type: 'transcript.partial', participantId: 'x', text: 'hi' }, { type: 'audio.level', level: 0.7 }, { type: 'meeting.phase', phase: 'ended' }])
    expect(s).toMatchObject({ phase: 'ended', partial: null, speakingId: null, level: 0 })
  })
})

describe('codes and formats', () => {
  it('generates codes people can read aloud and normalizes typing', () => {
    for (let i = 0; i < 50; i++) expect(generateCode()).toMatch(/^[A-HJ-NP-Z2-9]{6}$/)
    expect(formatCode('k7px42')).toBe('K7P-X42')
    expect(normalizeCode(' k7p-x42 ')).toBe('K7PX42')
    expect(isValidCode('K7P')).toBe(false)
  })
  it('reads a code out of a scanned join link or plain text', () => {
    expect(codeFromText('https://app.test/?join=K7PX42')).toBe('K7PX42')
    expect(codeFromText('k7p-x42')).toBe('K7PX42')
    expect(codeFromText('https://example.com/?x=1')).toBeNull()
  })
  it('validates emails and formats time', () => {
    expect(isEmail('lily@example.com')).toBe(true)
    expect(isEmail('lily@')).toBe(false)
    expect(mmss(30 * 60 * 1000)).toBe('30:00')
    expect(mmss(65_400)).toBe('01:05')
  })
})

describe('mock meeting service', () => {
  it('plays the scripted meeting: names appear as people introduce themselves, then the Spanish speaker signs in', async () => {
    vi.useFakeTimers()
    const service = createMockService({ speed: 50, summaryDelayMs: 100, startDelayMs: 0 })
    const user = await Promise.all([service.signInWithGoogle(), vi.advanceTimersByTimeAsync(50)]).then(([u]) => u)
    const m = await service.createMeeting(user)
    let state = initialMeeting()
    service.subscribe(m.meetingId, (e) => { state = reduceMeeting(state, e) })
    await service.startMeeting(m.meetingId, true)
    await vi.advanceTimersByTimeAsync(300)                                  // ~15 s of meeting time
    const carlos = state.participants.find((p) => p.language === 'es')!
    expect(state.participants.map((p) => p.name)).toEqual(expect.arrayContaining(['Yash', 'Lily', 'Emily', 'Sam', 'Carlos']))
    expect(carlos.needsSignIn).toBe(true)                                   // has to join with the code
    await vi.advanceTimersByTimeAsync(400)
    expect(state.participants.find((p) => p.id === 'p4')).toMatchObject({ needsSignIn: false, listening: true })
    expect(state.lines.length).toBe(7)
    expect(state.lines.find((l) => l.language === 'es')!.translations.en).toBeTruthy()
    await service.endMeeting(m.meetingId)
    await vi.advanceTimersByTimeAsync(200)
    expect(state.phase).toBe('ended')
    expect(state.summary?.actions).toHaveLength(4)
    vi.useRealTimers()
  })
})

describe('report file', () => {
  it('lists what was decided and says so when something was not discussed', () => {
    const s = { ...initialMeeting(), startedAt: 0, participants: [P('host', { name: 'Yash', isHost: true }), P('p1', { name: 'Lily', talkMs: 4000 })],
      lines: [{ id: 'l1', participantId: 'p1', text: 'I can take the captions UI.', language: 'en' as const, translations: {}, tMs: 0 }] }
    const md = buildReportMarkdown(buildMockSummary(s), 'Lily')
    expect(md).toContain('## Decisions')
    expect(md).toContain('Ship the dashboard first.')
    expect(md).toContain('Deadline: Not discussed.')
    expect(md).toContain('Prepared for Lily.')
    expect(md).toContain('Check anything important.')
  })
})
