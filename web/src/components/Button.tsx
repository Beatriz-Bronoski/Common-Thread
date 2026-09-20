import type { ButtonHTMLAttributes } from 'react'

type Variant = 'primary' | 'quiet' | 'ghost'
interface Props extends ButtonHTMLAttributes<HTMLButtonElement> { variant?: Variant; wide?: boolean }

const styles: Record<Variant, string> = {
  primary: 'bg-sky text-sky-ink hover:brightness-90 active:brightness-75 border border-transparent',
  quiet: 'bg-surface text-ink border border-hair hover:bg-hover',
  ghost: 'bg-transparent text-quiet hover:text-ink hover:bg-hover border border-transparent',
}

export function Button({ variant = 'quiet', wide, className = '', ...rest }: Props) {
  return (
    <button
      {...rest}
      className={`inline-flex h-12 items-center justify-center gap-2.5 rounded-full px-6 text-[15px] font-medium transition-[background,filter,opacity] disabled:cursor-not-allowed disabled:opacity-45 ${wide ? 'w-full' : ''} ${styles[variant]} ${className}`}
    />
  )
}
