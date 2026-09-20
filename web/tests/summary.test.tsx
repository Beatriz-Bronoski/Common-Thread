import { fireEvent, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ServiceError, type EmailResult } from '../src/services/types'
import type { Summary, TranscriptLine } from '../src/types'
import { makeService, mountApp, tick } from './support'

beforeEach(() => { vi.useFakeTimers(); history.replaceState({}, '', '/'); (Element.prototype as any).scrollIntoView = vi.fn(); (Element.prototype as any).scrollTo = vi.fn() })
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks() })

const line = (id: string, text: string): TranscriptLine => ({ id, participantId: 'host', text, language: 'en', translations: {}, tMs: 2000 })
const summary = (over: Partial<Summary> = {}): Summary => ({ title: 'Team sync', startedAt: 0, durationMs: 90_000,
  participants: [{ id: 'host', name: 'Yash', language: 'en', talkMs: 240_000, contributions: 9, points: ['We ship first.'] },
                 { id: 'p1', name: 'Ana', language: 'pt', talkMs: 5_000, contributions: 1, points: [] }],
  decisions: [], actions: [], openQuestions: [], flagged: [], ...over })

async function toSummary(s: Summary, lines: TranscriptLine[] = [], service = makeService()) {
  mountApp(service.service)
  if (screen.queryByRole('button', { name: 'Yes' })) fireEvent.click(screen.getByRole('button', { name: 'Yes' }))
  fireEvent.click(screen.getByRole('button', { name: /sign in with google/i })); await tick(20)
  for (const l of lines) await service.emit({ type: 'transcript.final', line: l })
  await service.emit({ type: 'meeting.phase', phase: 'ended' }); await tick(20)
  expect(screen.getByText(/preparing your summary/i)).toBeTruthy()
  await service.emit({ type: 'summary.ready', summary: s }); await tick(20)
  return service
}

describe('summary', () => {
  it('gives every section a clear empty state, and never hides "Needs a check"', async () => {
    await toSummary(summary())
    for (const t of ['No decisions were recorded.', 'No action items were recorded.', 'No open questions.', 'Nothing needs a check.']) expect(screen.getByText(t)).toBeTruthy()
    expect(screen.getByRole('heading', { name: 'Needs a check' })).toBeTruthy()
  })

  it('draws every participant bubble the same size and shows speaking time as a small label', async () => {
    await toSummary(summary())
    const bubbles = screen.getAllByRole('button', { name: /speaking$/ })
    expect(bubbles).toHaveLength(2)
    const sizes = bubbles.map((b) => (b.firstElementChild as HTMLElement).style.width)
    expect(new Set(sizes).size).toBe(1)                                                             // 4 minutes and 5 seconds of talking: same size
    expect(screen.getByText('04:00 speaking')).toBeTruthy(); expect(screen.getByText('00:05 speaking')).toBeTruthy()
  })

  it('links an item to its statement only when that line really is in the transcript', async () => {
    const s = summary({ decisions: [{ text: 'Ship the dashboard first.', by: 'Yash', evidence: ['l1'] }, { text: 'Use blue.', by: 'Yash', evidence: ['ghost'] }, { text: 'No evidence.', by: 'Yash' }] })
    await toSummary(s, [line('l1', 'We ship the dashboard first.')])
    const links = screen.getAllByRole('button', { name: 'View statement' })
    expect(links).toHaveLength(1)
    expect(links[0].closest('li')!.textContent).toContain('Ship the dashboard first.')
    fireEvent.click(links[0])
    const dlg = screen.getByRole('dialog', { name: 'Transcript' })
    expect(dlg.querySelector('[data-line="l1"]')!.className).toMatch(/flash/)
    expect(within(dlg).getByText('We ship the dashboard first.')).toBeTruthy()
  })

  it('offers Download report and an explicit email button, and sends nothing on its own', async () => {
    const svc = await toSummary(summary())
    expect(screen.getByRole('button', { name: /download report/i })).toBeTruthy()
    await tick(5000)
    expect(svc.fns.emailReport).not.toHaveBeenCalled()
  })
})

describe('summary email', () => {
  const send = () => fireEvent.click(screen.getByRole('button', { name: /email reports/i }))
  async function withEmail(result: () => Promise<EmailResult>) {
    const svc = makeService(); svc.fns.emailReport.mockImplementation(result)
    await toSummary(summary(), [], svc); return svc
  }

  it('shows sending, disables the button, and does not send twice', async () => {
    let done!: (r: EmailResult) => void
    const svc = await withEmail(() => new Promise((r) => { done = r }))
    send(); await tick(5)
    const busy = screen.getByRole('button', { name: 'Sending…' })
    expect((busy as HTMLButtonElement).disabled).toBe(true)
    fireEvent.click(busy)
    expect(svc.fns.emailReport).toHaveBeenCalledTimes(1)
    await tick(0); done({ scope: 'everyone', sent: 3, skipped: 0 }); await tick(5)
    expect(screen.getByText('Sent to everyone with a report (3).')).toBeTruthy()
  })
  it('claims "everyone" only when the backend confirmed everyone', async () => {
    await withEmail(async () => ({ scope: 'partial', sent: 2, skipped: 1 })); send(); await tick(5)
    const note = screen.getByText(/^Sent to 2\./)
    expect(note.textContent).toMatch(/1 could not be sent/); expect(note.textContent).not.toMatch(/everyone/i)
  })
  it('says a personal copy went to the person, and labels the demo service as sending nothing', async () => {
    await withEmail(async () => ({ scope: 'self', sent: 1, skipped: 0, simulated: true })); send(); await tick(5)
    expect(screen.getByText('Sent to host@x.com. Demo: nothing was actually sent.')).toBeTruthy()
  })
  it('reports a failure honestly and lets them try again', async () => {
    let n = 0
    await withEmail(async () => { if (n++ === 0) throw new ServiceError("The email service didn't respond."); return { scope: 'everyone', sent: 2, skipped: 0 } })
    send(); await tick(5)
    expect(screen.getByText("Not sent. The email service didn't respond.")).toBeTruthy()
    expect(screen.queryByText(/^Sent to/)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Try sending again' })); await tick(5)
    expect(screen.getByText('Sent to everyone with a report (2).')).toBeTruthy()
  })
})

describe('report choices', () => {
  it('keeps exports available without a summary and generates an uploaded template preview without sending email', async () => {
    const generateReport = vi.fn(async () => ({ id: 'r1', markdown: '# Briefing\nReviewed draft', verification: { status: 'passed' }, emailReady: true }))
    const sendGeneratedReport = vi.fn(async () => ({ sent: true, recipient: 'host@x.com' }))
    const svc = makeService({ exportMeeting: async () => ({ transcript: [] }), generateReport, sendGeneratedReport })
    mountApp(svc.service)
    fireEvent.click(screen.getByRole('button', { name: 'Yes' }))
    fireEvent.click(screen.getByRole('button', { name: /sign in with google/i })); await tick(20)
    svc.emit({ type: 'meeting.phase', phase: 'ended' }); await tick(20)
    expect(screen.getByRole('button', { name: 'Download JSON' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Download transcript — Markdown' })).toBeTruthy()
    fireEvent.click(screen.getByText('Build from your template'))
    expect(screen.getByRole('button', { name: 'Generate preview' }).hasAttribute('disabled')).toBe(true)
    fireEvent.change(screen.getByLabelText('Upload report template'), { target: { files: [new File(['## Decisions'], 'briefing.md')] } })
    const reader = vi.spyOn(FileReader.prototype, 'readAsDataURL').mockImplementation(function (this: FileReader) {
      Object.defineProperty(this, 'result', { value: 'data:text/plain;base64,IyMgRGVjaXNpb25z' })
      this.onload?.(new ProgressEvent('load') as ProgressEvent<FileReader>)
    })
    fireEvent.change(screen.getByLabelText('Report language'), { target: { value: 'pt' } })
    fireEvent.click(screen.getByRole('button', { name: 'Generate preview' })); await tick(20)
    expect(generateReport).toHaveBeenCalledWith('m1', { template: 'upload', language: 'pt', file: { name: 'briefing.md', data: 'IyMgRGVjaXNpb25z' } })
    expect(screen.getByText(/Reviewed draft/)).toBeTruthy()
    expect(sendGeneratedReport).not.toHaveBeenCalled()
    expect(screen.getByText('Your preview is ready.')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Send this report to me' })).toBeNull()
    reader.mockRestore()
  })
})
