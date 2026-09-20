import type { ReactNode } from 'react'

export type ControlState = 'idle' | 'connecting' | 'live' | 'ending'

/**
 * The central control is ONE shape. Wide start button -> circle while connecting -> the same shape widens into the
 * recording bar -> circle again while ending. Layers cross-fade inside it. The state comes from what is really happening
 * (the service call and the meeting phase); nothing here waits for an animation to finish.
 */
export function ControlShape({ state, width, idle, live }: { state: ControlState; width: number; idle: ReactNode; live: ReactNode }) {
  const circle = state === 'connecting' || state === 'ending'
  const label = state === 'connecting' ? 'Connecting to the meeting' : state === 'ending' ? 'Ending the meeting' : ''
  return (
    <div className="control" data-testid="control" data-state={state}
      style={{ width: circle ? 64 : width, background: state === 'idle' ? 'var(--sky)' : 'var(--surface)',
               border: `1px solid ${state === 'idle' ? 'transparent' : 'var(--hair)'}`, boxShadow: state === 'live' ? 'none' : '0 6px 20px -10px color-mix(in srgb, var(--sky) 60%, transparent)' }}>
      <div className="layer" data-on={state === 'idle'} inert={state !== 'idle'}>{idle}</div>
      <div className="layer" data-on={circle} inert aria-hidden={!circle}>
        <span className="spin h-6 w-6 rounded-full border-[3px] border-hair border-t-[var(--sky)]" aria-hidden />
      </div>
      <div className="layer" data-on={state === 'live'} inert={state !== 'live'}>{live}</div>
      <span role="status" className="sr-only">{label}</span>
    </div>
  )
}
