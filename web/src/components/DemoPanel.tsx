import { useState } from 'react'
import { demoOf } from '../services/mock'
import type { MeetingService } from '../services/types'

/** Prototype-only controls. Not rendered with the real service. */
export function DemoPanel({ service, onRestart, onEnd, live, lobby }: { service: MeetingService; onRestart: () => void; onEnd: () => void; live: boolean; lobby: boolean }) {
  const [open, setOpen] = useState(false)
  const [dark, setDark] = useState(false)
  const [scenario, setScenario] = useState(demoOf(service)?.scenario() ?? 'standup')
  const demo = demoOf(service)
  const item = 'block w-full rounded-lg px-3 py-2 text-left text-[13px] text-ink hover:bg-hover disabled:opacity-40'
  return (
    <div className="fixed left-1/2 top-[3px] z-30 -translate-x-1/2 text-[13px]">
      <button type="button" onClick={() => setOpen(!open)} aria-expanded={open}
        className="rounded-full border border-dashed border-hair bg-surface/80 px-2.5 py-0 text-[11px] leading-5 text-quiet backdrop-blur hover:text-ink">Demo controls</button>
      {open && (
        <div className="rise mt-2 w-56 rounded-2xl border border-hair bg-surface p-1.5 shadow-lg">
          <button type="button" className={item} onClick={() => { const d = !dark; setDark(d); document.documentElement.dataset.theme = d ? 'dark' : 'light' }}>{dark ? 'Light theme' : 'Dark theme'}</button>
          <label className="block px-3 py-2 text-[12px] text-quiet">Scenario (before starting)
            <select disabled={!lobby} value={scenario} onChange={(e) => { const id = e.target.value as 'standup' | 'dinner'; setScenario(id); demo?.setScenario(id) }}
              className="mt-1 block w-full rounded-lg border border-hair bg-surface px-2 py-1.5 text-[13px] text-ink disabled:opacity-50">
              <option value="dinner">Dinner plan (shared plan demo)</option>
              <option value="standup">Team sync</option>
            </select>
          </label>
          <button type="button" className={item} disabled={!live} onClick={() => demo?.signAttendeeIn()}>Non-English speaker joins now</button>
          <button type="button" className={item} disabled={!live} onClick={() => demo?.setConnection('reconnecting')}>Simulate disconnect</button>
          <button type="button" className={item} disabled={!live} onClick={() => demo?.setConnection('connected')}>Restore connection</button>
          <button type="button" className={item} disabled={!live} onClick={onEnd}>End the meeting now</button>
          <button type="button" className={item} onClick={() => { setOpen(false); onRestart() }}>Start over</button>
        </div>
      )}
    </div>
  )
}
