import type { Lang } from './lib/lang'

export type Phase = 'lobby' | 'live' | 'ended'
export type ConnectionState = 'connected' | 'reconnecting' | 'lost'
/** What the listener's audio connection reports (the engine's /listen socket). */
export type AudioState = 'unknown' | 'waiting' | 'connecting' | 'ok' | 'degraded' | 'down' | 'original' | 'unavailable'

export interface Participant {
  id: string
  name: string | null // null until they introduce themselves ("Hi, I'm Lily")
  label: string // "P1" until named, "Host" for the host, "You" for the signed-in attendee
  language: Lang
  isHost: boolean
  isMe: boolean
  listening: boolean // signed in with the code and hearing translated audio
  needsSignIn: boolean // speaks a different language and has not joined with the code yet
  talkMs: number
}

export interface TranscriptLine {
  id: string
  participantId: string
  text: string
  language: Lang
  translations: Partial<Record<Lang, string>>
  tMs: number // ms since the meeting started
}

// ---------- Shared plan (times and availability). Items always point at the transcript lines that support them.
export type PlanStatus = 'proposed' | 'check' | 'confirmed'
export type PlanSource = 'demo' | 'ai' // 'demo' = scripted mock data. 'ai' is reserved for real Muse Spark output; nothing sends it yet.
export interface EvidenceRef { lineId: string; quote?: string } // quote, when present, must be a word-for-word excerpt of that line
export interface PlanConstraint { id: string; participantId: string; text: string; evidence: EvidenceRef[] }
export interface PlanItem {
  id: string
  kind: 'time' | 'availability'
  title: string
  detail?: string // for "check": what does not fit, in one sentence
  status: PlanStatus
  evidence: EvidenceRef[]
  relatedConstraintIds?: string[]
}
export interface PlanState { source: PlanSource | null; items: PlanItem[]; constraints: PlanConstraint[] }
export type PlanEvent =
  | { type: 'plan.constraint'; constraint: PlanConstraint; source: PlanSource }
  | { type: 'plan.upsert'; item: PlanItem; source: PlanSource }
  | { type: 'plan.remove'; id: string }

export interface Summary {
  title: string
  startedAt: number
  durationMs: number
  participants: { id: string; name: string; language: Lang; talkMs: number; contributions: number; points: string[] }[]
  // `evidence` = ids of transcript lines. Present only when the source really provided them.
  decisions: { text: string; by: string; evidence?: string[] }[]
  actions: { text: string; owner: string; deadline: string | null; evidence?: string[] }[]
  openQuestions: { text: string; evidence?: string[] }[]
  flagged: { text: string; note: string; evidence?: string[] }[]
}

export interface MeetingState {
  meetingId: string | null
  code: string | null
  joinUrl: string | null
  phase: Phase
  startedAt: number | null
  limitMs: number
  primaryLanguage: Lang
  participants: Participant[]
  lines: TranscriptLine[]
  partial: { participantId: string; text: string } | null
  level: number // 0..1 room audio level
  speakingId: string | null
  summary: Summary | null
  summaryFailed: string | null // set when the summary could not be produced
  notice: string | null // something the room should know ("Transcription is interrupted")
  noticeError: boolean // the notice is the answer to a failed action
  connection: ConnectionState
  audio: AudioState
  plan: PlanState
}

// Same shape as the events the engine sends (see backend/engine/meeting.py).
export type MeetingEvent =
  | { type: 'snapshot'; state: MeetingState }
  | { type: 'meeting.phase'; phase: Phase; startedAt?: number }
  | { type: 'participant.upsert'; participant: Participant }
  | { type: 'participant.remove'; id: string }
  | { type: 'transcript.partial'; participantId: string; text: string }
  | { type: 'transcript.final'; line: TranscriptLine }
  | { type: 'transcript.translation'; lineId: string; language: Lang; text: string }
  | { type: 'audio.level'; level: number }
  | { type: 'audio.status'; state: AudioState }
  | { type: 'connection'; state: ConnectionState }
  | { type: 'notice'; text: string | null }
  | { type: 'error'; message: string }
  | { type: 'summary.pending' }
  | { type: 'summary.ready'; summary: Summary }
  | { type: 'summary.failed'; message: string }
  | PlanEvent
