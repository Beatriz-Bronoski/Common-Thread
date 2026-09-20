/** Two orbs joined by a thread. */
export function Logo({ className = '' }: { className?: string }) {
  return (
    <div className={`flex items-center gap-2 text-ink ${className}`}>
      <svg width="30" height="22" viewBox="0 0 30 22" aria-hidden>
        <path d="M9 11c4-6 8 6 12 0" fill="none" stroke="var(--wave)" strokeWidth="1.6" strokeLinecap="round" />
        <circle cx="8" cy="11" r="6.5" fill="var(--orb)" stroke="var(--orb-edge)" />
        <circle cx="22" cy="11" r="6.5" fill="var(--alt)" stroke="var(--alt-edge)" />
      </svg>
      <span className="text-[15px] font-medium tracking-tight">CommonThread</span>
    </div>
  )
}
