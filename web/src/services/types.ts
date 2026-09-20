import type { Lang } from '../lib/lang'
import type { MeetingEvent, Phase } from '../types'

export interface AuthUser { id: string; email: string; name: string }

/** An error whose message is fit to show to a person ("That code didn't match a meeting."). */
export class ServiceError extends Error {}

/** What the backend confirmed about an email request. The UI only claims what this says. */
export interface EmailResult {
  scope: 'self' | 'everyone' | 'partial' // 'everyone' only when nobody was skipped
  sent: number
  skipped: number
  simulated?: boolean // the demo service: nothing was really sent
}

/** What this service really does, so the UI never claims more (a muted switch that changes no sound, AI that is a script). */
export interface Capabilities {
  audio: 'real' | 'simulated' // is translated speech actually played in this browser?
  plan: 'none' | 'demo' | 'ai' // where shared-plan events come from
  auth: 'google' | 'demo'
}

/**
 * Everything the UI needs from the outside world. `createMockService()` runs a scripted demo with timers;
 * `createRealService()` talks to Supabase (sign-in) and the engine (meetings, audio, events).
 * Status of each feature (mocked or connected): docs/UI_STATUS.md.
 */
export interface MeetingService {
  exportMeeting?(meetingId: string): Promise<any>
  generateReport?(meetingId: string, input: { template: string; language: string; text?: string; file?: { name: string; data: string } }): Promise<{ id: string; markdown: string; verification: { status: string }; emailReady: boolean }>
  sendGeneratedReport?(meetingId: string, reportId: string): Promise<{ sent: boolean; recipient: string }>
  readonly capabilities: Capabilities
  signInWithGoogle(): Promise<AuthUser>
  createMeeting(user: AuthUser): Promise<{ meetingId: string; code: string; joinUrl: string }>
  joinMeeting(input: { code: string; email: string; language: Lang }): Promise<{ meetingId: string; phase: Phase }>
  subscribe(meetingId: string, onEvent: (e: MeetingEvent) => void): () => void
  startMeeting(meetingId: string, consent: boolean): Promise<void>
  endMeeting(meetingId: string): Promise<void>
  renameParticipant?(meetingId: string, participantId: string, name: string): Promise<void>
  removeParticipant(meetingId: string, participantId: string): Promise<void>
  emailReport(meetingId: string, email: string): Promise<EmailResult>
  /** Someone decided a shared-plan card does not need attention. The plan never changes on its own. */
  dismissPlanItem?(meetingId: string, itemId: string): Promise<void>
  /** Ask again for the summary after a failure. */
  retrySummary?(meetingId: string): Promise<void>
  /** Reopen the live connection after it was lost. */
  reconnect?(meetingId: string): Promise<void>
  /** Real service only: after Google sends the host back to the page, carry on to the meeting without another click. */
  resumeHostSignIn?(): Promise<boolean>
  /** Mute or unmute the translated audio for this listener (only present when it really controls playback). */
  setListenMuted?(muted: boolean): void
  /** Browsers start audio only after a tap, so a tap on "Test my headphones" calls this. */
  unlockAudio?(): void
}
