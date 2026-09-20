// The 13 output languages the live translation model supports. "SP" is the short tag the design uses for Spanish.
export type Lang = 'en' | 'es' | 'pt' | 'fr' | 'de' | 'it' | 'ru' | 'zh' | 'ja' | 'ko' | 'hi' | 'id' | 'vi'

export const LANGS: { code: Lang; name: string; native: string; tag: string }[] = [
  { code: 'en', name: 'English', native: 'English', tag: 'EN' },
  { code: 'es', name: 'Spanish', native: 'Español', tag: 'SP' },
  { code: 'pt', name: 'Portuguese', native: 'Português', tag: 'PT' },
  { code: 'fr', name: 'French', native: 'Français', tag: 'FR' },
  { code: 'de', name: 'German', native: 'Deutsch', tag: 'DE' },
  { code: 'it', name: 'Italian', native: 'Italiano', tag: 'IT' },
  { code: 'ru', name: 'Russian', native: 'Русский', tag: 'RU' },
  { code: 'zh', name: 'Chinese', native: '中文', tag: 'ZH' },
  { code: 'ja', name: 'Japanese', native: '日本語', tag: 'JA' },
  { code: 'ko', name: 'Korean', native: '한국어', tag: 'KO' },
  { code: 'hi', name: 'Hindi', native: 'हिन्दी', tag: 'HI' },
  { code: 'id', name: 'Indonesian', native: 'Bahasa Indonesia', tag: 'ID' },
  { code: 'vi', name: 'Vietnamese', native: 'Tiếng Việt', tag: 'VI' },
]

export const langName = (c: Lang) => LANGS.find((l) => l.code === c)?.name ?? c
export const langNative = (c: Lang) => LANGS.find((l) => l.code === c)?.native ?? c
export const langTag = (c: Lang) => LANGS.find((l) => l.code === c)?.tag ?? c.toUpperCase()

export function detectBrowserLang(): Lang {
  const first = (typeof navigator !== 'undefined' ? navigator.language : 'en').slice(0, 2).toLowerCase()
  return (LANGS.find((l) => l.code === first)?.code ?? 'en') as Lang
}
