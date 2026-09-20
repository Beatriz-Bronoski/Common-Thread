// Join codes: 6 characters, no look-alikes (0/O, 1/I), shown as "K7P-X42" and read aloud in two halves.
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'

export function generateCode(): string {
  let out = ''
  for (let i = 0; i < 6; i++) out += ALPHABET[Math.floor(Math.random() * ALPHABET.length)]
  return out
}
export const normalizeCode = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6)
export const isValidCode = (s: string) => normalizeCode(s).length === 6
export const formatCode = (s: string) => {
  const c = normalizeCode(s)
  return c.length > 3 ? `${c.slice(0, 3)}-${c.slice(3)}` : c
}
/** Accepts a scanned QR payload (a join link) or a typed code. Returns a normalized code or null. */
export function codeFromText(text: string): string | null {
  try {
    const url = new URL(text)
    const q = url.searchParams.get('join')
    if (q && isValidCode(q)) return normalizeCode(q)
  } catch {
    /* not a URL */
  }
  // Plain text must be exactly a code (letters/digits, optional dash or space), never a longer string cut down to 6.
  return /^\s*[A-Za-z0-9]{3}[-\s]?[A-Za-z0-9]{3}\s*$/.test(text) ? normalizeCode(text) : null
}
export const isEmail = (s: string) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(s.trim())
