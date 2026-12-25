import type { ButtonHTMLAttributes } from 'react'
import { cx } from './cx.ts'

const looks = {
  primary: 'bg-lamp text-on-lamp hover:brightness-108',
  outline: 'bg-ink/8 text-ink hover:bg-ink/14',
  ghost: 'text-soft hover:bg-ink/6 hover:text-ink',
  danger: 'bg-ink/8 text-bad-ink hover:bg-bad-wash',
}

const sizes = {
  regular: 'h-10 px-5',
  small: 'h-9 px-3 text-sm',
  icon: 'size-10',
}

const base =
  'inline-flex shrink-0 items-center justify-center gap-2 rounded-full font-semibold whitespace-nowrap transition duration-150 active:translate-y-px disabled:pointer-events-none disabled:opacity-50'

export function buttonClass(look: keyof typeof looks = 'outline', size: keyof typeof sizes = 'regular'): string {
  return cx(base, looks[look], sizes[size])
}

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  look?: keyof typeof looks
  size?: keyof typeof sizes
  busy?: boolean
}

export function Button({ look, size, busy = false, className, disabled, type = 'button', ...rest }: ButtonProps) {
  return (
    <button
      {...rest}
      type={type}
      disabled={disabled || busy}
      aria-busy={busy || undefined}
      className={cx(buttonClass(look, size), className)}
    />
  )
}
