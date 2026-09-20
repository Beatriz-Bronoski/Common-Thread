import { langName, langTag, type Lang } from '../lib/lang'

/**
 * One participant. Every bubble is the same size everywhere: talking more never makes anyone bigger.
 * Names stay upright. The language badge is text on a light chip, so it reads on either bubble color.
 */
export function Bubble({ name, sub, language, primaryLanguage, size, speaking = false, needsSignIn = false }: {
  name: string; sub?: string | null; language: Lang; primaryLanguage: Lang; size: number; speaking?: boolean; needsSignIn?: boolean
}) {
  const alt = language !== primaryLanguage
  return (
    <div className="relative" style={{ width: size, height: size }} title={`${name}, ${langName(language)}`}>
      {speaking && <span className="halo" aria-hidden />}
      {needsSignIn && <span className="absolute -inset-1.5 rounded-full border-2 border-dashed border-ink/60" aria-hidden />}
      <div className={`orb ${alt ? 'orb-alt' : ''} grid h-full w-full place-items-center rounded-full px-2 text-center`}>
        <span className="bubble-name block max-w-full break-words text-[14px] leading-[1.15] [display:-webkit-box] [-webkit-box-orient:vertical] [-webkit-line-clamp:2] overflow-hidden">
          {name}
          {sub && <span className="block truncate text-[11px] font-medium opacity-80">{sub}</span>}
        </span>
      </div>
      <span aria-hidden className="absolute -bottom-1 left-1/2 -translate-x-1/2 rounded-full border border-hair bg-surface px-2 py-px text-[11px] font-bold leading-4 tracking-wide text-ink shadow-sm">
        {langTag(language)}
      </span>
    </div>
  )
}
