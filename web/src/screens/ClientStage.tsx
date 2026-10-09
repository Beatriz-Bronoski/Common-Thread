import { useMemo, useState } from 'react'
import { Button } from '../components/Button'
import { Chevron, Headphones } from '../components/Icon'
import { Logo } from '../components/Logo'
import { NoticeBar } from '../components/NoticeBar'
import { PlanPanel } from '../components/PlanPanel'
import { TimerPill } from '../components/TimerPill'
import { TranscriptView } from '../components/TranscriptPanel'
import { Waveform } from '../components/Waveform'
import { langName, langNative, langTag } from '../lib/lang'
import { playTestTone } from '../lib/sound'
import { useApp } from '../state/app'

function Toggle({ label, hint, checked, onChange }: { label: string; hint?: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="flex cursor-pointer items-center justify-between gap-4 py-2 text-[15px]">
      <span>{label}{hint && <span className="mt-0.5 block text-[12px] text-quiet">{hint}</span>}</span>
      <input type="checkbox" role="switch" checked={checked} onChange={(e) => onChange(e.target.checked)} className="peer sr-only" />
      <span aria-hidden className="relative h-6 w-11 shrink-0 rounded-full bg-track transition-colors peer-checked:bg-sky peer-focus-visible:outline peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-sky after:absolute after:left-0.5 after:top-0.5 after:h-5 after:w-5 after:rounded-full after:bg-white after:shadow after:transition-transform peer-checked:after:translate-x-5" />
    </label>
  )
}

type Listen = 'waiting' | 'reconnecting' | 'lost' | 'original' | 'muted' | 'pending' | 'listening'

export function ClientStage() {
  const { meeting, me, service, actions } = useApp()
  const [showOriginal, setShowOriginal] = useState(true)
  const [muted, setMuted] = useState(false)
  const [soundOk, setSoundOk] = useState<boolean | null>(null)
  const [panelOpen, setPanelOpen] = useState(false)
  const [highlight, setHighlight] = useState<string | null>(null)
  const live = meeting.phase === 'live'
  const lang = me?.language ?? 'en'
  const realAudio = service.capabilities.audio === 'real'
  const translating = realAudio || lang !== meeting.primaryLanguage
  const speaker = meeting.participants.find((p) => p.id === meeting.speakingId)
  const people = meeting.participants.filter((p) => !p.isMe)
  const nameOf = (p: { isHost: boolean; name: string | null; label: string }) => (p.isHost ? 'Host' : p.name ?? p.label)
  const open = panelOpen || !live

  // The one honest status line. Exactly one of these is true at a time, in this priority.
  const lastForeign = [...meeting.lines].reverse().find((l) => l.language !== lang)
  const captionPending = translating && !!lastForeign && !lastForeign.translations[lang]
  const audioTrouble = realAudio && translating && ['connecting', 'waiting', 'degraded', 'down', 'unavailable'].includes(meeting.audio)
  const status: Listen = useMemo(() => {
    if (meeting.connection === 'reconnecting') return 'reconnecting'
    if (meeting.connection === 'lost') return 'lost'
    if (!live) return 'waiting'
    if (!translating) return 'original'
    if (muted) return 'muted'
    if (captionPending || audioTrouble) return 'pending'
    return 'listening'
  }, [meeting.connection, live, translating, muted, captionPending, audioTrouble])
  const statusText: Record<Listen, string> = {
    waiting: 'Waiting for the host to start',
    reconnecting: 'Reconnecting…',
    lost: 'Connection lost',
    original: 'The meeting is in your language',
    muted: realAudio ? 'Translated audio muted' : 'Muted (demo preview: no audio plays)',
    pending: meeting.audio === 'connecting' ? 'Connecting audio…' : audioTrouble ? 'Spoken translation pending' : 'Translation pending',
    listening: realAudio ? `Listening in ${langName(lang)}` : `Reading in ${langName(lang)} (demo: audio is simulated)`,
  }

  const onMute = (v: boolean) => { setMuted(v); service.setListenMuted?.(v) }
  const panel = (
    <aside className="rounded-3xl border border-hair bg-surface p-4 sm:p-5" aria-label="Your listening settings">
      <h2 className="text-[17px] font-semibold">
        <button type="button" onClick={() => setPanelOpen(!panelOpen)} aria-expanded={open} className="flex w-full items-center justify-between text-left lg:pointer-events-none">
          Listening in {langNative(lang)}
          {live && <Chevron className={`shrink-0 text-quiet transition-transform lg:hidden ${open ? 'rotate-90' : ''}`} />}
        </button>
      </h2>
      <p className="mt-1 flex items-start gap-2 text-[14px] text-quiet">
        <Headphones className="mt-0.5 shrink-0" width={18} height={18} />
        {!live ? 'Put your headphones on. Translated audio starts when the host starts.'
          : !translating ? 'The meeting is in your language, so there is nothing to translate.'
          : realAudio ? 'Translated speech plays in your headphones. Captions show below.'
          : 'Demo: translated speech is simulated, so nothing plays. Read the captions.'}
      </p>
      {translating && (
        <div className={`${open ? 'block' : 'hidden'} mt-3 lg:block`}>
          <Button wide onClick={() => { service.unlockAudio?.(); setSoundOk(playTestTone()) }}>Test my headphones</Button>
          {soundOk === false && <p role="alert" className="mt-2 text-[13px] font-medium">Your browser blocked sound. Tap the button again, or check the volume.</p>}
          <div className="mt-2 divide-y divide-hair">
            <Toggle label="Mute translated audio" checked={muted} onChange={onMute}
              hint={realAudio ? undefined : 'Demo: no translated audio plays, so this only changes the status label.'} />
            <Toggle label="Show original text" checked={showOriginal} onChange={setShowOriginal} />
          </div>
        </div>
      )}
    </aside>
  )
  const plan = <PlanPanel plan={meeting.plan} lines={meeting.lines} participants={meeting.participants}
    onViewStatement={(id) => { setHighlight(null); setTimeout(() => setHighlight(id), 0) }} onDismiss={(id) => void actions.dismissPlan(id)} />

  return (
    <main className="mx-auto flex h-full max-w-6xl flex-col px-4 sm:px-6">
      <NoticeBar />
      <header className="flex shrink-0 items-center justify-between gap-3 pb-3 pt-5">
        <Logo />
        <div className="flex items-center gap-3">
          {live && <span className="flex items-center gap-2 text-[14px]"><span className="blink h-2 w-2 rounded-full bg-rec" />Live</span>}
          <TimerPill startedAt={meeting.startedAt} limitMs={meeting.limitMs} />
        </div>
      </header>

      <p role="status" data-testid="listen-status" data-status={status}
        className={`mb-3 inline-flex w-fit max-w-full items-center gap-2 rounded-full border px-3.5 py-1.5 text-[14px] font-medium ${status === 'pending' || status === 'lost' ? 'border-dashed border-ink/50' : 'border-hair'} bg-surface`}>
        {status === 'reconnecting' ? <span className="spin h-3.5 w-3.5 shrink-0 rounded-full border-2 border-hair border-t-[var(--sky)]" aria-hidden />
          : <span className={`h-2 w-2 shrink-0 rounded-full ${status === 'listening' ? 'bg-[var(--halo)]' : status === 'waiting' || status === 'muted' ? 'bg-quiet' : 'bg-ink'}`} aria-hidden />}
        <span className="min-w-0 break-words">{statusText[status]}</span>
        {status === 'lost' && <button type="button" onClick={() => void actions.reconnect()} className="ml-1 rounded-full border border-hair px-2.5 py-0.5 text-[13px] font-semibold hover:bg-hover">Try again</button>}
      </p>

      {!live ? (
        <div className="grid flex-1 place-items-center overflow-y-auto pb-6">
          <div className="flex w-full max-w-sm flex-col items-center gap-6 text-center">
            <div className="flex gap-3" aria-hidden>{[0, 1, 2].map((i) => <span key={i} className="orb blink h-8 w-8 rounded-full" style={{ animationDelay: `${i * 0.25}s` }} />)}</div>
            <div><h1 className="text-[24px] font-semibold tracking-tight">Waiting for the host to start</h1>
              <p className="mt-1.5 text-[15px] text-quiet">You're in. We'll begin the moment the host presses Start.</p></div>
            <div className="w-full text-left">{panel}</div>
          </div>
        </div>
      ) : (
        <div className="grid min-h-0 flex-1 gap-4 pb-4 lg:grid-cols-[1fr_320px] lg:gap-6">
          <section className="flex min-h-0 flex-col gap-3">
            <div className="flex items-center gap-4 rounded-3xl border border-hair bg-surface p-3 sm:p-4">
              <div className="flex shrink-0 -space-x-1" aria-label="People in the meeting">
                {people.slice(0, 8).map((p) => (
                  <span key={p.id} title={nameOf(p)} aria-label={`${nameOf(p)}, ${langName(p.language)}${meeting.speakingId === p.id ? ', speaking' : ''}`}
                    className={`orb ${p.language !== meeting.primaryLanguage ? 'orb-alt' : ''} relative grid h-11 w-11 place-items-center rounded-full text-[15px] font-semibold`}>
                    {meeting.speakingId === p.id && <span className="halo" aria-hidden />}
                    {nameOf(p)[0]}
                    <span aria-hidden className="absolute -right-1 -top-1 rounded-full border border-hair bg-surface px-1 text-[9px] font-bold text-ink">{langTag(p.language)}</span>
                  </span>
                ))}
                {people.length > 8 && <span className="grid h-11 w-11 place-items-center rounded-full border border-hair bg-surface text-[13px] font-semibold">+{people.length - 8}</span>}
              </div>
              <Waveform className="min-w-0 flex-1" level={meeting.level} active={live} bars={30} height={34} />
            </div>
            <p className="px-2 text-[14px] text-quiet" aria-live="off">
              {speaker ? <><span className="font-semibold text-ink">{nameOf(speaker)}</span> is speaking in {langName(speaker.language)}</> : 'Listening'}
            </p>
            <TranscriptView lines={meeting.lines} participants={meeting.participants} partial={meeting.partial} viewerLang={lang} showOriginal={showOriginal} highlightId={highlight} />
          </section>
          <div className="space-y-3 lg:self-start">{panel}{plan}</div>
        </div>
      )}
    </main>
  )
}
