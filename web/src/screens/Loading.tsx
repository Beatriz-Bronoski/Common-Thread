import { Logo } from '../components/Logo'

export function Loading({ text }: { text: string }) {
  return (
    <main className="relative grid min-h-full place-items-center px-6">
      <Logo className="absolute left-6 top-6" />
      <div role="status" aria-live="polite" className="flex flex-col items-center gap-7">
        <div className="flex items-center gap-3" aria-hidden>
          {[0, 1, 2].map((i) => (
            <span key={i} className={`orb ${i === 2 ? 'orb-alt' : ''} blink h-5 w-5 rounded-full`} style={{ animationDelay: `${i * 0.22}s` }} />
          ))}
        </div>
        <p className="text-[17px] text-quiet">{text}<span className="blink">…</span></p>
      </div>
    </main>
  )
}
