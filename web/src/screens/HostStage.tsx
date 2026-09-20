import { useEffect, useRef, useState } from 'react'
import { Button } from '../components/Button'
import { ControlShape, type ControlState } from '../components/ControlShape'
import { Dialog } from '../components/Dialog'
import { CopyCode } from '../components/CopyCode'
import { Close, Qr } from '../components/Icon'
import { Logo } from '../components/Logo'
import { NoticeBar } from '../components/NoticeBar'
import { OrbitField } from '../components/OrbitField'
import { PlanPanel } from '../components/PlanPanel'
import { QRCodeSvg } from '../components/QRCodeSvg'
import { TimerPill } from '../components/TimerPill'
import { lineView, TranscriptPanel } from '../components/TranscriptPanel'
import { Waveform } from '../components/Waveform'
import { useElementSize } from '../hooks'
import { formatCode } from '../lib/code'
import { langName, langTag } from '../lib/lang'
import { controlSize } from '../lib/orbit'
import { useApp } from '../state/app'

const START_TIMEOUT_MS = 12_000

function CodeDialog({ code, url, onClose }: { code: string; url: string; onClose: () => void }) {
  return (
    <Dialog label="Meeting code" onClose={onClose}>
      <div className="rise relative w-full max-w-xs rounded-[28px] bg-surface p-6 text-center">
        <div className="mb-2 flex justify-end"><button type="button" onClick={onClose} aria-label="Close" className="rounded-full p-2 text-quiet hover:bg-hover"><Close /></button></div>
        <div className="flex justify-center"><QRCodeSvg value={url} size={210} label="QR code to join the meeting" /></div>
        <div className="mt-3 flex justify-center"><CopyCode code={code} /></div>
        <p className="mt-1 text-[14px] text-quiet">People who speak another language scan this to hear the meeting in theirs.</p>
      </div>
    </Dialog>
  )
}

export function HostStage() {
  const { meeting, actions, service } = useApp()
  const [areaRef, measured] = useElementSize<HTMLDivElement>()
  const area = measured.w > 0 && measured.h > 0 ? measured : { w: 900, h: 520 } // unmeasured (first paint, tests): a sensible default
  const barW = controlSize(area.w).w
  const qr = Math.min(168, Math.floor(area.h / 2 - 96))

  const [namesOpen, setNamesOpen] = useState(false)
  const [nameError, setNameError] = useState<string | null>(null)
  const [transcript, setTranscript] = useState(false)
  const [highlight, setHighlight] = useState<string | null>(null)
  const [codeOpen, setCodeOpen] = useState(false)
  const [confirmEnd, setConfirmEnd] = useState(false)
  const [consent, setConsent] = useState(false)
  const [startState, setStartState] = useState<'idle' | 'connecting'>('idle')
  const [startError, setStartError] = useState<string | null>(null)
  const [endState, setEndState] = useState<'idle' | 'ending'>('idle')
  const [endError, setEndError] = useState<string | null>(null)
  const starting = useRef(false)
  const ending = useRef(false)

  const live = meeting.phase === 'live'
  const ended = meeting.phase === 'ended'
  const control: ControlState = ended || endState === 'ending' ? 'ending' : live ? 'live' : startState === 'connecting' ? 'connecting' : 'idle'
  const speaker = meeting.participants.find((p) => p.id === meeting.speakingId)

  useEffect(() => { if (!confirmEnd) return; const t = setTimeout(() => setConfirmEnd(false), 6000); return () => clearTimeout(t) }, [confirmEnd])

  const failStart = (message: string) => { starting.current = false; setStartState('idle'); setStartError(message) }
  const onStart = async () => {
    if (starting.current || !consent) return // no duplicate submissions
    starting.current = true
    setStartError(null); setStartState('connecting')
    const err = await actions.start(consent) // the request goes out immediately; the shape just follows what happens
    if (err) failStart(err)
  }
  useEffect(() => { if (live) { starting.current = false; setStartState('idle') } }, [live])
  useEffect(() => { // still connecting after a while: say so instead of spinning forever
    if (startState !== 'connecting') return
    const t = setTimeout(() => failStart('Starting is taking too long. Check your connection and try again.'), START_TIMEOUT_MS)
    return () => clearTimeout(t)
  }, [startState])
  useEffect(() => { if (startState === 'connecting' && meeting.noticeError && meeting.notice) failStart(meeting.notice) }, [meeting.noticeError, meeting.notice, startState])

  const onEnd = async () => {
    if (ending.current) return
    ending.current = true
    setEndError(null); setConfirmEnd(false); setEndState('ending')
    const err = await actions.end() // stops the recording right away; the contraction is only how it looks
    if (err) { ending.current = false; setEndState('idle'); setEndError(err) }
  }

  const last = meeting.lines[meeting.lines.length - 1]
  const preview = meeting.partial
    ? { who: meeting.partial.participantId, text: meeting.partial.text, note: null as string | null, live: true }
    : last ? { who: last.participantId, ...(() => { const v = lineView(last, meeting.primaryLanguage); return { text: v.main, note: v.pending ? 'Original — translation pending.' : null } })(), live: false } : null
  const previewPerson = preview && meeting.participants.find((p) => p.id === preview.who)
  const unjoined = meeting.participants.filter((p) => p.needsSignIn)
  const showStatement = (id: string) => { setHighlight(id); setTranscript(true) }

  return (
    <main className="host-stage relative flex h-full min-h-[640px] flex-col overflow-hidden">
      {namesOpen && <Dialog label="Speaker names" onClose={() => setNamesOpen(false)}>
        <section className="w-full max-w-sm rounded-[28px] bg-surface p-6">
          <h2 className="text-xl font-semibold">Speaker names</h2>
          <p className="my-3 text-sm text-quiet">Take turns saying “My name is …” near the host’s microphone. You can also correct names here.</p>
          {meeting.participants.map(p => <form key={p.id} className="my-3 flex gap-2" onSubmit={async e => {
            e.preventDefault(); setNameError(null)
            const name = String(new FormData(e.currentTarget).get('name') ?? '').trim()
            try { await actions.rename(p.id, name) } catch { setNameError('Could not save. Check your connection and try again.') }
          }}>
            <input name="name" required maxLength={80} defaultValue={p.name ?? ''} placeholder={p.label} aria-label={`Name for ${p.name ?? p.label}`} className="min-w-0 flex-1 rounded-xl border border-hair bg-surface px-3 py-2" />
            <Button type="submit">Save</Button>
          </form>)}
          {nameError && <p role="alert">{nameError}</p>}
          <Button onClick={() => setNamesOpen(false)}>Done</Button>
        </section>
      </Dialog>}
      <header className="z-10 flex shrink-0 flex-wrap items-center justify-between gap-2 px-4 pb-2 pt-5 sm:px-6">
        <Logo />
        {service.renameParticipant && <Button variant="quiet" onClick={() => setNamesOpen(true)}>Speaker names</Button>}
        {live && meeting.code && (
          <button type="button" onClick={() => setCodeOpen(true)} className="flex h-10 items-center gap-2 whitespace-nowrap rounded-full border border-hair bg-surface px-3.5 text-[14px] hover:bg-hover" aria-label={`Meeting code ${formatCode(meeting.code)}. Show QR code`}>
            <Qr width={17} height={17} /><span className="hidden text-quiet sm:inline">Join code</span><span className="tnum font-semibold tracking-wider">{formatCode(meeting.code)}</span>
          </button>
        )}
      </header>

      {!live && !ended && meeting.code && meeting.joinUrl && (
        <section aria-label="Join this meeting" className="flex shrink-0 flex-col items-center gap-1 px-4 pt-4 sm:hidden">
          <QRCodeSvg value={meeting.joinUrl} size={136} label="QR code to join the meeting" />
          <CopyCode code={meeting.code} />
        </section>
      )}

      <div ref={areaRef} className="host-orbit relative min-h-[360px] flex-1">
        <OrbitField participants={meeting.participants} speakingId={meeting.speakingId} primaryLanguage={meeting.primaryLanguage} area={area} entrance
          onRemove={(id) => void actions.remove(id)} />

        <div className="pointer-events-none absolute inset-0">
          <div className="pointer-events-auto absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2">
            <div className="enter" style={{ ['--i' as string]: 0 }}>
              <ControlShape state={control} width={barW}
                idle={
                  <button type="button" onClick={() => void onStart()} disabled={!consent || startState === 'connecting'} aria-busy={startState === 'connecting'}
                    className="h-full w-full rounded-full text-[18px] font-semibold text-sky-ink transition-opacity disabled:cursor-not-allowed disabled:opacity-60">
                    Start meeting
                  </button>}
                live={
                  <div className="flex h-full w-full items-center gap-3 pl-5 pr-2.5 sm:gap-4 sm:pl-6 sm:pr-3">
                    {confirmEnd ? (
                      <>
                        <span className="flex-1 text-[15px] font-medium">End the meeting?</span>
                        <Button variant="ghost" className="h-10 px-3" onClick={() => setConfirmEnd(false)}>Keep going</Button>
                        <Button variant="primary" className="h-10 px-4" onClick={() => void onEnd()}>End</Button>
                      </>
                    ) : (
                      <>
                        <span className="flex items-center gap-2 text-[15px] font-medium"><span className="blink h-2.5 w-2.5 rounded-full bg-rec" />Recording</span>
                        <Waveform className="min-w-[32px] flex-1" level={meeting.level} active={live} bars={36} height={40} />
                        <span className="hidden w-20 text-right text-[14px] text-quiet md:block" aria-live="off">{speaker ? langName(speaker.language) : 'Listening'}</span>
                        <Button variant="quiet" className="h-10 px-4 sm:px-5" onClick={() => setConfirmEnd(true)}>End</Button>
                      </>
                    )}
                  </div>} />
            </div>
          </div>

          {/* Before the meeting starts: how people join, above the control, and the consent line below it. The control never moves. */}
          <div className="absolute left-1/2 hidden -translate-x-1/2 text-center transition-opacity duration-300 sm:block" style={{ bottom: 'calc(50% + 48px)', opacity: control === 'idle' || control === 'connecting' ? 1 : 0, pointerEvents: control === 'idle' ? 'auto' : 'none' }} inert={control !== 'idle'}>
            {meeting.code && meeting.joinUrl && (
              <div className="enter flex flex-col items-center" style={{ ['--i' as string]: 1 }}>
                {qr >= 96 ? <QRCodeSvg value={meeting.joinUrl} size={qr} label="QR code to join the meeting" />
                  : <Button variant="quiet" className="h-10" onClick={() => setCodeOpen(true)}><Qr />Show QR code</Button>}
                <CopyCode code={meeting.code} />
              </div>
            )}
          </div>
          <div className="absolute left-1/2 w-[min(440px,88%)] -translate-x-1/2 text-center transition-opacity duration-300" style={{ top: 'calc(50% + 48px)', opacity: control === 'idle' ? 1 : 0, pointerEvents: control === 'idle' ? 'auto' : 'none' }} inert={control !== 'idle'}>
            <label className="mx-auto flex max-w-md cursor-pointer items-start justify-center gap-3 text-left text-[14px] text-quiet">
              <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} className="mt-0.5 h-5 w-5 shrink-0 accent-[var(--sky)]" />
              Everyone here knows this meeting is recorded, transcribed and translated.
            </label>
            {startError && <p role="alert" className="mt-2 text-[14px] font-medium">{startError} <span className="font-normal text-quiet">Press Start meeting to try again.</span></p>}
          </div>
          {control === 'live' && endError && (
            <p role="alert" className="pointer-events-auto absolute left-1/2 w-[min(440px,88%)] -translate-x-1/2 text-center text-[14px] font-medium" style={{ top: 'calc(50% + 48px)' }}>
              {endError} <span className="font-normal text-quiet">The meeting is still recording. Press End to try again.</span>
            </p>
          )}
        </div>
      </div>

      {unjoined.length > 0 && (
        <p className="px-4 pb-1 text-center text-[13px] text-quiet sm:px-6">
          {unjoined.slice(0, 2).map((p) => `${p.name ?? p.label} speaks ${langName(p.language)}`).join(' and ')}{unjoined.length > 2 ? ` and ${unjoined.length - 2} more` : ''} and hasn't joined with the code.{' '}
          <button type="button" onClick={() => setCodeOpen(true)} className="font-semibold text-ink underline underline-offset-4">Show the code</button>
        </p>
      )}

      <div className="enter px-4 pb-2 sm:px-6" style={{ ['--i' as string]: 4 }}>
        <div className="mx-auto min-h-[60px] max-w-3xl rounded-2xl border border-hair bg-surface px-4 py-2.5" aria-label="Latest caption">
          {preview ? (
            <>
              <p className="flex items-center gap-2 text-[12px] text-quiet">
                <span className="font-semibold text-ink">{previewPerson ? (previewPerson.isHost ? 'Host' : previewPerson.name ?? previewPerson.label) : 'Someone'}</span>
                {previewPerson && <span className="rounded-full border border-hair px-1.5 text-[11px] font-bold text-ink">{langTag(previewPerson.language)}</span>}
                {preview.live && <span>speaking</span>}
              </p>
              <p className="line-clamp-2 break-words text-[15px] leading-snug">{preview.text}</p>
              {preview.note && <p className="text-[12px] text-quiet">{preview.note}</p>}
            </>
          ) : <p className="text-[14px] text-quiet">{live ? 'Listening. Captions appear here as people speak.' : 'Captions will appear here once the meeting starts.'}</p>}
        </div>
      </div>

      <footer className="enter flex flex-wrap items-center justify-between gap-2 px-4 pb-4 sm:px-6" style={{ ['--i' as string]: 5 }}>
        <div className="flex flex-wrap items-center gap-2">
          <Button onClick={() => { setHighlight(null); setTranscript(true) }} className="h-10">Live transcript</Button>
          <PlanPanel overlay sheet={area.w < 640} plan={meeting.plan} lines={meeting.lines} participants={meeting.participants} onViewStatement={showStatement} onDismiss={(id) => void actions.dismissPlan(id)} />
        </div>
        <TimerPill startedAt={meeting.startedAt} limitMs={meeting.limitMs} />
      </footer>

      <NoticeBar />
      <TranscriptPanel open={transcript} onClose={() => setTranscript(false)} lines={meeting.lines} participants={meeting.participants} partial={meeting.partial}
        viewerLang={meeting.primaryLanguage} highlightId={highlight} />
      {codeOpen && meeting.code && meeting.joinUrl && <CodeDialog code={meeting.code} url={meeting.joinUrl} onClose={() => setCodeOpen(false)} />}
      <span className="sr-only">{service.capabilities.auth === 'demo' ? 'Demo mode' : ''}</span>
    </main>
  )
}
