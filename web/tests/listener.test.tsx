import { fireEvent, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { MeetingState } from '../src/types'
import { P, makeService, mountApp, state, tick } from './support'

beforeEach(() => { vi.useFakeTimers(); history.replaceState({}, '', '/'); (Element.prototype as any).scrollIntoView = vi.fn(); (Element.prototype as any).scrollTo = vi.fn() })
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks() })

const room = (over: Partial<MeetingState> = {}) => state({ phase: 'lobby', participants: [
  P('host', { name: 'Yash', label: 'Host', isHost: true, listening: true }), P('me', { name: 'Ana', label: 'You', isMe: true, language: 'pt', listening: true })], ...over })

async function join(overrides = {}, caps = {}, initial: Partial<MeetingState> = {}) {
  const svc = makeService(overrides, caps, room(initial))
  mountApp(svc.service)
  if (screen.queryByRole('button', { name: 'No, I’m joining' })) fireEvent.click(screen.getByRole('button', { name: 'No, I’m joining' }))
  fireEvent.change(screen.getByLabelText(/your email/i), { target: { value: 'ana@example.com' } })
  fireEvent.change(screen.getByLabelText(/i listen in/i), { target: { value: 'pt' } })
  fireEvent.click(screen.getByRole('button', { name: /join with code/i }))
  fireEvent.change(screen.getByLabelText(/meeting code/i), { target: { value: 'K7PX42' } })
  fireEvent.click(screen.getByRole('button', { name: 'Join' })); await tick(50)
  return svc
}
const status = () => screen.getByTestId('listen-status')
const live = (svc: Awaited<ReturnType<typeof join>>) => svc.emit({ type: 'meeting.phase', phase: 'live', startedAt: 1 })
const final = (svc: Awaited<ReturnType<typeof join>>, id: string, tr: Record<string, string> = {}) =>
  svc.emit({ type: 'transcript.final', line: { id, participantId: 'host', text: `Hello ${id}`, language: 'en', translations: tr, tMs: 3000 } })

describe('listener status', () => {
  it('waits for the host, then listens', async () => {
    const svc = await join()
    expect(status().getAttribute('data-status')).toBe('waiting'); expect(status().textContent).toBe('Waiting for the host to start')
    await live(svc)
    expect(status().getAttribute('data-status')).toBe('listening')
  })

  it('in the demo, says audio is simulated and does not claim a mute switch changes sound', async () => {
    const svc = await join(); await live(svc)
    expect(status().textContent).toMatch(/demo: audio is simulated/i)
    expect(screen.getByText(/no translated audio plays, so this only changes the status label/i)).toBeTruthy()
    fireEvent.click(screen.getByRole('switch', { name: /mute translated audio/i }))
    expect(status().getAttribute('data-status')).toBe('muted')
    expect(status().textContent).toMatch(/demo preview: no audio plays/i)
    expect(status().textContent).not.toMatch(/^Translated audio muted/)
  })

  it('with real audio, muting really mutes and the status says so', async () => {
    const setListenMuted = vi.fn()
    const svc = await join({ setListenMuted }, { audio: 'real' }); await live(svc)
    expect(status().textContent).toBe('Listening in Portuguese')
    fireEvent.click(screen.getByRole('switch', { name: /mute translated audio/i }))
    expect(setListenMuted).toHaveBeenCalledWith(true)
    expect(status().textContent).toBe('Translated audio muted')
    expect(screen.queryByText(/only changes the status label/i)).toBeNull()
  })

  it('shows "translation pending" until the translation arrives, and labels the original meanwhile', async () => {
    const svc = await join(); await live(svc)
    await final(svc, 'l1')
    expect(status().getAttribute('data-status')).toBe('pending'); expect(status().textContent).toBe('Translation pending')
    expect(screen.getByText('Original — translation pending.')).toBeTruthy()
    await svc.emit({ type: 'transcript.translation', lineId: 'l1', language: 'pt', text: 'Olá l1' })
    expect(status().getAttribute('data-status')).toBe('listening')
    expect(screen.getByText('Olá l1')).toBeTruthy(); expect(screen.queryByText('Original — translation pending.')).toBeNull()
  })

  it('reports spoken translation trouble separately when real audio degrades', async () => {
    const svc = await join({}, { audio: 'real' }); await live(svc)
    await svc.emit({ type: 'audio.status', state: 'down' })
    expect(status().textContent).toBe('Spoken translation pending')
  })

  it('shows reconnecting and lost, and reconnects on request', async () => {
    const reconnect = vi.fn(async () => {})
    const svc = await join({ reconnect }); await live(svc)
    await svc.emit({ type: 'connection', state: 'reconnecting' })
    expect(status().getAttribute('data-status')).toBe('reconnecting')
    await svc.emit({ type: 'connection', state: 'lost' })
    expect(status().textContent).toContain('Connection lost')
    fireEvent.click(screen.getAllByRole('button', { name: /try again/i })[0])
    expect(reconnect).toHaveBeenCalledWith('m1')
    await svc.emit({ type: 'connection', state: 'connected' })
    expect(status().getAttribute('data-status')).toBe('listening')
  })

  it('keeps the original optional next to a translation', async () => {
    const svc = await join(); await live(svc)
    await final(svc, 'l1', { pt: 'Olá' })
    expect(screen.getByText('English: Hello l1')).toBeTruthy()
    fireEvent.click(screen.getByRole('switch', { name: /show original text/i }))
    expect(screen.queryByText('English: Hello l1')).toBeNull(); expect(screen.getByText('Olá')).toBeTruthy()
  })
})
