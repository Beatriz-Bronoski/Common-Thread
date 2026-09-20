// @vitest-environment node
/**
 * The real web service against the real engine (with fake outside services), no browser.
 * Skipped unless CT_ENGINE_URL is set:   see scripts/crossstack.sh
 */
import { describe, expect, it } from 'vitest'
import { createRealService } from '../src/services/real'
import { initialMeeting, reduceMeeting } from '../src/state/reducer'
import type { MeetingEvent } from '../src/types'

const url = process.env.CT_ENGINE_URL
const wait = async (cond: () => boolean, ms = 20000) => {
  const end = Date.now() + ms
  while (Date.now() < end) { if (cond()) return; await new Promise((r) => setTimeout(r, 50)) }
  throw new Error('timed out')
}
const store = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) } }

describe.skipIf(!url)('web service <-> engine', () => {
  it('runs a whole meeting: host and attendee see the same people, captions, audio and summary', async () => {
    const cfg = { engineUrl: url!, supabaseUrl: '', supabasePublishableKey: '' }
    // the engine runs with DEV_AUTH, where the "access token" is dev:<email>
    const supabase = { auth: { getSession: async () => ({ data: { session: { access_token: 'dev:yash@example.com', user: { id: 'dev_yash@example.com', email: 'yash@example.com', user_metadata: { full_name: 'Yash' } } } } }), signInWithOAuth: async () => ({}) } }
    let feed: (b: ArrayBuffer) => void = () => {}
    const heard: ArrayBuffer[] = []
    const host = createRealService(cfg, { supabase, storage: store(), startMic: (async (cb: any) => { feed = cb; return { stop() {} } }) as any })
    const guest = createRealService(cfg, { supabase, storage: store(), createPlayer: () => ({ push: (b) => void heard.push(b), setMuted() {}, unlock() {}, close() {} }) })

    const user = await host.signInWithGoogle()
    const m = await host.createMeeting(user)
    expect(m.joinUrl).toContain(`?join=${m.code}`)
    await expect(guest.joinMeeting({ code: 'ZZZZZZ', email: 'a@x.com', language: 'es' })).rejects.toThrow(/didn't match/)
    const j = await guest.joinMeeting({ code: m.code, email: 'carlos@example.com', language: 'es' })
    await createRealService(cfg, { supabase, storage: store() }).joinMeeting({ code: m.code, email: 'lily@example.com', language: 'en' }) // Lily joins too, from her own device

    let hs = initialMeeting(), gs = initialMeeting()
    const hostEvents: MeetingEvent[] = []
    const offH = host.subscribe(m.meetingId, (e) => { hostEvents.push(e); hs = reduceMeeting(hs, e) })
    const offG = guest.subscribe(j.meetingId, (e) => { gs = reduceMeeting(gs, e) })
    await wait(() => hs.code === m.code && gs.code === m.code)
    expect(hs.phase).toBe('lobby')

    await host.startMeeting(m.meetingId, true)
    await wait(() => hs.phase === 'live')
    const frame = new Int16Array(1920).fill(16).buffer
    for (let i = 0; i < 22 * 12.5; i++) { feed(frame.slice(0)); if (i % 40 === 0) await new Promise((r) => setTimeout(r, 10)) }
    await wait(() => hs.lines.length >= 5)
    await wait(() => hs.lines.some((l) => l.translations.en) && hs.lines.some((l) => l.translations.es))

    const named = Object.fromEntries(hs.participants.map((p) => [p.name ?? p.label, p]))
    expect(Object.keys(named).sort()).toEqual(['Carlos', 'Lily', 'Yash'])
    expect(named.Carlos.language).toBe('es'); expect(named.Carlos.needsSignIn).toBe(false); expect(named.Carlos.listening).toBe(true)
    expect(gs.lines.map((l) => l.text)).toEqual(hs.lines.map((l) => l.text))              // the attendee sees the same transcript
    expect(hs.level).toBeGreaterThanOrEqual(0)
    await wait(() => heard.length > 0)                                                    // translated speech reached the attendee's player

    await host.endMeeting(m.meetingId)
    await wait(() => hs.summary !== null && gs.summary !== null, 30000)
    expect(hs.phase).toBe('ended')
    expect(hs.summary!.decisions.map((d) => d.text)).toEqual(['Ship the dashboard first.'])
    expect(gs.summary).toEqual(hs.summary)
    expect(hs.summary!.actions.map((a) => a.owner).sort()).toEqual(['Carlos', 'Lily'])

    await guest.emailReport(m.meetingId, 'carlos@example.com')                            // attendee sends their own report
    await host.emailReport(m.meetingId, 'yash@example.com')                               // host sends the rest
    offH(); offG()
  }, 90000)
})
