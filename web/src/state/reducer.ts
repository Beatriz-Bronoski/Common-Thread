import type { MeetingEvent, MeetingState } from '../types'

export const LIMIT_MS = 30 * 60 * 1000

export const initialMeeting = (): MeetingState => ({
  meetingId: null, code: null, joinUrl: null, phase: 'lobby', startedAt: null, limitMs: LIMIT_MS,
  primaryLanguage: 'en', participants: [], lines: [], partial: null, level: 0, speakingId: null, summary: null, summaryFailed: null,
  notice: null, noticeError: false, connection: 'connected', audio: 'unknown', plan: { source: null, items: [], constraints: [] },
})

/** Rough speaking time for a finished line (the real engine reports turn timings). */
export const estimateTalkMs = (text: string) => Math.max(1200, text.trim().split(/\s+/).length * 380)

const upsertBy = <T extends { id: string }>(list: T[], item: T): T[] => {
  const i = list.findIndex((x) => x.id === item.id)
  if (i === -1) return [...list, item]
  const next = list.slice()
  next[i] = item
  return next
}

export function reduceMeeting(s: MeetingState, e: MeetingEvent): MeetingState {
  switch (e.type) {
    case 'snapshot':
      return { ...initialMeeting(), ...e.state, plan: { ...initialMeeting().plan, ...(e.state.plan ?? {}) } }
    case 'meeting.phase':
      return { ...s, phase: e.phase, startedAt: e.startedAt ?? s.startedAt, speakingId: e.phase === 'ended' ? null : s.speakingId,
               partial: e.phase === 'ended' ? null : s.partial, level: e.phase === 'ended' ? 0 : s.level,
               notice: s.noticeError ? null : s.notice, noticeError: false }
    case 'participant.upsert': {
      const i = s.participants.findIndex((p) => p.id === e.participant.id)
      if (i === -1) return { ...s, participants: [...s.participants, e.participant] }
      const next = s.participants.slice()
      next[i] = { ...next[i], ...e.participant, talkMs: e.participant.talkMs || next[i].talkMs }
      return { ...s, participants: next }
    }
    case 'participant.remove':
      return { ...s, participants: s.participants.filter((p) => p.id !== e.id),
               speakingId: s.speakingId === e.id ? null : s.speakingId,
               partial: s.partial?.participantId === e.id ? null : s.partial }
    case 'transcript.partial':
      return { ...s, partial: { participantId: e.participantId, text: e.text }, speakingId: e.participantId }
    case 'transcript.final':
      return {
        ...s,
        lines: [...s.lines, e.line],
        partial: s.partial?.participantId === e.line.participantId || s.partial?.participantId === 'unknown' ? null : s.partial,
        speakingId: s.speakingId === e.line.participantId || s.speakingId === 'unknown' ? null : s.speakingId,
        participants: s.participants.map((p) => p.id === e.line.participantId ? { ...p, talkMs: p.talkMs + estimateTalkMs(e.line.text) } : p),
      }
    case 'transcript.translation':
      return { ...s, lines: s.lines.map((l) => l.id === e.lineId ? { ...l, translations: { ...l.translations, [e.language]: e.text } } : l) }
    case 'audio.level':
      return s.level === e.level ? s : { ...s, level: e.level }
    case 'audio.status':
      return { ...s, audio: e.state }
    case 'connection':
      return { ...s, connection: e.state }
    case 'notice':
      return { ...s, notice: e.text, noticeError: false }
    case 'error':
      return { ...s, notice: e.message, noticeError: true }
    case 'summary.pending':
      return { ...s, summaryFailed: null }
    case 'summary.ready':
      return { ...s, summary: e.summary, summaryFailed: null }
    case 'summary.failed':
      return { ...s, summaryFailed: e.message }
    case 'plan.constraint':
      return { ...s, plan: { ...s.plan, source: e.source, constraints: upsertBy(s.plan.constraints, e.constraint) } }
    case 'plan.upsert':
      return { ...s, plan: { ...s.plan, source: e.source, items: upsertBy(s.plan.items, e.item) } }
    case 'plan.remove':
      return { ...s, plan: { ...s.plan, items: s.plan.items.filter((i) => i.id !== e.id) } }
  }
}
