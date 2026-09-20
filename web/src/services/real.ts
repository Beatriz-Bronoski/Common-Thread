import { createClient } from '@supabase/supabase-js'
import type { Lang } from '../lib/lang'
import { startMic, type Mic } from '../lib/mic'
import { PcmPlayer, type Player } from '../lib/pcmPlayer'
import type { MeetingEvent, Phase } from '../types'
import { ServiceError, type AuthUser, type EmailResult, type MeetingService } from './types'

/**
 * The real service. Supabase signs the host in with Google; everything about a meeting goes through the engine
 * (see backend/engine/app.py for the other side of every call below).
 *
 *   host:      Google -> Supabase access token -> POST /api/sessions -> WebSockets /events (UI events, commands) and /audio (microphone)
 *   attendee:  POST /api/join (code + email + language) -> join token -> WebSockets /events and /listen (translated speech)
 */
export interface RealConfig {
  supabaseUrl: string
  supabasePublishableKey: string // the browser-safe key. The secret key stays on the engine.
  engineUrl: string // e.g. https://engine.example.com
}

/** Everything the service reaches out to, so tests can stand in for it. */
export interface RealDeps {
  supabase?: { auth: { getSession(): Promise<any>; signInWithOAuth(o: any): Promise<any> } }
  fetch?: typeof fetch
  WebSocket?: typeof WebSocket
  startMic?: typeof startMic
  createPlayer?: () => Player
  storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>
}

const INTENT = 'commonthread.intent'

type LinkState = 'open' | 'reconnecting' | 'lost'
interface Link { send(data: string | ArrayBuffer): boolean; close(): void; reconnect(): void }

export function createRealService(cfg: RealConfig, deps: RealDeps = {}): MeetingService {
  const http = deps.fetch ?? ((...a: Parameters<typeof fetch>) => fetch(...a))
  const WS = deps.WebSocket ?? WebSocket
  const store = deps.storage ?? globalThis.localStorage
  const supabase = deps.supabase ?? createClient(cfg.supabaseUrl, cfg.supabasePublishableKey)
  const base = cfg.engineUrl.replace(/\/$/, '')
  const wsBase = base.replace(/^http/, 'ws')

  let role: 'host' | 'client' | null = null
  let joinToken: string | null = null
  let phase: Phase = 'lobby'
  let events: Link | null = null
  let listen: Link | null = null
  let audio: Link | null = null
  let mic: Mic | null = null
  let player: Player | null = null

  const accessToken = async (): Promise<string | null> => (await supabase.auth.getSession()).data?.session?.access_token ?? null

  async function api(path: string, init: RequestInit = {}) {
    let res: Response
    try {
      res = await http(base + path, { ...init, headers: { 'content-type': 'application/json', ...(init.headers as Record<string, string>) } })
    } catch {
      throw new ServiceError("Can't reach the meeting server. Check your connection and try again.")
    }
    const body = await res.json().catch(() => ({}))
    if (!res.ok) throw new ServiceError(typeof body.detail === 'string' ? body.detail : `Something went wrong (${res.status}).`)
    return body
  }

  /** A WebSocket that authenticates with its first message and reconnects when the network drops. */
  function link(path: string, onMessage: (data: string | ArrayBuffer) => void, auth: () => Promise<object>, onState: (s: LinkState) => void = () => {}): Link {
    let ws: WebSocket | null = null
    let closed = false
    let tries = 0
    let timer: ReturnType<typeof setTimeout> | undefined
    const open = async () => {
      if (closed) return
      const first = await auth()
      if (closed) return
      const sock = new WS(wsBase + path)
      ws = sock
      sock.binaryType = 'arraybuffer'
      sock.onopen = () => { tries = 0; sock.send(JSON.stringify({ type: 'auth', ...first })); onState('open') }
      sock.onmessage = (e) => onMessage(e.data)
      sock.onclose = (e) => {
        if (closed || ws !== sock) return
        const refused = e.code >= 4400 && e.code < 4500 && e.code !== 4408 // not signed in, not allowed, or the meeting is gone: retrying cannot help
        if (!refused && tries++ < 12) { onState('reconnecting'); timer = setTimeout(() => void open(), Math.min(500 * 2 ** tries, 8000)) }
        else onState('lost')
      }
    }
    void open()
    return {
      send(data) {
        if (!ws || ws.readyState !== 1) return false
        ws.send(data)
        return true
      },
      close() { closed = true; clearTimeout(timer); ws?.close(); ws = null },
      reconnect() { clearTimeout(timer); const old = ws; ws = null; old?.close(); closed = false; tries = 0; onState('reconnecting'); void open() },
    }
  }

  const stopAudio = () => { mic?.stop(); mic = null; audio?.close(); audio = null }
  const userOf = (u: any): AuthUser => ({
    id: u.id, email: u.email ?? '',
    name: u.user_metadata?.full_name ?? u.user_metadata?.name ?? (u.email ?? 'Host').split('@')[0],
  })

  return {
    capabilities: { audio: 'real', plan: 'none', auth: 'google' },
    async signInWithGoogle() {
      const { data } = await supabase.auth.getSession()
      if (data?.session) return userOf(data.session.user)
      store.setItem(INTENT, 'host')
      const { error } = await supabase.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: location.origin + location.pathname } })
      if (error) throw new ServiceError("Google sign-in didn't start. Try again.")
      return new Promise<AuthUser>(() => {}) // the page is leaving for Google; on return, resumeHostSignIn() continues
    },

    async resumeHostSignIn() {
      if (store.getItem(INTENT) !== 'host') return false
      const { data } = await supabase.auth.getSession()
      if (!data?.session) return false
      store.removeItem(INTENT)
      if (new URLSearchParams(location.search).has('code')) history.replaceState({}, '', location.pathname)
      return true
    },

    async createMeeting(_user) {
      const token = await accessToken()
      if (!token) throw new ServiceError('Sign in again.')
      const m = await api('/api/sessions', { method: 'POST', headers: { authorization: `Bearer ${token}` } })
      role = 'host'
      return { meetingId: m.meetingId, code: m.code, joinUrl: m.joinUrl }
    },

    async joinMeeting({ code, email, language }: { code: string; email: string; language: Lang }) {
      // Resume while still inside the join-button gesture, before the network await.
      if (!player) {
        try { player = (deps.createPlayer ?? (() => new PcmPlayer()))() } catch { player = null }
      }
      player?.unlock()
      const m = await api('/api/join', { method: 'POST', body: JSON.stringify({ code, email, language }) })
      role = 'client'
      joinToken = m.joinToken
      return { meetingId: m.meetingId, phase: m.phase as Phase }
    },

    subscribe(meetingId, onEvent) {
      const authFirst = async () => (role === 'host' ? { token: await accessToken() } : { joinToken })
      events = link(`/api/sessions/${meetingId}/events`, (data) => {
        if (typeof data !== 'string') return
        let e: MeetingEvent
        try { e = JSON.parse(data) } catch { return }
        if (e.type === 'snapshot') phase = e.state.phase
        if (e.type === 'meeting.phase') phase = e.phase
        if (e.type === 'error' && phase === 'lobby') stopAudio() // starting failed: do not keep the microphone open
        if (e.type === 'meeting.phase' && e.phase === 'ended') stopAudio()
        onEvent(e)
      }, authFirst, (st) => onEvent({ type: 'connection', state: st === 'open' ? 'connected' : st }))
      if (role === 'client') {
        listen = link(`/api/sessions/${meetingId}/listen`, (data) => {
          if (typeof data !== 'string') return player?.push(data)
          try { const m = JSON.parse(data); if (m.type === 'audio.status') onEvent({ type: 'audio.status', state: m.state }) } catch { /* not for us */ }
        }, authFirst)
      }
      return () => {
        events?.close(); events = null
        listen?.close(); listen = null
        stopAudio()
        player?.close(); player = null
      }
    },

    async startMeeting(meetingId, consent) {
      if (!consent) throw new ServiceError('Confirm that everyone agrees to be recorded and translated.')
      if (mic) return
      try {
        mic = await (deps.startMic ?? startMic)((pcm) => { audio?.send(pcm) })
      } catch (error) {
        const name = error instanceof Error ? error.name : ''
        const messages: Record<string, string> = {
          NotAllowedError: 'Microphone access was blocked. Allow it in your browser and system privacy settings, then try again. You can also open this link in Safari or Chrome.',
          NotFoundError: 'No microphone was found. Check your system sound input or connect a microphone, then try again.',
          NotReadableError: 'Your microphone could not start. Close other apps using it and check your system sound input, then try again.',
          OverconstrainedError: 'This microphone does not support the requested settings. Try another microphone or browser.',
          NotSupportedError: 'This browser cannot capture microphone audio. Open this link in Safari or Chrome.',
        }
        throw new ServiceError(messages[name] ?? "The microphone isn't available. Allow microphone access for this page and try again.")
      }
      audio = link(`/api/sessions/${meetingId}/audio`, () => {}, async () => ({ token: await accessToken() }))
      if (!events?.send(JSON.stringify({ cmd: 'start', consent: true }))) {
        stopAudio()
        throw new ServiceError("Couldn't reach the meeting. Check your connection and try again.")
      }
    },

    async endMeeting() {
      const sent = events?.send(JSON.stringify({ cmd: 'end' }))
      if (!sent) throw new ServiceError("Couldn't reach the meeting to end it. Check your connection and try again.")
      stopAudio() // only once the end command is on its way, so a failed attempt keeps recording
    },

    async renameParticipant(_meetingId, participantId, name) {
      if (!events?.send(JSON.stringify({ cmd: 'rename', id: participantId, name })))
        throw new ServiceError("Couldn't update the name. Check your connection and try again.")
    },
    async removeParticipant(_meetingId, participantId) {
      events?.send(JSON.stringify({ cmd: 'remove', id: participantId }))
    },

    async exportMeeting(meetingId) {
      const headers: Record<string, string> = role === 'client' ? { 'x-join-token': joinToken ?? '' } : { authorization: `Bearer ${await accessToken()}` }
      return api(`/api/sessions/${meetingId}/report-data`, { headers })
    },
    async generateReport(meetingId, input) {
      return api(`/api/sessions/${meetingId}/reports/generate`, { method: 'POST', headers: { authorization: `Bearer ${await accessToken()}` }, body: JSON.stringify(input) })
    },
    async sendGeneratedReport(meetingId, reportId) {
      return api(`/api/sessions/${meetingId}/reports/${reportId}/send`, { method: 'POST', headers: { authorization: `Bearer ${await accessToken()}` } })
    },
    async emailReport(meetingId): Promise<EmailResult> {
      const headers: Record<string, string> = role === 'client' ? { 'x-join-token': joinToken ?? '' } : { authorization: `Bearer ${await accessToken()}` }
      const out = await api(`/api/sessions/${meetingId}/email`, { method: 'POST', headers })
      const sent = (out.sent ?? []).filter((x: { status: string }) => x.status === 'sent' || x.status === 'duplicate').length
      const skipped = (out.skipped ?? []).length
      if (!sent) throw new ServiceError('No email was sent. ' + (out.skipped?.[0] ?? 'Nobody with an email has a report yet.'))
      // "everyone" is claimed only when the engine skipped nobody
      return { scope: role === 'client' ? 'self' : skipped === 0 ? 'everyone' : 'partial', sent, skipped }
    },

    async retrySummary() { events?.reconnect() }, // a fresh connection starts with a snapshot that includes the summary once it exists
    async reconnect() { events?.reconnect(); listen?.reconnect() },

    setListenMuted(muted) { player?.setMuted(muted) },
    unlockAudio() { player?.unlock() },
  }
}
