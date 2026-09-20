import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { WORKLET_SOURCE, FRAME_SAMPLES } from '../src/lib/mic'
import { PcmPlayer } from '../src/lib/pcmPlayer'
import { createRealService, type RealDeps } from '../src/services/real'
import { ServiceError } from '../src/services/types'
import type { MeetingEvent } from '../src/types'

// ---------- fakes
class FakeSocket {
  static all: FakeSocket[] = []
  readyState = 0
  binaryType = ''
  sent: (string | ArrayBuffer)[] = []
  closedByUs = false
  onopen: (() => void) | null = null
  onmessage: ((e: { data: any }) => void) | null = null
  onclose: ((e: { code: number }) => void) | null = null
  constructor(public url: string) { FakeSocket.all.push(this) }
  send(d: any) { this.sent.push(d) }
  close() { this.closedByUs = true; this.readyState = 3 }
  // test helpers
  open() { this.readyState = 1; this.onopen?.() }
  say(o: object) { this.onmessage?.({ data: JSON.stringify(o) }) }
  bytes(b: ArrayBuffer) { this.onmessage?.({ data: b }) }
  drop(code = 1006) { this.readyState = 3; this.onclose?.({ code }) }
  json() { return this.sent.filter((s): s is string => typeof s === 'string').map((s) => JSON.parse(s)) }
}
const sockets = (part: string) => FakeSocket.all.filter((s) => s.url.includes(part))
const flush = async () => { await vi.advanceTimersByTimeAsync(0) }

function setup(over: Partial<RealDeps> & { session?: any; routes?: Record<string, (init: any) => any> } = {}) {
  const calls: { url: string; init: any }[] = []
  const storage = new Map<string, string>()
  const mic = { stop: vi.fn() }
  let onFrame: (b: ArrayBuffer) => void = () => {}
  const player = { push: vi.fn(), setMuted: vi.fn(), unlock: vi.fn(), close: vi.fn() }
  const supabase = {
    auth: {
      getSession: vi.fn(async () => ({ data: { session: over.session === undefined ? { access_token: 'tok-1', user: { id: 'u1', email: 'yash@x.com', user_metadata: { full_name: 'Yash Patel' } } } : over.session } })),
      signInWithOAuth: vi.fn(async () => ({ error: null })),
    },
  }
  const routes = over.routes ?? {}
  const fetchFake = vi.fn(async (url: string, init: any) => {
    calls.push({ url, init })
    const key = Object.keys(routes).find((k) => url.endsWith(k))
    if (!key) return new Response(JSON.stringify({ detail: 'no route' }), { status: 404 })
    const out = routes[key](init)
    return out instanceof Response ? out : new Response(JSON.stringify(out), { status: 200 })
  })
  const service = createRealService({ engineUrl: 'https://engine.test/', supabaseUrl: 'u', supabasePublishableKey: 'k' }, {
    supabase, fetch: fetchFake as any, WebSocket: FakeSocket as any,
    startMic: vi.fn(async (cb: (b: ArrayBuffer) => void) => { onFrame = cb; return mic }) as any,
    createPlayer: () => player,
    storage: { getItem: (k) => storage.get(k) ?? null, setItem: (k, v) => void storage.set(k, v), removeItem: (k) => void storage.delete(k) },
    ...over,
  })
  return { service, calls, storage, mic, player, supabase, frame: (b: ArrayBuffer) => onFrame(b) }
}

beforeEach(() => { vi.useFakeTimers(); FakeSocket.all = [] })
afterEach(() => vi.useRealTimers())

it('unlocks attendee audio before waiting for the join request', async () => {
  let finish!: (r: Response) => void
  const t = setup({ fetch: vi.fn(() => new Promise<Response>(resolve => { finish = resolve })) as any })
  const joining = t.service.joinMeeting({ code: 'K7PX42', email: 'carlos@x.com', language: 'es' })
  expect(t.player.unlock).toHaveBeenCalledTimes(1)
  finish(new Response(JSON.stringify({ meetingId: 'm1', phase: 'lobby', joinToken: 'jt-1' })))
  await joining
})

describe('host', () => {
  const routes = { '/api/sessions': () => ({ meetingId: 'm1', code: 'K7PX42', joinUrl: 'https://app.test/?join=K7PX42' }) }

  it('creates the meeting with the Supabase token, listens for events, and runs the microphone only while live', async () => {
    const t = setup({ routes })
    const m = await t.service.createMeeting({ id: 'u1', email: 'yash@x.com', name: 'Yash' })
    expect(m).toEqual({ meetingId: 'm1', code: 'K7PX42', joinUrl: 'https://app.test/?join=K7PX42' })
    expect(t.calls[0].url).toBe('https://engine.test/api/sessions')
    expect(t.calls[0].init.headers.authorization).toBe('Bearer tok-1')

    const got: MeetingEvent[] = []
    const off = t.service.subscribe('m1', (e) => got.push(e))
    await flush()
    const ev = sockets('/events')[0]
    expect(ev.url).toBe('wss://engine.test/api/sessions/m1/events')                      // https becomes wss; no token in the URL
    ev.open()
    expect(ev.json()).toEqual([{ type: 'auth', token: 'tok-1' }])
    ev.say({ type: 'snapshot', state: { phase: 'lobby' } })
    ev.say({ type: 'participant.upsert', participant: { id: 'p1' } })
    expect(got.map((e) => e.type)).toEqual(['connection', 'snapshot', 'participant.upsert'])

    await t.service.startMeeting('m1', true)
    await flush()
    const au = sockets('/audio')[0]
    t.frame(new ArrayBuffer(3840))                                                        // before the socket opens: dropped, not queued
    au.open()
    t.frame(new ArrayBuffer(3840))
    expect(au.json()).toEqual([{ type: 'auth', token: 'tok-1' }])
    expect(au.sent.filter((s) => typeof s !== 'string')).toHaveLength(1)
    expect(ev.json().at(-1)).toEqual({ cmd: 'start', consent: true })

    await t.service.removeParticipant('m1', 'p1')
    expect(ev.json().at(-1)).toEqual({ cmd: 'remove', id: 'p1' })
    await t.service.endMeeting('m1')
    expect(ev.json().at(-1)).toEqual({ cmd: 'end' })
    expect(t.mic.stop).toHaveBeenCalledTimes(1)
    expect(au.closedByUs).toBe(true)
    off()
    expect(ev.closedByUs).toBe(true)
  })

  it('will not start without consent, and explains a blocked microphone', async () => {
    const t = setup({ routes })
    await expect(t.service.startMeeting('m1', false)).rejects.toThrow(/agrees/i)
    const denied = setup({ routes, startMic: (async () => { throw new Error('NotAllowedError') }) as any })
    await expect(denied.service.startMeeting('m1', true)).rejects.toThrow(/microphone/i)
    await expect(denied.service.startMeeting('m1', true)).rejects.toBeInstanceOf(ServiceError)
  })

  it('closes the microphone if the engine refuses to start, and when the meeting ends by itself', async () => {
    const t = setup({ routes })
    await t.service.createMeeting({ id: 'u1', email: 'e', name: 'n' })
    t.service.subscribe('m1', () => {})
    await flush()
    const ev = sockets('/events')[0]; ev.open(); ev.say({ type: 'snapshot', state: { phase: 'lobby' } })
    await t.service.startMeeting('m1', true)
    ev.say({ type: 'error', message: 'Transcription is not configured.' })
    expect(t.mic.stop).toHaveBeenCalledTimes(1)

    const t2 = setup({ routes })
    await t2.service.createMeeting({ id: 'u1', email: 'e', name: 'n' })
    t2.service.subscribe('m1', () => {}); await flush()
    const ev2 = sockets('/events').at(-1)!; ev2.open(); ev2.say({ type: 'snapshot', state: { phase: 'lobby' } })
    await t2.service.startMeeting('m1', true)
    ev2.say({ type: 'meeting.phase', phase: 'live' })
    ev2.say({ type: 'meeting.phase', phase: 'ended' })                                    // the 30-minute limit
    expect(t2.mic.stop).toHaveBeenCalledTimes(1)
  })

  it('emails everyone with the host token and reports when nothing was sent', async () => {
    let result: any = { sent: [{ status: 'sent' }], skipped: [] }
    const t = setup({ routes: { ...routes, '/api/sessions/m1/email': () => result } })
    await t.service.createMeeting({ id: 'u1', email: 'e', name: 'n' })
    await t.service.emailReport('m1', 'yash@x.com')
    expect(t.calls.at(-1)!.init.headers.authorization).toBe('Bearer tok-1')
    result = { sent: [], skipped: ['speaker_002'] }
    await expect(t.service.emailReport('m1', 'e')).rejects.toThrow(/No email was sent/)
  })
})

describe('attendee', () => {
  const routes = { '/api/join': () => ({ meetingId: 'm1', phase: 'lobby', joinToken: 'jt-1' }) }

  it('joins, listens with the join token, plays translated audio, and mutes on request', async () => {
    const t = setup({ routes: { ...routes, '/api/sessions/m1/email': () => ({ sent: [{ status: 'sent' }], skipped: [] }) } })
    const j = await t.service.joinMeeting({ code: 'K7PX42', email: 'carlos@x.com', language: 'es' })
    expect(j).toEqual({ meetingId: 'm1', phase: 'lobby' })
    expect(JSON.parse(t.calls[0].init.body)).toEqual({ code: 'K7PX42', email: 'carlos@x.com', language: 'es' })
    t.service.subscribe('m1', () => {}); await flush()
    const [ev, li] = [sockets('/events')[0], sockets('/listen')[0]]
    ev.open(); li.open()
    expect(ev.json()).toEqual([{ type: 'auth', joinToken: 'jt-1' }]); expect(li.json()).toEqual([{ type: 'auth', joinToken: 'jt-1' }])
    const chunk = new Int16Array([1, 2, 3]).buffer
    li.bytes(chunk); li.say({ type: 'audio.status', state: 'ok' })                        // status text is not audio
    expect(t.player.push).toHaveBeenCalledTimes(1); expect(t.player.push).toHaveBeenCalledWith(chunk)
    t.service.setListenMuted!(true); t.service.unlockAudio!()
    expect(t.player.setMuted).toHaveBeenCalledWith(true); expect(t.player.unlock).toHaveBeenCalled()
    await t.service.emailReport('m1', 'carlos@x.com')
    const sent = t.calls.at(-1)!.init.headers
    expect(sent['x-join-token']).toBe('jt-1'); expect(sent.authorization).toBeUndefined()   // attendees have no account
  })

  it('shows the engine\'s own words when a code is wrong, and a plain message when the server is unreachable', async () => {
    const t = setup({ routes: { '/api/join': () => new Response(JSON.stringify({ detail: "That code didn't match a meeting." }), { status: 404 }) } })
    await expect(t.service.joinMeeting({ code: 'AAAAAA', email: 'a@x.com', language: 'es' })).rejects.toThrow("That code didn't match a meeting.")
    const down = setup({ fetch: (async () => { throw new TypeError('Failed to fetch') }) as any })
    await expect(down.service.joinMeeting({ code: 'AAAAAA', email: 'a@x.com', language: 'es' })).rejects.toThrow(/Can't reach the meeting server/)
  })
})

describe('connection', () => {
  const routes = { '/api/join': () => ({ meetingId: 'm1', phase: 'live', joinToken: 'jt-1' }) }

  it('reconnects after a dropped network and asks the engine for a fresh snapshot, but not after being refused or unsubscribing', async () => {
    const t = setup({ routes })
    await t.service.joinMeeting({ code: 'K7PX42', email: 'a@x.com', language: 'es' })
    const off = t.service.subscribe('m1', () => {}); await flush()
    const first = sockets('/events')[0]; first.open(); first.drop(1006)
    await vi.advanceTimersByTimeAsync(1100)
    expect(sockets('/events')).toHaveLength(2)
    const second = sockets('/events')[1]; second.open()
    expect(second.json()).toEqual([{ type: 'auth', joinToken: 'jt-1' }])
    second.drop(4403)                                                                     // refused: retrying cannot help
    await vi.advanceTimersByTimeAsync(20000)
    expect(sockets('/events')).toHaveLength(2)
    off()
    sockets('/listen')[0].drop(1006)
    await vi.advanceTimersByTimeAsync(20000)
    expect(sockets('/listen')).toHaveLength(1)
  })
})

describe('google sign-in', () => {
  it('goes to Google when there is no session, remembers why, and picks up where it left off on return', async () => {
    const t = setup({ session: null })
    let settled = false
    void t.service.signInWithGoogle().then(() => { settled = true })
    await flush()
    expect(t.supabase.auth.signInWithOAuth).toHaveBeenCalledWith({ provider: 'google', options: { redirectTo: location.origin + location.pathname } })
    expect(t.storage.get('commonthread.intent')).toBe('host'); expect(settled).toBe(false)   // the page is leaving
    expect(await t.service.resumeHostSignIn!()).toBe(false)                                  // no session yet

    const back = setup({ session: { access_token: 't', user: { id: 'u', email: 'a@x.com' } } })
    back.storage.set('commonthread.intent', 'host')
    expect(await back.service.resumeHostSignIn!()).toBe(true)
    expect(back.storage.has('commonthread.intent')).toBe(false)
    expect(await back.service.resumeHostSignIn!()).toBe(false)                               // only once
  })

  it('skips Google when already signed in and names the host from the account', async () => {
    const t = setup()
    expect(await t.service.signInWithGoogle()).toEqual({ id: 'u1', email: 'yash@x.com', name: 'Yash Patel' })
    expect(t.supabase.auth.signInWithOAuth).not.toHaveBeenCalled()
  })
})

describe('microphone worklet', () => {
  function runWorklet(rate: number, seconds: number) {
    let Cls: any
    const posted: ArrayBuffer[] = []
    new Function('AudioWorkletProcessor', 'registerProcessor', 'sampleRate', WORKLET_SOURCE)(
      class { port = { postMessage: (b: ArrayBuffer) => posted.push(b) } }, (_n: string, c: any) => { Cls = c }, rate)
    const node = new Cls()
    const total = Math.floor(rate * seconds)
    for (let i = 0; i < total; i += 128) {
      const block = new Float32Array(128)
      for (let j = 0; j < 128; j++) block[j] = 0.5 * Math.sin((2 * Math.PI * 440 * (i + j)) / rate)
      node.process([[block]])
    }
    return posted.map((b) => new Int16Array(b))
  }
  it.each([48000, 44100])('turns %i Hz microphone audio into 80 ms frames of 24 kHz PCM16', (rate) => {
    const frames = runWorklet(rate, 1)
    expect(frames).toHaveLength(12)                                                         // 12.5 frames per second, the half stays buffered
    expect(frames.every((f) => f.length === FRAME_SAMPLES)).toBe(true)
    const peak = Math.max(...frames.slice(1).flatMap((f) => [...f].map(Math.abs)))
    expect(peak).toBeGreaterThan(12000); expect(peak).toBeLessThan(16500)                   // amplitude 0.5 of full scale, not clipped or lost
  })
})

describe('translated speech player', () => {
  it('plays chunks back to back, restarts with a cushion after a gap, and skips ahead instead of lagging', () => {
    const started: number[] = []
    let now = 10
    const gain = { gain: { value: 1 }, connect: vi.fn() }
    ;(globalThis as any).AudioContext = class {
      get currentTime() { return now }
      destination = {}
      createGain() { return gain }
      createBuffer(_c: number, n: number, rate: number) { return { duration: n / rate, getChannelData: () => new Float32Array(n) } }
      createBufferSource() { const s: any = { connect: vi.fn(), start: (t: number) => started.push(t) }; return s }
      resume = vi.fn(); close = vi.fn()
    }
    const p = new PcmPlayer()
    const second = new Int16Array(24000).buffer                                              // one second of speech
    p.push(second); p.push(second)
    expect(started[0]).toBeCloseTo(10.15, 2); expect(started[1]).toBeCloseTo(11.15, 2)       // back to back
    now = 20                                                                                 // a long silence
    p.push(second); expect(started[2]).toBeCloseTo(20.15, 2)
    for (let i = 0; i < 4; i++) p.push(second)                                               // a burst of 4 s while only 2 s may queue
    expect(started.at(-1)! - now).toBeLessThan(2.2)
    p.setMuted(true); expect(gain.gain.value).toBe(0); p.setMuted(false); expect(gain.gain.value).toBe(1)
    p.push(new ArrayBuffer(0)); expect(started.length).toBe(7)                                // empty chunks are ignored
  })
})
