import { act, fireEvent, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createMockService, demoOf, type MockOptions } from '../src/services/mock'
import { ServiceError } from '../src/services/types'
import { makeService, mountApp, reduceMotion, tick } from './support'

const btn = (name: RegExp | string) => screen.getByRole('button', { name })
const typeInto = (label: RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } })
const control = () => screen.getByTestId('control').getAttribute('data-state')

function mockApp(opts: MockOptions = {}, props: Parameters<typeof mountApp>[1] = {}) {
  const service = createMockService({ speed: 40, summaryDelayMs: 4000, startDelayMs: 700, ...opts }) // scaled: waits of 100 ms and 17 ms
  mountApp(service, props)
  return service
}
async function toStage(opts: MockOptions = {}, props: Parameters<typeof mountApp>[1] = {}) {
  const service = mockApp(opts, props)
  if (screen.queryByRole('button', { name: 'Yes' })) fireEvent.click(screen.getByRole('button', { name: 'Yes' }))
  fireEvent.click(btn(/sign in with google/i))
  await tick(800)
  return service
}
const consentAndStart = () => { fireEvent.click(screen.getByLabelText(/recorded, transcribed and translated/i)); fireEvent.click(btn(/start meeting/i)) }

beforeEach(() => {
  vi.useFakeTimers()
  history.replaceState({}, '', '/')
  URL.createObjectURL = vi.fn(() => 'blob:report'); URL.revokeObjectURL = vi.fn()
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
})
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks() })

describe('landing', () => {
  it('shows only the selected role and lets people go back', () => {
    mockApp()
    expect(screen.getByRole('heading', { name: 'Are you the host?' })).toBeTruthy()
    expect(screen.queryByLabelText('Your email')).toBeNull()
    expect(screen.queryByRole('button', { name: /sign in with google/i })).toBeNull()
    fireEvent.click(btn('Yes'))
    expect(btn(/sign in with google/i)).toBeTruthy()
    expect(screen.queryByLabelText('Your email')).toBeNull()
    fireEvent.click(btn(/Back/)); fireEvent.click(btn('No, I’m joining'))
    expect(screen.getByLabelText('Your email')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /sign in with google/i })).toBeNull()
  })
  it('offers Sign in and Sign up with the Google icon, keeps Google in the accessible names, and marks demo sign-in as a demo', () => {
    mockApp()
    if (screen.queryByRole('button', { name: 'Yes' })) fireEvent.click(screen.getByRole('button', { name: 'Yes' }))
    expect(screen.getByRole('heading', { name: 'Host a meeting' })).toBeTruthy()
    expect(screen.getByText('Everyone hears the room in their own language.')).toBeTruthy()
    if (screen.queryByRole('button', { name: 'Yes' })) fireEvent.click(screen.getByRole('button', { name: 'Yes' }))
    const signIn = btn(/sign in with google/i), signUp = btn(/sign up with google/i)
    expect(signIn.textContent).toBe('Sign in'); expect(signUp.textContent).toBe('Sign up')          // no "with Google" in the visible text
    expect(signIn.querySelector('svg')).toBeTruthy()
    expect(signIn.getAttribute('aria-label')).toMatch(/demo mode, no real google account/i)
    expect(screen.getByText(/demo sign-in\. no real google account is used/i)).toBeTruthy()
  })

  it('labels the email field, shows one helper line, and enables both join options only for a valid email', () => {
    mockApp()
    if (screen.queryByRole('button', { name: 'No, I’m joining' })) fireEvent.click(screen.getByRole('button', { name: 'No, I’m joining' }))
    expect(screen.getByLabelText('Your email')).toBeTruthy()
    expect(screen.getByText('Enter your email')).toBeTruthy()
    expect(screen.queryByText(/report/i)).toBeNull()                                              // the repeated delivery explanation is gone
    expect((btn(/join with code/i) as HTMLButtonElement).disabled).toBe(true)
    expect((btn(/scan qr code/i) as HTMLButtonElement).disabled).toBe(true)
    if (screen.queryByRole('button', { name: 'No, I’m joining' })) fireEvent.click(screen.getByRole('button', { name: 'No, I’m joining' }))
    typeInto(/your email/i, 'nope')
    expect((btn(/join with code/i) as HTMLButtonElement).disabled).toBe(true)
    if (screen.queryByRole('button', { name: 'No, I’m joining' })) fireEvent.click(screen.getByRole('button', { name: 'No, I’m joining' }))
    typeInto(/your email/i, 'ana@example.com')
    expect((btn(/join with code/i) as HTMLButtonElement).disabled).toBe(false)
    expect((btn(/scan qr code/i) as HTMLButtonElement).disabled).toBe(false)
  })

  it('does not invent a code, but prefills one from a join link', () => {
    mockApp()
    if (screen.queryByRole('button', { name: 'No, I’m joining' })) fireEvent.click(screen.getByRole('button', { name: 'No, I’m joining' }))
    typeInto(/your email/i, 'a@x.com'); fireEvent.click(btn(/join with code/i))
    expect((screen.getByLabelText(/meeting code/i) as HTMLInputElement).value).toBe('')
  })
  it('prefills the code when someone opens the QR link', () => {
    history.replaceState({}, '', '/?join=K7PX42')
    mockApp()
    expect((screen.getByLabelText(/meeting code/i) as HTMLInputElement).value).toBe('K7P-X42')
  })

  it('keeps everything typed after a failed join, and shows the reason', async () => {
    const { service } = makeService({ joinMeeting: async () => { throw new ServiceError("That code didn't match a meeting.") } })
    mountApp(service)
    if (screen.queryByRole('button', { name: 'No, I’m joining' })) fireEvent.click(screen.getByRole('button', { name: 'No, I’m joining' }))
    typeInto(/your email/i, 'ana@example.com'); typeInto(/i listen in/i, 'pt')
    fireEvent.click(btn(/join with code/i)); typeInto(/meeting code/i, 'k7px42')
    fireEvent.click(btn('Join'))
    await tick(50)
    expect(screen.getByRole('alert').textContent).toBe("That code didn't match a meeting.")
    expect((screen.getByLabelText('Your email') as HTMLInputElement).value).toBe('ana@example.com')
    expect((screen.getByLabelText(/i listen in/i) as HTMLSelectElement).value).toBe('pt')
    expect((screen.getByLabelText(/meeting code/i) as HTMLInputElement).value).toBe('K7P-X42')
  })

  it('does not submit sign-in twice when clicked twice', async () => {
    const { service, fns } = makeService()
    mountApp(service)
    if (screen.queryByRole('button', { name: 'Yes' })) fireEvent.click(screen.getByRole('button', { name: 'Yes' }))
    const signIn = btn(/sign in with google/i)
    fireEvent.click(signIn); fireEvent.click(signIn)
    await tick(50)
    expect(fns.signInWithGoogle).toHaveBeenCalledTimes(1)
  })
})

describe('host: connected start and end', () => {
  it('reveals the stage after "Creating your meeting", then start contracts to a circle and widens into the bar; ending contracts and prepares the summary', async () => {
    const service = mockApp({ summaryDelayMs: 40_000 }, { endTransitionMs: 380 }) // the summary takes 1 s here, so "Preparing" is visible
    const start = vi.spyOn(service, 'startMeeting'), end = vi.spyOn(service, 'endMeeting')
    if (screen.queryByRole('button', { name: 'Yes' })) fireEvent.click(screen.getByRole('button', { name: 'Yes' }))
    fireEvent.click(btn(/sign in with google/i))
    expect(screen.getByRole('status').textContent).toMatch(/creating your meeting/i)
    await tick(800)
    expect(control()).toBe('idle')
    expect((btn(/start meeting/i) as HTMLButtonElement).disabled).toBe(true)                    // consent first
    consentAndStart()
    expect(control()).toBe('connecting')                                                        // immediately, before anything resolves
    fireEvent.click(btn(/start meeting/i))                                                     // a second click is ignored
    expect(start).toHaveBeenCalledTimes(1)
    await tick(60)
    expect(control()).toBe('live')                                                              // the same shape, now the recording bar
    await tick(700)
    expect(screen.getByLabelText(/^Lily, English/)).toBeTruthy()

    fireEvent.click(btn('End')); fireEvent.click(btn('End'))                                    // End, then confirm
    expect(end).toHaveBeenCalledTimes(1)                                                        // the meeting stops now, not after an animation
    expect(control()).toBe('ending')
    await tick(100)
    expect(screen.getByTestId('control')).toBeTruthy()                                          // still contracting on the stage
    await tick(300)
    expect(screen.getByText(/preparing your summary/i)).toBeTruthy()
    await tick(700)
    expect(screen.getByRole('heading', { name: 'Summary' })).toBeTruthy()
  })

  it('restores the start button with a retryable error when starting fails', async () => {
    await toStage({ failStart: 1 })
    consentAndStart()
    expect(control()).toBe('connecting')
    await tick(60)
    expect(control()).toBe('idle')
    expect(screen.getByRole('alert').textContent).toMatch(/couldn't start recording/i)
    expect((btn(/start meeting/i) as HTMLButtonElement).disabled).toBe(false)
    fireEvent.click(btn(/start meeting/i))                                                     // retry
    await tick(60)
    expect(control()).toBe('live')
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('says so when starting takes too long instead of spinning forever', async () => {
    await toStage({ startDelayMs: 10_000_000 })
    consentAndStart()
    await tick(12_500)
    expect(control()).toBe('idle')
    expect(screen.getByRole('alert').textContent).toMatch(/taking too long/i)
  })

  it('keeps recording and offers another try when ending fails', async () => {
    const service = await toStage({ failEnd: 1 })
    const end = vi.spyOn(service, 'endMeeting')
    consentAndStart(); await tick(60)
    fireEvent.click(btn('End')); fireEvent.click(btn('End'))
    await tick(20)
    expect(control()).toBe('live')
    expect(screen.getByRole('alert').textContent).toMatch(/couldn't end the meeting.*still recording/i)
    fireEvent.click(btn('End')); fireEvent.click(btn('End'))
    await tick(700)
    expect(end).toHaveBeenCalledTimes(2)
    expect(screen.queryByText(/preparing your summary/i) ?? screen.queryByRole('heading', { name: 'Summary' })).toBeTruthy()
  })

  it('goes straight to the summary when reduced motion is on', async () => {
    const restore = reduceMotion(true)
    await toStage({}, { endTransitionMs: 5000 })
    consentAndStart(); await tick(60)
    fireEvent.click(btn('End')); fireEvent.click(btn('End'))
    await tick(50)
    expect(screen.queryByTestId('control')).toBeNull()
    restore()
  })

  it('ends by itself at the time limit', async () => {
    await toStage({ limitMs: 40_000, summaryDelayMs: 40 })
    consentAndStart()
    await tick(500)
    expect(screen.queryByText(/preparing your summary/i)).toBeNull()
    await tick(1500); await tick(50)                                       // the screen change is scheduled after the phase change
    expect(screen.queryByRole('heading', { name: 'Summary' }) ?? screen.queryByText(/preparing your summary/i)).toBeTruthy()
  })

  it('lets the host remove a bubble', async () => {
    await toStage()
    consentAndStart(); await tick(300)
    fireEvent.click(screen.getByLabelText(/remove lily/i)); await tick(10)
    expect(screen.queryByLabelText(/^Lily, English/)).toBeNull()
  })

  it('shows reconnecting, then a retry when the connection is lost', async () => {
    const service = await toStage()
    consentAndStart(); await tick(60)
    act(() => demoOf(service)!.setConnection('reconnecting'))
    expect(screen.getByText(/reconnecting to the meeting/i)).toBeTruthy()
    act(() => demoOf(service)!.setConnection('lost'))
    expect(screen.getByText(/connection was lost/i)).toBeTruthy()
    fireEvent.click(btn(/try again/i))
    await tick(700)
    expect(screen.queryByText(/connection was lost/i)).toBeNull()
    expect(screen.queryByText(/reconnecting to the meeting/i)).toBeNull()
  })

  it('shows the latest caption as a compact preview and keeps the join code one click away', async () => {
    await toStage()
    consentAndStart(); await tick(130)
    const caption = within(screen.getByLabelText('Latest caption'))
    expect(caption.getByText('Lily')).toBeTruthy(); expect(caption.getByText(/captions UI/)).toBeTruthy()
    expect(btn('Live transcript')).toBeTruthy()
    expect(screen.queryByText('View report')).toBeNull()
  })
})

describe('summary recovery', () => {
  const finish = async () => { consentAndStart(); await tick(60); fireEvent.click(btn('End')); fireEvent.click(btn('End')) }

  it('offers a retry when the summary fails, and shows it after the retry', async () => {
    await toStage({ failSummary: 1, summaryDelayMs: 40 })
    await finish(); await tick(300)
    expect(screen.getByRole('alert').textContent).toMatch(/summary isn't ready/i)
    fireEvent.click(btn(/try again/i)); await tick(300)
    expect(screen.getByRole('heading', { name: 'Summary' })).toBeTruthy()
  })

  it('never loads forever: after a while it says so and offers a retry', async () => {
    await toStage({ summaryDelayMs: 1e9 }, { summaryTimeoutMs: 500 })
    await finish(); await tick(300)
    expect(screen.getByText(/preparing your summary/i)).toBeTruthy()
    await tick(600)
    expect(screen.getByRole('alert').textContent).toMatch(/taking longer than expected/i)
    expect(btn(/try again/i)).toBeTruthy()
  })
})

describe('attendee', () => {
  it('joins with a code and reads the meeting in their own language, with the original underneath', async () => {
    mockApp()
    if (screen.queryByRole('button', { name: 'No, I’m joining' })) fireEvent.click(screen.getByRole('button', { name: 'No, I’m joining' }))
    typeInto(/your email/i, 'carlos@example.com'); typeInto(/i listen in/i, 'es')
    fireEvent.click(btn(/join with code/i)); typeInto(/meeting code/i, 'DEMO42')
    fireEvent.click(btn('Join'))
    expect(screen.getByRole('status').textContent).toMatch(/joining the meeting/i)
    await tick(2000)
    expect(screen.getByText(/Hola, soy Lily/)).toBeTruthy()
    expect(screen.getByText(/English: Hey, I'm Lily/)).toBeTruthy()
  })

  it('can scan a code, and the demo code stands in when there is no camera', async () => {
    mockApp()
    if (screen.queryByRole('button', { name: 'No, I’m joining' })) fireEvent.click(screen.getByRole('button', { name: 'No, I’m joining' }))
    typeInto(/your email/i, 'carlos@example.com')
    fireEvent.click(btn(/scan qr code/i))
    expect(screen.getByRole('dialog', { name: /scan the meeting code/i })).toBeTruthy()
    fireEvent.click(btn(/use a demo code/i))
    await tick(1500)
    expect(screen.getByTestId('listen-status')).toBeTruthy()
  })
})
