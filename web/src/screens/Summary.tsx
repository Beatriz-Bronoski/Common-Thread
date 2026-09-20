import { useEffect, useState } from 'react'
import { ReportOptions } from '../components/ReportOptions'
import { Bubble } from '../components/Bubble'
import { Button } from '../components/Button'
import { Download, Mail } from '../components/Icon'
import { Logo } from '../components/Logo'
import { TranscriptPanel } from '../components/TranscriptPanel'
import { durationLabel, mmss } from '../lib/format'
import { langName } from '../lib/lang'
import { buildReportMarkdown, downloadText } from '../lib/report'
import { useApp } from '../state/app'
import type { Summary as SummaryData } from '../types'

const BUBBLE = 88 // everyone the same size: speaking more does not make anyone bigger
const H = 'text-[13px] font-semibold text-quiet'

function Pending({ failed, onRetry, onRestart }: { failed: string | null; onRetry: () => void; onRestart: () => void }) {
  return (
    <main className="relative grid min-h-full place-items-center px-6">
      <Logo className="absolute left-6 top-6" />
      {failed ? (
        <div role="alert" className="rise max-w-sm text-center">
          <h1 className="text-[22px] font-semibold tracking-tight">The summary isn't ready</h1>
          <p className="mt-2 text-[15px] text-quiet">{failed} Your recording and transcript are not lost.</p>
          <div className="mt-5 flex justify-center gap-3"><Button variant="primary" onClick={onRetry}>Try again</Button><Button variant="ghost" onClick={onRestart}>Start over</Button></div>
        </div>
      ) : (
        <div role="status" aria-live="polite" className="rise flex flex-col items-center gap-6">
          <div className="flex items-center gap-3" aria-hidden>{[0, 1, 2].map((i) => <span key={i} className={`orb ${i === 2 ? 'orb-alt' : ''} blink h-5 w-5 rounded-full`} style={{ animationDelay: `${i * 0.22}s` }} />)}</div>
          <p className="text-[17px] text-quiet">Preparing your summary<span className="blink">…</span></p>
        </div>
      )}
    </main>
  )
}

export function Summary() {
  const { meeting, me, actions, email, summaryTimeoutMs } = useApp()
  const s: SummaryData | null = meeting.summary
  const [picked, setPicked] = useState<string | null>(null)
  const [timedOut, setTimedOut] = useState(false)
  const [viewing, setViewing] = useState<string | null>(null)
  const isHost = me?.role === 'host'

  useEffect(() => { // never an endless loading screen
    if (s || meeting.summaryFailed) return
    const t = setTimeout(() => setTimedOut(true), summaryTimeoutMs)
    return () => clearTimeout(t)
  }, [s, meeting.summaryFailed, summaryTimeoutMs])
  useEffect(() => { if (s) setTimedOut(false) }, [s])

  if (!s) {
    const failed = meeting.summaryFailed ?? (timedOut ? 'This is taking longer than expected.' : null)
    return <><ReportOptions /><Pending failed={failed} onRetry={() => { setTimedOut(false); void actions.retrySummary() }} onRestart={actions.restart} /></>
  }

  const chosen = s.participants.find((p) => p.id === picked)
  const known = (ids?: string[]) => (ids ?? []).filter((id) => meeting.lines.some((l) => l.id === id)) // only lines we really have
  const Evidence = ({ ids }: { ids?: string[] }) => {
    const ok = known(ids)
    return ok.length ? <button type="button" onClick={() => setViewing(ok[0])} className="ml-2 whitespace-nowrap text-[13px] font-semibold text-ink underline underline-offset-4">View statement</button> : null
  }
  const Empty = ({ children }: { children: string }) => <li className="text-quiet">{children}</li>

  const r = email.result
  const emailNote = email.status === 'sent' && r ? (
    r.scope === 'self' ? `Sent to ${me?.email}.`
    : r.scope === 'everyone' ? `Sent to everyone with a report (${r.sent}).`
    : `Sent to ${r.sent}. ${r.skipped} could not be sent because they have no email or report.`
  ) + (r.simulated ? ' Demo: nothing was actually sent.' : '') : null

  return (
    <main className="mx-auto min-h-full max-w-6xl px-4 pb-16 sm:px-6">
      <header className="flex items-center justify-between py-5"><Logo /><Button variant="ghost" onClick={actions.restart}>Start over</Button></header>
      <ReportOptions />
      <div className="mt-4 flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-[34px] font-semibold tracking-tight">Summary</h1>
          <p className="mt-1 break-words text-[15px] text-quiet">{s.title}. {durationLabel(s.durationMs)}, {s.participants.length} {s.participants.length === 1 ? 'person' : 'people'}.</p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <Button variant="primary" onClick={() => void downloadText('meeting-report.md', buildReportMarkdown(s, me?.name))}><Download />Download report</Button>
          <Button onClick={() => void actions.emailReport()} disabled={email.status === 'sending' || email.status === 'sent'} aria-busy={email.status === 'sending'}>
            <Mail />{email.status === 'sending' ? 'Sending…' : email.status === 'sent' ? 'Sent' : email.status === 'failed' ? 'Try sending again' : isHost ? 'Email reports' : 'Email me this report'}
          </Button>
        </div>
      </div>
      <p role="status" className={`mt-3 min-h-5 text-[14px] ${email.status === 'failed' ? 'font-medium' : 'text-ok'}`}>
        {email.status === 'sending' ? 'Sending…' : emailNote}
        {email.status === 'failed' && <>Not sent. {email.error}</>}
      </p>

      <div className="mt-8 grid gap-12 lg:grid-cols-[minmax(300px,440px)_1fr]">
        <section aria-labelledby="who-h">
          <h2 id="who-h" className={H}>Who spoke. Tap a bubble to see what they said.</h2>
          {s.participants.length === 0 ? <p className="mt-4 text-quiet">Nobody spoke.</p> : (
            <ul className="mt-6 flex flex-wrap gap-x-5 gap-y-8">
              {s.participants.map((p) => (
                <li key={p.id} className="flex w-[88px] flex-col items-center">
                  <button type="button" onClick={() => setPicked(picked === p.id ? null : p.id)} aria-pressed={picked === p.id}
                    aria-label={`${p.name}, ${langName(p.language)}, ${p.contributions} contributions, ${mmss(p.talkMs)} speaking`}
                    className={`rounded-full ${picked === p.id ? 'ring-2 ring-sky ring-offset-4 ring-offset-mist' : ''}`}>
                    <Bubble name={p.name} language={p.language} primaryLanguage={meeting.primaryLanguage} size={BUBBLE} />
                  </button>
                  <span className="tnum mt-3 text-[12px] text-quiet">{mmss(p.talkMs)} speaking</span>
                </li>
              ))}
            </ul>
          )}
          {chosen && (
            <div className="rise mt-6">
              <h3 className="text-[15px] font-semibold">{chosen.name} said</h3>
              {chosen.points.length ? <ul className="mt-2 space-y-2 text-[15px] text-quiet">{chosen.points.map((t, i) => <li key={i} className="break-words">{t}</li>)}</ul> : <p className="mt-2 text-[15px] text-quiet">Nothing recorded.</p>}
            </div>
          )}
        </section>

        <div className="space-y-9">
          <section aria-labelledby="dec-h"><h2 id="dec-h" className={H}>Decisions</h2>
            <ul className="mt-2 space-y-1.5 text-[17px]">{s.decisions.length ? s.decisions.map((d, i) => <li key={i} className="break-words">{d.text} <span className="text-quiet">{d.by}</span><Evidence ids={d.evidence} /></li>) : <Empty>No decisions were recorded.</Empty>}</ul></section>
          <section aria-labelledby="act-h"><h2 id="act-h" className={H}>Action items</h2>
            {s.actions.length ? (
              <ul className="mt-2 divide-y divide-hair">{s.actions.map((a, i) => (
                <li key={i} className="grid grid-cols-[5.5rem_1fr] items-baseline gap-x-3 gap-y-0.5 py-2.5 text-[17px] sm:grid-cols-[5.5rem_1fr_auto]">
                  <span className="break-words font-semibold">{a.owner}</span>
                  <span className="break-words">{a.text}<Evidence ids={a.evidence} /></span>
                  <span className="col-start-2 text-[14px] text-quiet sm:col-start-3">{a.deadline ?? 'Deadline not discussed'}</span></li>))}</ul>
            ) : <ul className="mt-2 text-[17px]"><Empty>No action items were recorded.</Empty></ul>}</section>
          <section aria-labelledby="open-h"><h2 id="open-h" className={H}>Open questions</h2>
            <ul className="mt-2 space-y-1.5 text-[17px]">{s.openQuestions.length ? s.openQuestions.map((q, i) => <li key={i} className="break-words">{q.text}<Evidence ids={q.evidence} /></li>) : <Empty>No open questions.</Empty>}</ul></section>
          <section aria-labelledby="chk-h" className="border-l-2 border-dashed border-ink/40 pl-4"><h2 id="chk-h" className="text-[13px] font-semibold text-ink">Needs a check</h2>
            <ul className="mt-2 space-y-1.5 text-[17px]">{s.flagged.length ? s.flagged.map((f, i) => <li key={i} className="break-words">{f.text} <span className="text-quiet">{f.note}</span><Evidence ids={f.evidence} /></li>) : <Empty>Nothing needs a check.</Empty>}</ul></section>
        </div>
      </div>
      <p className="mt-14 text-[13px] text-quiet">Written by AI from the meeting transcript. Check anything important.</p>

      <TranscriptPanel open={viewing !== null} onClose={() => setViewing(null)} title="Transcript" lines={meeting.lines} participants={meeting.participants}
        partial={null} viewerLang={meeting.primaryLanguage} highlightId={viewing} />
    </main>
  )
}
