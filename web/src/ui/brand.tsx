import { cx } from './cx.ts'

const letterOrder = [0, 3, 6, 7, 8]

export function LampMark({ lit = letterOrder.length, className }: { lit?: number; className?: string }) {
  return (
    <svg viewBox="0 0 64 64" aria-hidden="true" className={className}>
      <rect width="64" height="64" rx="16" fill="#0b3a42" />
      {Array.from({ length: 9 }, (_, index) => {
        const position = letterOrder.indexOf(index)
        const on = position >= 0 && position < lit
        return (
          <circle
            key={index}
            cx={17 + (index % 3) * 15}
            cy={17 + Math.floor(index / 3) * 15}
            r={on ? 6.5 : 4}
            className={cx('transition-all duration-500', on ? 'fill-[#8ff0df]' : 'fill-[#27616a]')}
          />
        )
      })}
    </svg>
  )
}

