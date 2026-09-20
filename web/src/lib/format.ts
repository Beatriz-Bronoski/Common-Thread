export function mmss(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000))
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`
}
export function durationLabel(ms: number): string {
  const s = Math.round(ms / 1000)
  return s < 60 ? `${s} sec` : `${Math.round(s / 60)} min`
}
export const firstName = (email: string) => {
  const n = email.split('@')[0].split(/[._-]/)[0]
  return n ? n[0].toUpperCase() + n.slice(1) : 'You'
}
