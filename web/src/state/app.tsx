import { createContext, useCallback, useContext, useEffect, useReducer, useRef, useState, type ReactNode } from 'react'
import { prefersReducedMotion } from '../hooks'
import { codeFromText } from '../lib/code'
import { detectBrowserLang, type Lang } from '../lib/lang'
import { ServiceError, type EmailResult, type MeetingService } from '../services/types'
import { initialMeeting, reduceMeeting } from './reducer'
import type { MeetingState } from '../types'

export type Screen = 'landing' | 'loading' | 'stage' | 'summary'
export interface Me { role: 'host' | 'client'; email: string; name: string; language: Lang }
/** What someone typed on the landing page. Kept here so an error never wipes it. */
export interface Draft { email: string; language: Lang; code: string; codeOpen: boolean }
export interface EmailState { status: 'idle' | 'sending' | 'sent' | 'failed'; result?: EmailResult; error?: string }

interface Actions {
  hostSignIn(): Promise<void>
  join(): Promise<void>
  /** -> an error message to show, or null when the request went through. */
  start(consent: boolean): Promise<string | null>
  end(): Promise<string | null>
  rename(participantId: string, name: string): Promise<void>
  remove(participantId: string): Promise<void>
  emailReport(): Promise<void>
  retrySummary(): Promise<void>
  reconnect(): Promise<void>
  dismissPlan(itemId: string): Promise<void>
  dismissNotice(): void
  setDraft(patch: Partial<Draft>): void
  restart(): void
}
interface Ctx {
  screen: Screen
  loadingText: string
  me: Me | null
  meeting: MeetingState
  error: string | null
  errorScope: 'host' | 'join' | null
  draft: Draft
  email: EmailState
  summaryTimeoutMs: number
  service: MeetingService
  actions: Actions
}
const AppContext = createContext<Ctx | null>(null)
export const useApp = () => {
  const c = useContext(AppContext)
  if (!c) throw new Error('useApp must be used inside <AppProvider>')
  return c
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const messageOf = (e: unknown, fallback: string) => (e instanceof ServiceError || e instanceof Error ? e.message || fallback : fallback)

export function AppProvider({ service, minLoadingMs = 1200, endTransitionMs = 380, summaryTimeoutMs = 90_000, children }: {
  service: MeetingService; minLoadingMs?: number; endTransitionMs?: number; summaryTimeoutMs?: number; children: ReactNode
}) {
  const [screen, setScreen] = useState<Screen>('landing')
  const [loadingText, setLoadingText] = useState('')
  const [me, setMe] = useState<Me | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [errorScope, setErrorScope] = useState<'host' | 'join' | null>(null)
  const [email, setEmail] = useState<EmailState>({ status: 'idle' })
  const [draft, setDraftState] = useState<Draft>(() => {
    const fromLink = typeof location !== 'undefined' ? codeFromText(location.href) : null
    return { email: '', language: detectBrowserLang(), code: fromLink ?? '', codeOpen: Boolean(fromLink) }
  })
  const [meeting, dispatch] = useReducer(reduceMeeting, undefined, initialMeeting)
  const unsub = useRef<(() => void) | null>(null)
  const busy = useRef(false) // one request at a time for sign-in and join
  const emailBusy = useRef(false)
  const meetingId = useRef<string | null>(null)
  meetingId.current = meeting.meetingId

  const attach = useCallback((id: string) => {
    unsub.current?.()
    unsub.current = service.subscribe(id, dispatch)
  }, [service])
  useEffect(() => () => unsub.current?.(), [])
  // Back from Google's sign-in page: go straight to the meeting.
  useEffect(() => { void service.resumeHostSignIn?.().then((yes) => { if (yes) void actionsRef.current.hostSignIn() }).catch(() => {}) }, [service])

  // When the meeting ends (host ended it, the 30-minute limit hit, or the engine said so), everyone lands on the summary.
  // The short wait is only so the control can finish contracting. Recording and audio were stopped the moment the meeting ended.
  useEffect(() => {
    if (meeting.phase !== 'ended' || screen !== 'stage') return
    const t = setTimeout(() => setScreen('summary'), prefersReducedMotion() || me?.role !== 'host' ? 0 : endTransitionMs)
    return () => clearTimeout(t)
  }, [meeting.phase, screen, me?.role, endTransitionMs])

  const actionsRef = useRef<Actions>(null as unknown as Actions)
  const actions: Actions = {
    async hostSignIn() {
      if (busy.current) return
      busy.current = true
      setError(null); setErrorScope(null); setLoadingText('Creating your meeting'); setScreen('loading')
      try {
        const [user] = await Promise.all([service.signInWithGoogle(), sleep(minLoadingMs)])
        const m = await service.createMeeting(user)
        attach(m.meetingId)
        setMe({ role: 'host', email: user.email, name: user.name, language: 'en' })
        setScreen('stage')
      } catch (e) {
        setError(messageOf(e, "Sign-in didn't finish. Try again.")); setErrorScope('host')
        setScreen('landing')
      } finally { busy.current = false }
    },
    async join() {
      if (busy.current) return
      busy.current = true
      const { code, email: mail, language } = draft
      setError(null); setErrorScope(null); setLoadingText('Joining the meeting'); setScreen('loading')
      try {
        const [m] = await Promise.all([service.joinMeeting({ code, email: mail.trim(), language }), sleep(minLoadingMs)])
        attach(m.meetingId)
        setMe({ role: 'client', email: mail.trim(), name: mail.trim(), language })
        setScreen('stage')
      } catch (e) {
        setError(messageOf(e, "That code didn't match a meeting. Check it and try again.")); setErrorScope('join')
        setScreen('landing') // the form comes back with everything still filled in
      } finally { busy.current = false }
    },
    async start(consent) {
      if (!meetingId.current) return 'There is no meeting to start.'
      try { await service.startMeeting(meetingId.current, consent); return null } catch (e) { return messageOf(e, "Couldn't start. Try again.") }
    },
    async end() {
      if (!meetingId.current) return 'There is no meeting to end.'
      try { await service.endMeeting(meetingId.current); return null } catch (e) { return messageOf(e, "Couldn't end the meeting. Try again.") }
    },
    async rename(pid, name) { if (meetingId.current) await service.renameParticipant?.(meetingId.current, pid, name) },
    async remove(pid) { if (meetingId.current) await service.removeParticipant(meetingId.current, pid) },
    async emailReport() {
      if (!meetingId.current || !me || emailBusy.current) return
      emailBusy.current = true
      setEmail({ status: 'sending' })
      try { setEmail({ status: 'sent', result: await service.emailReport(meetingId.current, me.email) }) }
      catch (e) { setEmail({ status: 'failed', error: messageOf(e, "The email couldn't be sent.") }) }
      finally { emailBusy.current = false }
    },
    async retrySummary() {
      if (!meetingId.current) return
      dispatch({ type: 'summary.pending' })
      if (service.retrySummary) await service.retrySummary(meetingId.current)
      else attach(meetingId.current) // a fresh subscription starts with a snapshot that includes the summary once it exists
    },
    async reconnect() { if (meetingId.current) { if (service.reconnect) await service.reconnect(meetingId.current); else attach(meetingId.current) } },
    async dismissPlan(itemId) { if (meetingId.current) await service.dismissPlanItem?.(meetingId.current, itemId) },
    dismissNotice() { dispatch({ type: 'notice', text: null }) },
    setDraft(patch) { setDraftState((d) => ({ ...d, ...patch })) },
    restart() {
      unsub.current?.(); unsub.current = null
      dispatch({ type: 'snapshot', state: initialMeeting() })
      setMe(null); setEmail({ status: 'idle' }); setError(null); setErrorScope(null)
      setDraftState((d) => ({ ...d, code: '', codeOpen: false })) // keep the email and language
      setScreen('landing')
    },
  }
  actionsRef.current = actions

  return <AppContext.Provider value={{ screen, loadingText, me, meeting, error, errorScope, draft, email, summaryTimeoutMs, service, actions }}>{children}</AppContext.Provider>
}
