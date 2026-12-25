import type { ButtonHTMLAttributes } from 'react'
import { cx } from './cx.ts'

const looks = {
  primary: 'bg-brand text-on-brand hover:opacity-90',
  outline: 'border border-line bg-panel text-ink hover:border-edge',
  ghost: 'text-soft hover:bg-ink/6 hover:text-ink',
  danger: 'border border-line bg-panel text-bad-ink hover:border-bad hover:bg-bad-wash',
}

const sizes = {
  regular: 'h-10 px-4',
  small: 'h-9 px-3 text-sm',
  icon: 'size-10',
}

const base =
  'inline-flex shrink-0 items-center justify-center gap-2 rounded-control font-medium whitespace-nowrap transition duration-150 active:translate-y-px disabled:pointer-events-none disabled:opacity-50'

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
