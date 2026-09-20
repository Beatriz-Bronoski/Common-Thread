import { useState } from 'react'
import { Button } from './Button'
import { useApp } from '../state/app'
import { LANGS } from '../lib/lang'
import { buildReportMarkdown, downloadText } from '../lib/report'

export function ReportOptions() {
  const { meeting, service, me } = useApp()
  const [template, setTemplate] = useState('briefing')
  const [language, setLanguage] = useState<string>(me?.language ?? 'en')
  const [text, setText] = useState('')
  const [report, setReport] = useState<{ id: string; markdown: string; verification: { status: string }; emailReady: boolean } | null>(null)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [sent, setSent] = useState(false)
  if (!service.exportMeeting || !meeting.meetingId) return null
  const id = meeting.meetingId
  const run = async (work: () => Promise<void>) => {
    if (busy) return
    setBusy(true); setMessage('')
    try { await work() } catch (e) { setMessage(e instanceof Error ? e.message : 'Unable to complete this action. Please retry.') }
    finally { setBusy(false) }
  }
  const exportData = async (markdown: boolean) => {
    const data = await service.exportMeeting!(id)
    if (!markdown) { await downloadText('meeting-data.json', JSON.stringify(data, null, 2), 'application/json'); return }
    const transcript = (data.transcript ?? []).map((l: any) => `- [${Math.floor(l.tMs / 1000)}s] ${l.participantId} (${l.language}): ${l.text}`).join('\n')
    const summary = data.summary ? buildReportMarkdown(data.summary) : '# Meeting transcript\n\nAI summary unavailable. Original context follows.'
    await downloadText('meeting-context.md', summary + '\n\n## Original transcript\n' + transcript)
  }
  return <section className="mx-auto my-6 w-full max-w-4xl rounded-3xl border border-hair bg-surface p-5" aria-label="Report options">
    <h2 className="text-xl font-semibold">How would you like your report?</h2>
    <p className="my-2 text-sm text-quiet">Keep the original context, even if the AI summary is unavailable.</p>
    <div className="flex flex-wrap gap-3">
      <Button disabled={busy} onClick={() => void run(() => exportData(false))}>Download JSON</Button>
      <Button disabled={busy} onClick={() => void run(() => exportData(true))}>{meeting.summary ? 'Download Markdown + transcript' : 'Download transcript — Markdown'}</Button>
    </div>
    {me?.role === 'host' && service.generateReport && <details className="mt-5">
      <summary className="cursor-pointer font-semibold">Build from template and send</summary>
      <p className="my-2 text-sm text-quiet">Generate a draft in your language, review it, then download or email it to yourself. Generation uses AI credits; nothing is sent automatically.</p>
      <label className="block my-2">Template <select aria-label="Report template" value={template} disabled={busy} onChange={e => { setTemplate(e.target.value); setReport(null) }} className="rounded-xl border p-2 bg-surface">
        <option value="briefing">Meeting briefing</option><option value="project">Project update</option><option value="actions">Action plan</option><option value="custom">Upload / paste template</option>
      </select></label>
      <label className="block my-2">Report language <select aria-label="Report language" value={language} disabled={busy} onChange={e => { setLanguage(e.target.value); setReport(null) }} className="rounded-xl border p-2 bg-surface">
        {LANGS.map(l => <option key={l.code} value={l.code}>{l.name}</option>)}
      </select></label>
      {template === 'custom' && <div className="space-y-2">
        <a href="/templates/meeting-briefing.md" download className="underline">Download sample template</a>
        <p className="text-sm text-quiet">Use Markdown headings (#, ## or ###). Only headings define the report structure; body text is ignored.</p>
        <input aria-label="Upload report template" type="file" accept=".md,.txt" disabled={busy} onChange={e => { const file = e.target.files?.[0]; if (!file) return; void run(async () => { if (file.size > 12000) throw new Error('Choose a template smaller than 12 KB.'); setText(await file.text()); setReport(null) }) }} />
        <textarea aria-label="Template headings" maxLength={12000} value={text} disabled={busy} onChange={e => { setText(e.target.value); setReport(null) }} className="block w-full rounded-xl border bg-surface p-3" rows={5} placeholder="## Decisions&#10;## Next steps" />
      </div>}
      <Button disabled={busy} onClick={() => void run(async () => { setReport(null); setSent(false); setReport(await service.generateReport!(id, { template, language, text })) })}>{busy ? 'Working…' : 'Generate preview'}</Button>
      {report && <div className="mt-4">
        <p className="text-sm">AI draft · Verification: {report.verification.status}. Check names, decisions and deadlines before sending.</p>
        <pre className="my-3 max-h-96 overflow-auto whitespace-pre-wrap rounded-xl border p-4 text-sm">{report.markdown}</pre>
        <div className="flex flex-wrap gap-3">
          <Button onClick={() => void downloadText('formatted-report.md', report.markdown)}>Download formatted report</Button>
          <Button disabled={busy || sent || !report.emailReady} onClick={() => void run(async () => { const result = await service.sendGeneratedReport!(id, report.id); if (result.sent) { setSent(true); setMessage(`Sent to ${result.recipient}.`) } })}>{sent ? 'Sent' : 'Send this report to me'}</Button>
        </div>
        {!report.emailReady && <p className="mt-2 text-sm text-quiet">Email needs Resend setup. Your report is ready to download.</p>}
      </div>}
    </details>}
    {message && <p role="status" className="mt-3 text-sm">{message}</p>}
  </section>
}
