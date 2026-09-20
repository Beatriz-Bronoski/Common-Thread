import { useState } from 'react'
import { Button } from './Button'
import { useApp } from '../state/app'
import { LANGS } from '../lib/lang'
import { buildReportMarkdown, downloadText } from '../lib/report'

export function ReportOptions() {
  const { meeting, service, me } = useApp()
  const [file, setFile] = useState<File | null>(null)
  const [language, setLanguage] = useState<string>(me?.language ?? 'en')
  const [report, setReport] = useState<{ id: string; markdown: string; verification: { status: string }; emailReady: boolean } | null>(null)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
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
      <summary className="cursor-pointer font-semibold">Build from your template</summary>
      <p className="my-2 text-sm text-quiet">Attach a file and generate a report from this meeting. We follow its sections, not its exact page layout. Missing information is marked as not discussed.</p>
      <label className="block my-3">Attach a file
        <input className="block my-2" aria-label="Upload report template" type="file" accept=".pdf,.docx,.md,.txt" disabled={busy} onChange={e => {
          const selected = e.target.files?.[0]; setReport(null); setMessage(''); setFile(null)
          if (!selected) return
          if (selected.size > 2 * 1024 * 1024 || !selected.size) { setMessage('Choose a nonempty template up to 2 MB.'); return }
          if (!/\.(pdf|docx|md|txt)$/i.test(selected.name)) { setMessage('Choose a PDF, DOCX, Markdown or TXT file.'); return }
          setFile(selected)
        }} />
      </label>
      <p className="text-sm text-quiet">PDF, DOCX, Markdown or TXT · Up to 2 MB · 1–12 section headings. Scanned PDFs need OCR.</p>
      <a href="/templates/meeting-briefing.md" download className="text-sm underline">Download sample template</a>
      <label className="block my-2">Report language <select aria-label="Report language" value={language} disabled={busy} onChange={e => { setLanguage(e.target.value); setReport(null) }} className="rounded-xl border p-2 bg-surface">
        {LANGS.map(l => <option key={l.code} value={l.code}>{l.name}</option>)}
      </select></label>
      <Button disabled={busy || !file} onClick={() => void run(async () => {
        setReport(null)
        const data = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader()
          reader.onload = () => resolve(String(reader.result).split(',')[1])
          reader.onerror = () => reject(new Error('Could not read the file. Please attach it again.'))
          reader.readAsDataURL(file!)
        })
        setReport(await service.generateReport!(id, { template: 'upload', language, file: { name: file!.name, data } }))
      })}>{busy ? 'Generating preview…' : 'Generate preview'}</Button>
      {report && <div className="mt-4">
        <h3 role="status" className="font-semibold">Your preview is ready.</h3>
        <p className="text-sm">AI draft · Verification: {report.verification.status}. Check names, decisions and deadlines before using the report.</p>
        <pre className="my-3 max-h-96 overflow-auto whitespace-pre-wrap rounded-xl border p-4 text-sm">{report.markdown}</pre>
        <div className="flex flex-wrap gap-3">
          <Button onClick={() => void downloadText('formatted-report.md', report.markdown)}>Download formatted report</Button>
        </div>
      </div>}
    </details>}
    {message && <p role="status" className="mt-3 text-sm">{message}</p>}
  </section>
}
