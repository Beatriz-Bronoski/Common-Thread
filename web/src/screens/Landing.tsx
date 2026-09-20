import { useState, type FormEvent } from 'react'
import { Button } from '../components/Button'
import { Google, Qr, Text } from '../components/Icon'
import { Logo } from '../components/Logo'
import { ScannerModal } from '../components/ScannerModal'
import { formatCode, isEmail, isValidCode, normalizeCode } from '../lib/code'
import { LANGS, type Lang } from '../lib/lang'
import { useApp } from '../state/app'

const field = 'h-12 w-full rounded-2xl border border-hair bg-surface px-4 text-[16px] text-ink placeholder:text-quiet/70 focus:border-sky'

export function Landing({ demo }: { demo: boolean }) {
  const { actions, error, errorScope, draft, service } = useApp()
  const { email, language, code, codeOpen } = draft // kept in the app state, so a failed join never empties the form
  const [role, setRole] = useState<'host' | 'guest' | null>(() => codeOpen || errorScope === 'join' ? 'guest' : errorScope === 'host' ? 'host' : null)
  const [scanning, setScanning] = useState(false)
  const emailOk = isEmail(email)
  const demoAuth = service.capabilities.auth === 'demo'
  const submit = (e: FormEvent) => { e.preventDefault(); if (emailOk && isValidCode(code)) void actions.join() }
  const scanned = (c: string) => {
    setScanning(false)
    actions.setDraft({ code: c, codeOpen: true })
    if (emailOk) setTimeout(() => void actions.join(), 0) // the draft above is applied by the time this runs
  }
  const tag = demoAuth ? ' (demo mode, no real Google account)' : ''

  return (
    <main className="relative flex min-h-full flex-col items-center justify-center px-6 py-20">
      <Logo className="absolute left-6 top-6" />
      {role === null && <section className="rise w-full max-w-sm text-center" aria-labelledby="role-h">
        <h1 id="role-h" className="text-[26px] font-semibold tracking-tight">Are you the host?</h1>
        <p className="mt-2 text-[15px] text-quiet">Everyone hears the room in their own language.</p>
        <div className="mt-6 grid grid-cols-2 gap-3">
          <Button variant="primary" onClick={() => setRole('host')}>Yes</Button>
          <Button onClick={() => setRole('guest')}>No, I’m joining</Button>
        </div>
      </section>}
      {role !== null && <button className="mb-6 text-sm text-quiet hover:text-ink" onClick={() => setRole(null)}>← Back</button>}
      {role === 'host' && <section aria-labelledby="host-h" className="w-full max-w-sm text-center">
        <h1 id="host-h" className="text-[26px] font-semibold tracking-tight">Host a meeting</h1>
        <p className="mt-1 text-[15px] text-quiet">Everyone hears the room in their own language.</p>
        <div className="mt-5 flex flex-col gap-3">
          <Button variant="primary" wide aria-label={`Sign in with Google${tag}`} onClick={() => void actions.hostSignIn()}><Google />Sign in</Button>
          <Button wide aria-label={`Sign up with Google${tag}`} onClick={() => void actions.hostSignIn()}><Google />Sign up</Button>
        </div>
        {demoAuth && <p className="mt-3 text-[13px] text-quiet"><span className="mr-1.5 rounded-full border border-dashed border-ink/40 px-2 py-px text-[11px] font-semibold text-ink">Demo</span>Demo sign-in. No real Google account is used.</p>}
        {error && errorScope === 'host' && <p role="alert" className="mt-4 text-[14px] font-medium">{error}</p>}
      </section>}

      {role === 'guest' && <section aria-labelledby="join-h" className="w-full max-w-sm">
        <h2 id="join-h" className="text-center text-[22px] font-semibold tracking-tight">Join a meeting</h2>
        <form onSubmit={submit} className="mt-4 space-y-3">
          <div>
            <label htmlFor="email" className="mb-1.5 block text-[14px] font-semibold">Your email</label>
            <input id="email" type="email" inputMode="email" autoComplete="email" value={email} onChange={(e) => actions.setDraft({ email: e.target.value })}
              className={field} aria-describedby="email-help" aria-invalid={email.length > 0 && !emailOk} />
            <p id="email-help" className="mt-1.5 text-[13px] text-quiet">Enter your email</p>
          </div>
          <div className="flex items-center gap-3 text-[14px] text-quiet">
            <label htmlFor="lang" className="whitespace-nowrap">I listen in</label>
            <select id="lang" value={language} onChange={(e) => actions.setDraft({ language: e.target.value as Lang })}
              className="h-10 min-w-0 flex-1 rounded-full border border-hair bg-surface px-4 text-[14px] text-ink">
              {LANGS.map((l) => <option key={l.code} value={l.code}>{l.name === l.native ? l.name : `${l.name} (${l.native})`}</option>)}
            </select>
          </div>

          <p className="text-[12px] text-quiet">This is your listening language. Speech in the room is detected automatically.</p>
          {codeOpen && (
            <div className="rise">
              <label htmlFor="code" className="sr-only">Meeting code</label>
              <input id="code" autoFocus autoComplete="off" autoCapitalize="characters" spellCheck={false} placeholder="Meeting code" value={formatCode(code)}
                onChange={(e) => actions.setDraft({ code: normalizeCode(e.target.value) })}
                className={`${field} tnum text-center text-[20px] tracking-[0.2em] placeholder:text-[16px] placeholder:tracking-normal`} />
            </div>
          )}
          {error && errorScope === 'join' && <p role="alert" className="text-[14px] font-medium">{error}</p>}

          <div className="grid grid-cols-2 gap-3 pt-1">
            {codeOpen
              ? <Button type="submit" variant="primary" disabled={!emailOk || !isValidCode(code)}>Join</Button>
              : <Button type="button" variant="primary" disabled={!emailOk} onClick={() => actions.setDraft({ codeOpen: true })}><Text />Join with code</Button>}
            <Button type="button" disabled={!emailOk} onClick={() => setScanning(true)}><Qr />Scan QR code</Button>
          </div>
          {demo && codeOpen && <p className="text-center text-[13px] text-quiet">Prototype: any 6 letters or numbers start a demo meeting, for example DEMO42.</p>}
          <p className="text-center text-[12px] text-quiet">By joining you agree to be recorded and translated in this meeting.</p>
        </form>
      </section>}
      {scanning && <ScannerModal onClose={() => setScanning(false)} onCode={scanned} demoCode={demo ? 'DEMO42' : undefined} />}
    </main>
  )
}
